/**
 * Bug-002 (3.5): Pix/boleto pago com o webhook perdido nunca dava baixa.
 * `reconcilePendingPayments` reconsulta o gateway e aplica o mesmo caminho do
 * webhook. Postgres de teste real; o gateway é dublê (nenhuma chamada ao MP).
 *
 * Os pagamentos nascem em 2031 e a rotina roda com `now` em 2031: assim só as
 * linhas deste arquivo caem na janela de 10 dias, e os contadores são exatos.
 */

import { randomUUID } from "crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/auth", () => ({ auth: vi.fn() }));
// A baixa dispara o recibo (billing.payment_confirmed): nada de SMTP em teste.
vi.mock("@backend/lib/email/sender", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@backend/lib/email/sender")>();
  return {
    ...actual,
    sendEmail: vi
      .fn()
      .mockResolvedValue({ success: false, error: "sem SMTP em teste" }),
  };
});
vi.mock("@backend/lib/observability/logger", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@backend/lib/observability/logger")>();
  return { ...actual, logCritical: vi.fn() };
});

import { prisma } from "@backend/lib/prisma";
import { logCritical } from "@backend/lib/observability/logger";
import { requireTestDatabaseUrl } from "../../../../test/guard-database";
import { reconcilePendingPayments } from "./reconciliacao";
import type { PaymentResult, PaymentStatus } from "./types";

const TENANT = `test-recon-${randomUUID().slice(0, 8)}`;
const SPACE = "marketing";
const NOW = new Date("2031-03-20T12:00:00Z");
const logCriticalMock = vi.mocked(logCritical);

/** Respostas do dublê por externalId; ausente = o gateway falha. */
const gatewayAnswers = new Map<string, PaymentStatus>();
const getPayment = vi.fn(async (externalId: string): Promise<PaymentResult> => {
  const row = await prisma.payment.findUniqueOrThrow({ where: { externalId } });
  const status = gatewayAnswers.get(externalId);
  if (!status) throw new Error("gateway indisponível");
  return {
    externalId,
    status,
    amount: Number(row.amount),
    paidAmount: status === "approved" ? Number(row.amount) : 0,
    currency: "BRL",
    reference: row.reference?.replace(/[^A-Za-z0-9_-]/g, ""),
    method: row.method ?? undefined,
  };
});
const run = (limit?: number) =>
  reconcilePendingPayments({ now: NOW, limit, gateway: { getPayment } });

async function fatura(status: "PENDING" | "PAID" = "PENDING") {
  return prisma.invoice.create({
    data: {
      tenantId: TENANT,
      space: SPACE,
      type: "RECEIVABLE",
      description: "Fatura de teste (reconciliação)",
      amount: 150,
      dueDate: NOW,
      status,
      paidAt: status === "PAID" ? NOW : null,
    },
  });
}

async function pagamento(params: {
  reference: string;
  status: string;
  daysAgo?: number;
  provider?: string;
}) {
  return prisma.payment.create({
    data: {
      tenantId: TENANT,
      space: SPACE,
      provider: params.provider ?? "mercadopago",
      externalId: `ORDTST${randomUUID().replace(/-/g, "")}`,
      status: params.status,
      amount: 150,
      currency: "BRL",
      method: "pix",
      reference: params.reference,
      createdAt: new Date(
        NOW.getTime() - (params.daysAgo ?? 1) * 24 * 60 * 60 * 1000,
      ),
    },
  });
}

const invoiceOf = (id: string) =>
  prisma.invoice.findUniqueOrThrow({ where: { id } });
const paymentOf = (id: string) =>
  prisma.payment.findUniqueOrThrow({ where: { id } });

beforeEach(() => {
  requireTestDatabaseUrl();
  gatewayAnswers.clear();
  getPayment.mockClear();
  logCriticalMock.mockClear();
});

afterEach(async () => {
  await prisma.invoice.deleteMany({ where: { tenantId: TENANT } });
  await prisma.payment.deleteMany({ where: { tenantId: TENANT } });
  await prisma.contractedService.deleteMany({ where: { tenantId: TENANT } });
  await prisma.client.deleteMany({ where: { tenantId: TENANT } });
  await prisma.commercialFlowEvent.deleteMany({ where: { tenantId: TENANT } });
});

describe("reconcilePendingPayments", () => {
  it("pendente que virou aprovado dá baixa uma vez só, mesmo rodando duas vezes", async () => {
    const inv = await fatura();
    const pay = await pagamento({
      reference: `invoice:${inv.id}`,
      status: "pending",
    });
    gatewayAnswers.set(pay.externalId!, "approved");

    expect(await run()).toEqual({
      scanned: 1,
      changed: 1,
      approved: 1,
      failed: 0,
    });
    const paga = await invoiceOf(inv.id);
    expect(paga.status).toBe("PAID");
    expect(paga.paymentId).toBe(pay.id);
    expect((await paymentOf(pay.id)).status).toBe("approved");

    // Segunda rodada: já baixado, nem volta ao gateway.
    expect(await run()).toEqual({
      scanned: 0,
      changed: 0,
      approved: 0,
      failed: 0,
    });
    expect(getPayment).toHaveBeenCalledTimes(1);
    expect((await invoiceOf(inv.id)).paidAt).toEqual(paga.paidAt);
  });

  it("recusado só atualiza o status do pagamento", async () => {
    const inv = await fatura();
    const pay = await pagamento({
      reference: `invoice:${inv.id}`,
      status: "in_process",
    });
    gatewayAnswers.set(pay.externalId!, "rejected");

    expect(await run()).toMatchObject({ scanned: 1, changed: 1, approved: 0 });
    expect((await paymentOf(pay.id)).status).toBe("rejected");
    expect((await invoiceOf(inv.id)).status).toBe("PENDING");
  });

  it("mais velho que 10 dias e outro provedor ficam de fora", async () => {
    const inv = await fatura();
    await pagamento({
      reference: `invoice:${inv.id}`,
      status: "pending",
      daysAgo: 11,
    });
    await pagamento({
      reference: `invoice:${inv.id}`,
      status: "pending",
      provider: "outro",
    });

    expect(await run()).toMatchObject({ scanned: 0 });
    expect(getPayment).not.toHaveBeenCalled();
  });

  it("aprovado com a fatura ainda em aberto é retomado; com a fatura paga, não", async () => {
    const aberta = await fatura();
    const retomado = await pagamento({
      reference: `invoice:${aberta.id}`,
      status: "approved",
    });
    gatewayAnswers.set(retomado.externalId!, "approved");
    const paga = await fatura("PAID");
    await pagamento({ reference: `invoice:${paga.id}`, status: "approved" });

    expect(await run()).toEqual({
      scanned: 1,
      changed: 0,
      approved: 1,
      failed: 0,
    });
    expect(getPayment).toHaveBeenCalledWith(retomado.externalId);
    expect((await invoiceOf(aberta.id)).paymentId).toBe(retomado.id);
  });

  it("pacote do site aprovado sem o serviço contratado é retomado", async () => {
    const client = await prisma.client.create({
      data: { tenantId: TENANT, space: SPACE, companyName: "Cliente teste" },
    });
    const semServico = await pagamento({
      reference: `sitepkgcheckout:${client.id}:pkg-inexistente`,
      status: "approved",
    });
    gatewayAnswers.set(semServico.externalId!, "approved");
    const comServico = await pagamento({
      reference: `sitepkgcheckout:${client.id}:pkg-inexistente`,
      status: "approved",
    });
    await prisma.contractedService.create({
      data: {
        tenantId: TENANT,
        space: SPACE,
        clientId: client.id,
        serviceId: "pkg-inexistente",
        serviceName: "Pacote",
        paymentReference: comServico.id,
      },
    });

    expect(await run()).toMatchObject({ scanned: 1, failed: 0 });
    expect(getPayment).toHaveBeenCalledWith(semServico.externalId);
  });

  it("falha de um não para o lote; respeita o limite, mais antigos primeiro", async () => {
    const inv1 = await fatura();
    const inv2 = await fatura();
    const inv3 = await fatura();
    const falha = await pagamento({
      reference: `invoice:${inv1.id}`,
      status: "pending",
      daysAgo: 3,
    });
    const ok = await pagamento({
      reference: `invoice:${inv2.id}`,
      status: "pending",
      daysAgo: 2,
    });
    gatewayAnswers.set(ok.externalId!, "approved");
    await pagamento({
      reference: `invoice:${inv3.id}`,
      status: "pending",
      daysAgo: 1,
    });

    expect(await run(2)).toEqual({
      scanned: 2,
      changed: 1,
      approved: 1,
      failed: 1,
    });
    expect(getPayment.mock.calls.map(([id]) => id)).toEqual([
      falha.externalId,
      ok.externalId,
    ]);
    expect((await invoiceOf(inv2.id)).status).toBe("PAID");
    expect(logCriticalMock).toHaveBeenCalledWith(
      expect.objectContaining({
        scope: "pagamentos",
        action: "pagamentos-reconciliacao",
      }),
    );
  });
});
