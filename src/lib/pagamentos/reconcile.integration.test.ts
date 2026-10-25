/**
 * Conciliação de pagamentos de fatura (Postgres real, tenant próprio).
 * Gateway sempre injetado; SMTP sempre mockado — nada externo é tocado.
 */

import { randomUUID } from "crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/auth", () => ({ auth: vi.fn() }));
vi.mock("@/lib/email/sender", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/email/sender")>();
  return {
    ...actual,
    sendEmail: vi.fn().mockResolvedValue({ success: true }),
  };
});

import { prisma } from "@/lib/prisma";
import {
  classifyGatewayStatus,
  listPaymentsToReconcile,
  paymentReconciliationEnabled,
  reconcileStaleInvoicePayments,
} from "./reconcile";
import type { PaymentResult } from "./types";

const SPACE = "marketing";
let TENANT = "";
let invoiceId = "";
const OLD = new Date(Date.now() - 3 * 60 * 60 * 1000);

async function payment(
  status: string,
  over: Partial<{ amount: number; createdAt: Date; externalId: string }> = {},
) {
  return prisma.payment.create({
    data: {
      tenantId: TENANT,
      space: SPACE,
      provider: "mercadopago",
      externalId: over.externalId ?? `mp-${randomUUID()}`,
      status,
      amount: over.amount ?? 123.45,
      currency: "BRL",
      reference: `invoice:${invoiceId}`,
      createdAt: over.createdAt ?? OLD,
    },
  });
}

function result(
  p: { externalId: string | null },
  status: PaymentResult["status"],
  amount = 123.45,
): PaymentResult {
  return {
    externalId: p.externalId as string,
    status,
    statusDetail: null,
    amount,
    paidAmount: status === "approved" ? amount : 0,
    currency: "BRL",
    method: null,
    reference: `invoice${invoiceId}`,
    raw: {},
  } as unknown as PaymentResult;
}

beforeEach(async () => {
  TENANT = `rc-${randomUUID().slice(0, 8)}`;
  await prisma.tenant.create({
    data: { id: TENANT, slug: TENANT, name: TENANT },
  });
  const inv = await prisma.invoice.create({
    data: {
      tenantId: TENANT,
      space: SPACE,
      type: "RECEIVABLE",
      description: "Horas",
      amount: 123.45,
      dueDate: new Date("2026-12-20T12:00:00Z"),
      status: "PENDING",
    },
  });
  invoiceId = inv.id;
});

afterEach(async () => {
  await prisma.invoiceReceipt.deleteMany({ where: { tenantId: TENANT } });
  await prisma.payment.deleteMany({ where: { tenantId: TENANT } });
  await prisma.userActivityEvent.deleteMany({ where: { tenantId: TENANT } });
  await prisma.invoice.deleteMany({ where: { tenantId: TENANT } });
  await prisma.tenant.deleteMany({ where: { id: TENANT } });
});

describe("classificação única do status do gateway", () => {
  it("separa em andamento, aprovado, estornado e falho", () => {
    expect(classifyGatewayStatus("approved")).toBe("APPROVED");
    for (const s of ["pending", "in_process", "authorized", "in_mediation"]) {
      expect(classifyGatewayStatus(s)).toBe("IN_FLIGHT");
    }
    for (const s of ["refunded", "charged_back"]) {
      expect(classifyGatewayStatus(s)).toBe("REVERSED");
    }
    for (const s of ["rejected", "cancelled", "qualquer-coisa"]) {
      expect(classifyGatewayStatus(s)).toBe("FAILED");
    }
  });

  it("a rotina só liga com PAYMENT_RECONCILIATION_ENABLED=true", () => {
    expect(paymentReconciliationEnabled({})).toBe(false);
    expect(
      paymentReconciliationEnabled({ PAYMENT_RECONCILIATION_ENABLED: "1" }),
    ).toBe(false);
    expect(
      paymentReconciliationEnabled({
        PAYMENT_RECONCILIATION_ENABLED: " TRUE ",
      }),
    ).toBe(true);
  });
});

describe("reconcileStaleInvoicePayments", () => {
  it("webhook atrasado: pagamento aprovado no gateway quita a fatura, uma vez só", async () => {
    const p = await payment("in_process");
    const getPayment = vi.fn(async () => result(p, "approved"));

    const first = await reconcileStaleInvoicePayments(
      { getPayment },
      { tenantId: TENANT },
    );
    expect(first).toMatchObject({ checked: 1, settled: 1 });
    const inv = await prisma.invoice.findUniqueOrThrow({
      where: { id: invoiceId },
    });
    expect(inv.status).toBe("PAID");
    expect(inv.paymentId).toBe(p.id);

    // Reexecução (ou webhook duplicado depois): nada a conciliar, nada muda.
    const second = await reconcileStaleInvoicePayments(
      { getPayment },
      { tenantId: TENANT },
    );
    expect(second.checked).toBe(0);
    expect(await prisma.payment.count({ where: { tenantId: TENANT } })).toBe(1);
  });

  it("ainda em andamento, recusado e recente não quitam nada", async () => {
    const stuck = await payment("pending");
    const recent = await payment("in_process", { createdAt: new Date() });
    const getPayment = vi.fn(async (ext: string) =>
      result({ externalId: ext }, "in_process"),
    );
    const out = await reconcileStaleInvoicePayments(
      { getPayment },
      { tenantId: TENANT },
    );
    expect(out).toMatchObject({ checked: 1, settled: 0, stillInFlight: 1 });
    expect(getPayment).toHaveBeenCalledWith(stuck.externalId);
    expect(getPayment).not.toHaveBeenCalledWith(recent.externalId);
    const inv = await prisma.invoice.findUniqueOrThrow({
      where: { id: invoiceId },
    });
    expect(inv.status).toBe("PENDING");
  });

  it("falha no gateway de um pagamento não derruba o lote", async () => {
    await payment("pending");
    const ok = await payment("in_process");
    const getPayment = vi.fn(async (ext: string) => {
      if (ext === ok.externalId) return result(ok, "approved");
      throw new Error("timeout");
    });
    const out = await reconcileStaleInvoicePayments(
      { getPayment },
      { tenantId: TENANT },
    );
    expect(out.checked).toBe(2);
    expect(out.failedToCheck).toBe(1);
    expect(out.settled).toBe(1);
  });

  it("isolamento: não toca pagamento de outro tenant", async () => {
    await payment("pending");
    const getPayment = vi.fn();
    const out = await reconcileStaleInvoicePayments(
      { getPayment },
      { tenantId: "outro-tenant" },
    );
    expect(out.checked).toBe(0);
    expect(getPayment).not.toHaveBeenCalled();
  });
});

describe("listPaymentsToReconcile — visão interna", () => {
  it("lista tardio/não aplicado, estorno após baixa e andamento antigo; sem dado do pagador", async () => {
    // Fatura cancelada recebe pagamento aprovado depois (tardio).
    await prisma.invoice.update({
      where: { id: invoiceId },
      data: { status: "CANCELLED" },
    });
    const late = await payment("approved");
    const stale = await payment("in_process");
    const items = await listPaymentsToReconcile({
      tenantId: TENANT,
      space: SPACE,
    });
    const byId = new Map(items.map((i) => [i.paymentId, i]));
    expect(byId.get(late.id)).toMatchObject({
      kind: "APPROVED_NOT_APPLIED",
      invoiceStatus: "CANCELLED",
      amountCents: 12345,
    });
    expect(byId.get(stale.id)?.kind).toBe("IN_FLIGHT_STALE");
    expect(JSON.stringify(items)).not.toMatch(/payerEmail|rawPayload/);
  });

  it("pagamento aprovado que quitou a fatura NÃO aparece; estornado depois, aparece", async () => {
    const p = await payment("approved");
    await prisma.invoice.update({
      where: { id: invoiceId },
      data: { status: "PAID", paymentId: p.id, paidAt: new Date() },
    });
    expect(
      await listPaymentsToReconcile({ tenantId: TENANT, space: SPACE }),
    ).toEqual([]);

    await prisma.payment.update({
      where: { id: p.id },
      data: { status: "charged_back" },
    });
    const items = await listPaymentsToReconcile({
      tenantId: TENANT,
      space: SPACE,
    });
    expect(items.map((i) => i.kind)).toEqual(["REVERSED_AFTER_PAID"]);
  });

  it("outro tenant e outro espaço não aparecem", async () => {
    await payment("pending");
    expect(
      await listPaymentsToReconcile({ tenantId: "outro", space: SPACE }),
    ).toEqual([]);
    expect(
      await listPaymentsToReconcile({ tenantId: TENANT, space: "solar" }),
    ).toEqual([]);
  });
});

describe("recebimento parcial anterior ao pagamento integral do gateway", () => {
  it("não quita sozinho (evita contar a parte recebida duas vezes) e vai para conciliação", async () => {
    await prisma.invoice.update({
      where: { id: invoiceId },
      data: { paidAmount: 47.5 },
    });
    const p = await payment("in_process");
    const out = await reconcileStaleInvoicePayments(
      { getPayment: async () => result(p, "approved") },
      { tenantId: TENANT },
    );
    expect(out.settled).toBe(0);
    const inv = await prisma.invoice.findUniqueOrThrow({
      where: { id: invoiceId },
    });
    expect(inv.status).toBe("PENDING");
    expect(Number(inv.paidAmount)).toBe(47.5); // intocado
    const items = await listPaymentsToReconcile({
      tenantId: TENANT,
      space: SPACE,
    });
    expect(items.map((i) => i.kind)).toEqual(["APPROVED_NOT_APPLIED"]);
    // O Payment foi preservado como aprovado.
    expect(
      (await prisma.payment.findUniqueOrThrow({ where: { id: p.id } })).status,
    ).toBe("approved");
  });
});

describe("recebimento do gateway (M9)", () => {
  it("a baixa pelo gateway grava UM recebimento ligado ao Payment, sem duplicar no replay", async () => {
    const p = await payment("in_process");
    const deps = { getPayment: async () => result(p, "approved") };
    await reconcileStaleInvoicePayments(deps, { tenantId: TENANT });
    await reconcileStaleInvoicePayments(deps, { tenantId: TENANT });
    const receipts = await prisma.invoiceReceipt.findMany({
      where: { invoiceId },
    });
    expect(receipts).toHaveLength(1);
    expect(receipts[0]).toMatchObject({
      source: "GATEWAY",
      paymentId: p.id,
      amountCents: 12345,
    });
  });
});
