/**
 * Recebimentos individuais (M9) contra Postgres real, tenant próprio:
 * cada pagamento manual vira uma parcela auditável; a soma bate com o
 * acumulado; faturas sensíveis não vazam; a trilha genérica não leva valor.
 */

import { randomUUID } from "crypto";
import { afterAll, describe, expect, it, vi } from "vitest";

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
import { createInvoice, markPaid } from "./repository";
import { listInvoiceReceipts } from "./receipts";

const TENANT = `test-receipts-${randomUUID()}`;
const ESCOPO = { tenantId: TENANT, canSeeSensitive: true };
const SEM_SENSIVEL = { tenantId: TENANT, canSeeSensitive: false };
const DONO = { id: "owner-teste", name: "Dono de teste" };

async function fatura(over: { amount: number; description?: string }) {
  return createInvoice(
    {
      type: "RECEIVABLE",
      description: over.description ?? "Horas de outubro",
      amount: over.amount,
      dueDate: "2026-11-20",
    },
    DONO.id,
    "particular",
    TENANT,
  );
}

afterAll(async () => {
  await prisma.invoiceReceipt.deleteMany({ where: { tenantId: TENANT } });
  await prisma.userActivityEvent.deleteMany({ where: { tenantId: TENANT } });
  await prisma.invoice.deleteMany({ where: { tenantId: TENANT } });
});

describe("recebimentos individuais", () => {
  it("cada pagamento vira uma parcela; a soma bate com o acumulado", async () => {
    const inv = await fatura({ amount: 123.45 });
    await markPaid(inv.id, ESCOPO, DONO.id, {
      payment: { paidAt: "2026-10-20", paidAmount: 47.5, paymentMethod: "pix" },
    });
    await markPaid(inv.id, ESCOPO, DONO.id, {
      payment: { paidAt: "2026-10-25", paidAmount: 75.95 },
    });

    const receipts = await listInvoiceReceipts(inv.id, ESCOPO);
    expect(receipts?.map((r) => r.amountCents)).toEqual([4750, 7595]);
    expect(receipts?.map((r) => r.source)).toEqual(["MANUAL", "MANUAL"]);
    expect(receipts?.[0].method).toBe("pix");
    const row = await prisma.invoice.findUniqueOrThrow({
      where: { id: inv.id },
    });
    expect(row.status).toBe("PAID");
    expect(Number(row.paidAmount)).toBe(123.45);
    expect(receipts?.reduce((s, r) => s + r.amountCents, 0)).toBe(12345);
  });

  it("pagamento repetido (duplo envio) não cria parcela a mais", async () => {
    const inv = await fatura({ amount: 100 });
    const pay = () =>
      markPaid(inv.id, ESCOPO, DONO.id, {
        payment: {
          paidAt: "2026-10-20",
          paidAmount: 40,
          expectedPaidAmount: 0,
        },
      });
    await pay();
    await expect(pay()).rejects.toThrow();
    const receipts = await listInvoiceReceipts(inv.id, ESCOPO);
    expect(receipts).toHaveLength(1);
    expect(receipts?.[0].amountCents).toBe(4000);
  });

  it("a trilha genérica INVOICE_PAID continua sem valores", async () => {
    const inv = await fatura({ amount: 1092.27 });
    await markPaid(inv.id, ESCOPO, DONO.id, {
      payment: { paidAt: "2026-10-20", paidAmount: 500 },
    });
    const events = await prisma.userActivityEvent.findMany({
      where: { tenantId: TENANT, entityId: inv.id, type: "INVOICE_PAID" },
    });
    expect(events.length).toBeGreaterThan(0);
    expect(JSON.stringify(events.map((e) => e.changes))).not.toMatch(
      /1092|500|592/,
    );
  });

  it("fatura sensível não expõe parcelas a quem não a vê; outro tenant, nunca", async () => {
    const inv = await fatura({
      amount: 5000,
      description: "Salário — folha",
    });
    await prisma.invoice.update({
      where: { id: inv.id },
      data: { confidential: true },
    });
    await markPaid(inv.id, ESCOPO, DONO.id, {
      payment: { paidAt: "2026-10-20", paidAmount: 1000 },
    });
    expect(await listInvoiceReceipts(inv.id, SEM_SENSIVEL)).toBeNull();
    expect(
      await listInvoiceReceipts(inv.id, {
        tenantId: "outro-tenant",
        canSeeSensitive: true,
      }),
    ).toBeNull();
    expect(await listInvoiceReceipts(inv.id, ESCOPO)).toHaveLength(1);
  });
});
