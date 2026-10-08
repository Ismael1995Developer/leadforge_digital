/**
 * Teste de INTEGRAÇÃO (Postgres de teste) — registro de pagamento completo e
 * cancelamento com motivo (PR 1 da revisão do Financeiro, 2026-10-08).
 *
 * Tudo nasce num tenant próprio (`Invoice` e `UserActivityEvent` não têm FK
 * para `Tenant`), então os cards somam só o que este arquivo criou.
 */

import { randomUUID } from "crypto";
import { afterAll, describe, expect, it, vi } from "vitest";

// Mesma justificativa de `repository.markPaid.integration.test.ts`: a
// quitação passa por `afterInvoiceSettled`, que importa módulos presos ao
// runtime do Next — nenhum deles é chamado de fato aqui.
vi.mock("@/auth", () => ({ auth: vi.fn() }));
vi.mock("@/lib/spaces/server", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/spaces/server")>();
  return {
    ...actual,
    getActiveSpaceId: vi.fn().mockResolvedValue("particular"),
    getActiveSpace: vi.fn().mockResolvedValue({ id: "particular" }),
  };
});
vi.mock("@/lib/email/sender", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/email/sender")>();
  return {
    ...actual,
    sendEmail: vi
      .fn()
      .mockResolvedValue({ success: false, error: "sem SMTP em teste" }),
  };
});

import { prisma } from "@/lib/prisma";
import type { SpaceId } from "@/lib/spaces/config";
import {
  createInvoice,
  getFinanceStats,
  markPaid,
  postponeInvoice,
  softDeleteInvoice,
  updateInvoice,
} from "./repository";

const TENANT = `test-pagamento-${randomUUID()}`;
const SPACE: SpaceId = "particular";
const ESCOPO = { tenantId: TENANT, canSeeSensitive: true };
const DONO = { id: "owner-teste", name: "Dono de teste" };

async function lancar(input: {
  type?: "RECEIVABLE" | "PAYABLE";
  description: string;
  amount: number;
  status?: "PENDING" | "PAID";
  paidAt?: string;
}) {
  return createInvoice(
    {
      type: input.type ?? "PAYABLE",
      description: input.description,
      amount: input.amount,
      dueDate: "2026-10-08",
      status: input.status,
      paidAt: input.paidAt,
    },
    undefined,
    SPACE,
    TENANT,
  );
}

async function eventosDaTrilha(invoiceId: string, type: string) {
  return prisma.userActivityEvent.findMany({
    where: { tenantId: TENANT, entityId: invoiceId, type },
  });
}

async function eventosComerciais(invoiceId: string) {
  return prisma.commercialFlowEvent.count({
    where: { invoiceId, type: "invoice.paid_manually" },
  });
}

afterAll(async () => {
  await prisma.commercialFlowEvent.deleteMany({ where: { tenantId: TENANT } });
  await prisma.userActivityEvent.deleteMany({ where: { tenantId: TENANT } });
  await prisma.invoice.deleteMany({ where: { tenantId: TENANT } });
});

describe("Pago com data, valor e forma", () => {
  it("valor menor deixa Pendente · Parcial; o segundo pagamento quita e só então vira trilha comercial", async () => {
    const inv = await lancar({ description: "valor Kelly", amount: 1092.27 });

    const parcial = await markPaid(inv.id, ESCOPO, DONO.id, {
      payment: { paidAt: "2026-10-08", paidAmount: 500, paymentMethod: "pix" },
      actorName: DONO.name,
    });
    expect(parcial.status).toBe("PENDING");
    expect(parcial.partial).toBe(true);
    expect(parcial.paidAmount).toBe(500);
    expect(parcial.remainingAmount).toBe(592.27);
    expect(parcial.paymentMethod).toBe("pix");
    expect(parcial.paidAt?.slice(0, 10)).toBe("2026-10-08");
    expect(await eventosComerciais(inv.id)).toBe(0);

    const [trilha] = await eventosDaTrilha(inv.id, "INVOICE_PAID");
    expect(trilha.userId).toBe(DONO.id);
    expect(trilha.actorName).toBe(DONO.name);
    const changes = JSON.stringify(trilha.changes);
    expect(changes).toContain("parcial");
    // A trilha é lida por quem pode não ver remuneração: nunca valor.
    expect(changes).not.toMatch(/1092|500|592/);

    const quitado = await markPaid(inv.id, ESCOPO, DONO.id, {
      payment: { paidAt: "2026-10-08", paidAmount: 592.27 },
    });
    expect(quitado.status).toBe("PAID");
    expect(quitado.partial).toBe(false);
    expect(quitado.paidAmount).toBe(1092.27);
    expect(quitado.remainingAmount).toBe(0);
    expect(await eventosComerciais(inv.id)).toBe(1);
  });

  it("o mesmo pagamento enviado duas vezes ao mesmo tempo só soma uma", async () => {
    const inv = await lancar({ description: "Duplo envio", amount: 1000 });
    const pagamento = { paidAmount: 100, expectedPaidAmount: 0 };
    const resultados = await Promise.allSettled([
      markPaid(inv.id, ESCOPO, DONO.id, { payment: pagamento }),
      markPaid(inv.id, ESCOPO, DONO.id, { payment: pagamento }),
    ]);
    const ok = resultados.filter((r) => r.status === "fulfilled");
    const falhas = resultados.filter(
      (r): r is PromiseRejectedResult => r.status === "rejected",
    );
    expect(ok).toHaveLength(1);
    expect(falhas).toHaveLength(1);
    expect(String(falhas[0].reason)).toMatch(/Outro pagamento/);
    const row = await prisma.invoice.findUniqueOrThrow({
      where: { id: inv.id },
    });
    expect(Number(row.paidAmount)).toBe(100);
  });

  it("reenvio do mesmo pagamento depois que o primeiro entrou é recusado (409)", async () => {
    const inv = await lancar({ description: "Replay", amount: 1000 });
    const pagamento = { paidAmount: 300, expectedPaidAmount: 0 };
    await markPaid(inv.id, ESCOPO, DONO.id, { payment: pagamento });
    await expect(
      markPaid(inv.id, ESCOPO, DONO.id, { payment: pagamento }),
    ).rejects.toMatchObject({ status: 409 });
    // Um segundo pagamento de verdade, sobre o que já entrou, passa.
    const segundo = await markPaid(inv.id, ESCOPO, DONO.id, {
      payment: { paidAmount: 300, expectedPaidAmount: 300 },
    });
    expect(segundo.paidAmount).toBe(600);
  });

  it("Pago sem corpo continua quitando o total, sem valor pago registrado", async () => {
    const inv = await lancar({ description: "Clique antigo", amount: 80 });
    const pago = await markPaid(inv.id, ESCOPO);
    expect(pago.status).toBe("PAID");
    expect(pago.paidAmount).toBeNull();
    expect(pago.paidAt).not.toBeNull();
  });

  it("voltar um pago para pendente pela edição desfaz a baixa", async () => {
    const inv = await lancar({ description: "Desfazer", amount: 100 });
    await markPaid(inv.id, ESCOPO, DONO.id, {
      payment: { paidAmount: 100, paymentMethod: "boleto" },
    });
    const reaberto = await updateInvoice(
      inv.id,
      { status: "PENDING" },
      ESCOPO,
      DONO,
    );
    expect(reaberto.status).toBe("PENDING");
    expect(reaberto.paidAmount).toBeNull();
    expect(reaberto.paidAt).toBeNull();
    expect(reaberto.paymentMethod).toBeNull();
  });
});

describe("Cancelar com motivo", () => {
  it("exige motivo, preserva valor e data de pagamento, registra quem e quando, e não reabre", async () => {
    const proLabore = await lancar({
      description: "Pró-labore janeiro",
      amount: 4000,
      status: "PAID",
      paidAt: "2026-01-05",
    });

    await expect(
      updateInvoice(proLabore.id, { status: "CANCELLED" }, ESCOPO, DONO),
    ).rejects.toThrow(/motivo/);

    const cancelado = await updateInvoice(
      proLabore.id,
      { status: "CANCELLED", cancelReason: "Empresa não vai pagar" },
      ESCOPO,
      DONO,
    );
    expect(cancelado.status).toBe("CANCELLED");

    const row = await prisma.invoice.findUniqueOrThrow({
      where: { id: proLabore.id },
    });
    expect(Number(row.amount)).toBe(4000);
    expect(row.paidAt?.toISOString().slice(0, 10)).toBe("2026-01-05");
    expect(row.deletedAt).toBeNull();
    expect(row.cancelledById).toBe(DONO.id);
    expect(row.cancelledAt).not.toBeNull();
    expect(row.cancelReason).toBe("Empresa não vai pagar");
    expect(
      await eventosDaTrilha(proLabore.id, "INVOICE_CANCELLED"),
    ).toHaveLength(1);

    await expect(
      updateInvoice(proLabore.id, { status: "PENDING" }, ESCOPO, DONO),
    ).rejects.toThrow(/não é reaberto/);
    // Preserva os valores: só anotação muda num cancelado.
    await expect(
      updateInvoice(proLabore.id, { amount: 1 }, ESCOPO, DONO),
    ).rejects.toThrow(/preserva/);
    const anotado = await updateInvoice(
      proLabore.id,
      { notes: "Combinado com o dono em out/2026", amount: 4000 },
      ESCOPO,
      DONO,
    );
    expect(anotado.notes).toBe("Combinado com o dono em out/2026");
    expect(anotado.status).toBe("CANCELLED");
    await expect(postponeInvoice(proLabore.id, ESCOPO)).rejects.toThrow(
      /cancelado/,
    );
    await expect(markPaid(proLabore.id, ESCOPO)).rejects.toThrow(/cancelada/);
  });

  it("exclusão (duplicidade) é lógica e entra na trilha", async () => {
    const inv = await lancar({ description: "Duplicado", amount: 10 });
    await softDeleteInvoice(inv.id, ESCOPO, DONO);
    const row = await prisma.invoice.findUniqueOrThrow({
      where: { id: inv.id },
    });
    expect(row.deletedAt).not.toBeNull();
    const [evento] = await eventosDaTrilha(inv.id, "INVOICE_DELETED");
    expect(evento.userId).toBe(DONO.id);
  });
});

describe("Cards com parcial e cancelado", () => {
  it("parcial conta o saldo em A pagar e a parte paga em Pago; cancelado fica de fora; caixa soma o que saiu", async () => {
    // Tenant só deste teste, para os cards somarem só estas linhas.
    const tenant = `${TENANT}-cards`;
    const escopo = { tenantId: tenant, canSeeSensitive: true };
    const criar = (
      description: string,
      amount: number,
      extra: { type?: "RECEIVABLE"; status?: "PAID" } = {},
    ) =>
      createInvoice(
        {
          type: extra.type ?? "PAYABLE",
          description,
          amount,
          dueDate: "2026-10-08",
          status: extra.status,
        },
        undefined,
        SPACE,
        tenant,
      );
    try {
      const kelly = await criar("valor Kelly", 1092.27);
      await markPaid(kelly.id, escopo, DONO.id, {
        payment: { paidAmount: 500 },
      });
      await criar("Conta paga", 100, { status: "PAID" });
      const proLabore = await criar("Pró-labore", 4000, { status: "PAID" });
      await updateInvoice(
        proLabore.id,
        { status: "CANCELLED", cancelReason: "não será pago" },
        escopo,
        DONO,
      );
      await criar("Receita", 1000, { type: "RECEIVABLE", status: "PAID" });

      const stats = await getFinanceStats({}, escopo);
      expect(stats.aPagar).toBe(592.27);
      expect(stats.pago).toBe(600);
      expect(stats.recebido).toBe(1000);
      expect(stats.saldoCaixa).toBe(400);
    } finally {
      await prisma.userActivityEvent.deleteMany({
        where: { tenantId: tenant },
      });
      await prisma.invoice.deleteMany({ where: { tenantId: tenant } });
    }
  });
});
