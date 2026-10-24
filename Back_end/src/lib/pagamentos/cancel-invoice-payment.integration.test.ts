/**
 * Cancelar a fatura cancela TODAS as tentativas pendentes (Pix/boleto) dela —
 * Postgres de teste real; o gateway é dublê (nenhuma chamada externa).
 *
 * Bug (auditoria 2026-10-22): só o pendente MAIS RECENTE era cancelado; as
 * tentativas anteriores seguiam pagáveis e o pagamento caía numa fatura
 * cancelada.
 */

import { randomUUID } from "crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/auth", () => ({ auth: vi.fn() }));
vi.mock("@backend/lib/pagamentos", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@backend/lib/pagamentos")>();
  return {
    ...actual,
    gateway: { ...actual.gateway, cancelPayment: vi.fn() },
  };
});

import { prisma } from "@backend/lib/prisma";
import { gateway } from "@backend/lib/pagamentos";
import { requireTestDatabaseUrl } from "../../../../test/guard-database";
import { cancelPendingGatewayPaymentForInvoice } from "./cancel-invoice-payment";

const TENANT = `test-cancel-${randomUUID().slice(0, 8)}`;
const SPACE = "marketing" as const;
const cancelPayment = vi.mocked(gateway.cancelPayment);

let invoiceId = "";

async function tentativa(
  status: string,
  method: string,
  ageMinutes: number,
  extra: { reference?: string; tenantId?: string } = {},
) {
  return prisma.payment.create({
    data: {
      tenantId: extra.tenantId ?? TENANT,
      space: SPACE,
      externalId: `ext-${randomUUID()}`,
      status,
      method,
      amount: "100.00",
      reference: extra.reference ?? `invoice:${invoiceId}`,
      createdAt: new Date(Date.now() - ageMinutes * 60_000),
    },
  });
}

const run = () =>
  cancelPendingGatewayPaymentForInvoice({
    invoiceId,
    space: SPACE,
    tenantId: TENANT,
  });

const statusOf = async (id: string) =>
  (await prisma.payment.findUniqueOrThrow({ where: { id } })).status;

beforeEach(() => {
  requireTestDatabaseUrl();
  invoiceId = `inv-${randomUUID()}`;
  cancelPayment.mockReset();
  cancelPayment.mockImplementation(async (externalId: string) => ({
    externalId,
    status: "cancelled",
  }));
});

afterEach(async () => {
  await prisma.payment.deleteMany({ where: { tenantId: TENANT } });
  await prisma.commercialFlowEvent.deleteMany({ where: { tenantId: TENANT } });
});

describe("cancelPendingGatewayPaymentForInvoice", () => {
  it("1 Pix pendente: cancela", async () => {
    const p = await tentativa("pending", "pix", 5);
    expect(await run()).toBe("cancelled");
    expect(cancelPayment).toHaveBeenCalledTimes(1);
    expect(await statusOf(p.id)).toBe("cancelled");
  });

  it("2 Pix pendentes (a antiga e a nova): cancela os dois", async () => {
    const antigo = await tentativa("pending", "pix", 60);
    const novo = await tentativa("pending", "pix", 1);
    expect(await run()).toBe("cancelled");
    expect(cancelPayment).toHaveBeenCalledTimes(2);
    expect(await statusOf(antigo.id)).toBe("cancelled");
    expect(await statusOf(novo.id)).toBe("cancelled");
  });

  it("Pix + boleto pendentes: cancela os dois", async () => {
    const pix = await tentativa("pending", "pix", 30);
    const boleto = await tentativa("pending", "boleto", 10);
    expect(await run()).toBe("cancelled");
    expect(await statusOf(pix.id)).toBe("cancelled");
    expect(await statusOf(boleto.id)).toBe("cancelled");
  });

  it("aprovada, cancelada, rejeitada e em análise nunca são tocadas", async () => {
    const aprovada = await tentativa("approved", "pix", 90);
    const cancelada = await tentativa("cancelled", "pix", 80);
    const rejeitada = await tentativa("rejected", "credit_card", 70);
    const analise = await tentativa("in_process", "credit_card", 60);
    const pendente = await tentativa("pending", "boleto", 5);

    expect(await run()).toBe("cancelled");
    expect(cancelPayment).toHaveBeenCalledTimes(1);
    expect(cancelPayment).toHaveBeenCalledWith(pendente.externalId);
    expect(await statusOf(aprovada.id)).toBe("approved");
    expect(await statusOf(cancelada.id)).toBe("cancelled");
    expect(await statusOf(rejeitada.id)).toBe("rejected");
    expect(await statusOf(analise.id)).toBe("in_process");
  });

  it("sem tentativa pendente: nada a fazer", async () => {
    await tentativa("approved", "pix", 10);
    expect(await run()).toBe("none");
    expect(cancelPayment).not.toHaveBeenCalled();
  });

  it("idempotente: repetir não chama o gateway de novo", async () => {
    await tentativa("pending", "pix", 5);
    expect(await run()).toBe("cancelled");
    expect(await run()).toBe("none");
    expect(cancelPayment).toHaveBeenCalledTimes(1);
  });

  it("não toca tentativa de outra fatura nem de outro tenant", async () => {
    const outraFatura = await tentativa("pending", "pix", 5, {
      reference: `invoice:inv-${randomUUID()}`,
    });
    const outroTenant = await tentativa("pending", "pix", 5, {
      tenantId: `${TENANT}-outro`,
    });
    try {
      expect(await run()).toBe("none");
      expect(await statusOf(outraFatura.id)).toBe("pending");
      expect(await statusOf(outroTenant.id)).toBe("pending");
    } finally {
      await prisma.payment.delete({ where: { id: outroTenant.id } });
    }
  });

  it("falha no gateway em UMA: as demais seguem, a falha fica registrada e a pendente continua pendente", async () => {
    const boa = await tentativa("pending", "pix", 5);
    const ruim = await tentativa("pending", "boleto", 50);
    cancelPayment.mockImplementation(async (externalId: string) => {
      if (externalId === ruim.externalId) throw new Error("MP indisponível");
      return { externalId, status: "cancelled" };
    });

    expect(await run()).toBe("failed");
    expect(await statusOf(boa.id)).toBe("cancelled");
    expect(await statusOf(ruim.id)).toBe("pending");

    const eventos = await prisma.commercialFlowEvent.findMany({
      where: { tenantId: TENANT, invoiceId },
      select: { type: true },
    });
    expect(eventos.map((e) => e.type).sort()).toEqual([
      "billing.cancel_failed",
      "billing.cancelled",
    ]);

    // O reparo seguinte só tenta a que ficou pendente.
    cancelPayment.mockClear();
    cancelPayment.mockImplementation(async (externalId: string) => ({
      externalId,
      status: "cancelled",
    }));
    expect(await run()).toBe("cancelled");
    expect(cancelPayment).toHaveBeenCalledTimes(1);
    expect(await statusOf(ruim.id)).toBe("cancelled");
  });

  it("webhook concorrente aprova no instante do cancelamento: o gateway recusa, a tentativa não é marcada cancelada e o caso fica registrado", async () => {
    const p = await tentativa("pending", "pix", 5);
    cancelPayment.mockImplementation(async () => {
      // O MP já processou o pagamento: recusa cancelar.
      await prisma.payment.update({
        where: { id: p.id },
        data: { status: "approved" },
      });
      throw new Error("order already processed");
    });

    expect(await run()).toBe("failed");
    expect(await statusOf(p.id)).toBe("approved");
    const evento = await prisma.commercialFlowEvent.findFirst({
      where: { tenantId: TENANT, invoiceId, type: "billing.cancel_failed" },
    });
    expect(evento).not.toBeNull();
  });

  it("duas chamadas concorrentes: nenhuma tentativa fica sem cancelar", async () => {
    const a = await tentativa("pending", "pix", 30);
    const b = await tentativa("pending", "boleto", 5);
    await Promise.all([run(), run()]);
    expect(await statusOf(a.id)).toBe("cancelled");
    expect(await statusOf(b.id)).toBe("cancelled");
  });
});
