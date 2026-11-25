/**
 * Recibo de pagamento SaaS (Feature-060.1). Postgres descartável.
 *
 *   node scripts/run-with-test-env.mjs npx vitest run Back_end/src/lib/saas-billing/receipt.integration.test.ts --maxWorkers=1
 */

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Prisma } from "@prisma/client";
import { PDFDocument } from "pdf-lib";
import { prisma } from "@backend/lib/prisma";
import { requireTestDatabaseUrl } from "../../../../test/guard-database";
import {
  disableTriggersForTest,
  enableLedgerCleanup,
} from "./ledger-test-support";
import {
  bindOrganizationProduct,
  insertModule,
  insertOrganization,
  insertProduct,
  publishOfferVersion,
} from "../saas-catalog/repository";
import { AuthorizedOrganizationScope } from "../saas-catalog/scope";
import type { CatalogModule } from "../saas-catalog/types";
import {
  ensureReceipt,
  loadReceiptStatus,
  ReceiptError,
  renderStoredReceiptPdf,
} from "./receipt";
import { createSubscriptionIntent } from "./repository";

const KEY = "erp_juridico" as const;
const RUN = `rec60-${Date.now()}`;
const NOW = new Date("2033-03-10T15:00:00.000Z");

const mod = (key: string, limits: Record<string, number>): CatalogModule => ({
  key,
  features: ["f"],
  write: true,
  limits,
});

const snapshot = {
  packages: {
    free: [mod("erp.processos", { openCases: 10 })],
    plus: [mod("erp.processos", { openCases: 100 })],
    premium: [mod("erp.processos", { openCases: 1000 })],
  },
  promotion: null,
  pricing: {
    stage: "internal_test",
    currency: "BRL",
    packages: {
      plus: { monthlyCents: 18900 },
      premium: { monthlyCents: 38900 },
    },
  },
};

let productId = "";
let versionId = "";
const organizationIds: string[] = [];
const userIds: string[] = [];
let seq = 0;

async function purge(id: string) {
  await prisma.$transaction(async (tx) => {
    await enableLedgerCleanup(tx);
    const subs = await tx.saasSubscription.findMany({
      where: { productId: id },
      select: { id: true },
    });
    const subIds = subs.map((row) => row.id);
    await tx.saasRefundRequest.deleteMany({
      where: { subscriptionId: { in: subIds } },
    });
    await tx.saasReceipt.deleteMany({
      where: { charge: { subscriptionId: { in: subIds } } },
    });
    await tx.saasReconciliationItem.deleteMany({
      where: { subscriptionId: { in: subIds } },
    });
    await tx.saasPaymentAttempt.deleteMany({
      where: { subscriptionId: { in: subIds } },
    });
    await tx.saasBillingEvent.deleteMany({
      where: { subscriptionId: { in: subIds } },
    });
    await tx.saasCharge.deleteMany({
      where: { subscriptionId: { in: subIds } },
    });
    await tx.saasSubscription.deleteMany({ where: { productId: id } });
    await tx.saasGrantEvent.deleteMany({ where: { productId: id } });
    await tx.saasPackageAssignment.deleteMany({ where: { productId: id } });
    await tx.saasPromotionGrant.deleteMany({ where: { productId: id } });
    await tx.saasOrganizationProduct.deleteMany({ where: { productId: id } });
    if (organizationIds.length > 0) {
      await tx.saasOrganization.deleteMany({
        where: { id: { in: organizationIds } },
      });
    }
    await tx.saasOfferVersion.deleteMany({ where: { productId: id } });
    await tx.saasModule.deleteMany({ where: { productId: id } });
    await tx.saasProduct.delete({ where: { id } });
  });
}

beforeAll(async () => {
  requireTestDatabaseUrl();
  const existing = await prisma.saasProduct.findUnique({ where: { key: KEY } });
  if (
    existing &&
    !existing.name.startsWith("rec60") &&
    !existing.name.startsWith("mail33") &&
    !existing.name.startsWith("mp22") &&
    !existing.name.startsWith("f15")
  ) {
    throw new Error("erp_juridico já existe fora deste teste.");
  }
  if (existing) await purge(existing.id);
  const created = await prisma.$transaction(async (tx) => {
    const product = await insertProduct(tx, { key: KEY, name: `${RUN}-erp` });
    await insertModule(tx, {
      productId: product.id,
      key: "erp.processos",
      name: "erp.processos",
    });
    const version = await publishOfferVersion(tx, {
      productId: product.id,
      versionNumber: 1,
      limitsApproved: true,
      snapshot,
      now: NOW,
    });
    return { productId: product.id, versionId: version.id };
  });
  productId = created.productId;
  versionId = created.versionId;
});

afterAll(async () => {
  if (productId) await purge(productId);
  await prisma.user.deleteMany({ where: { id: { in: userIds } } });
  await prisma.$disconnect();
});

async function subscribe() {
  seq += 1;
  const holder = await prisma.user.create({
    data: {
      email: `titular${seq}-${RUN}@recibo.test`,
      password: "x",
      name: "Titular Recibo",
      role: "admin",
      kind: "HUMAN",
      spaces: ["marketing"],
    },
  });
  userIds.push(holder.id);
  const row = await prisma.$transaction((tx) =>
    insertOrganization(tx, `${RUN}-${seq}`),
  );
  organizationIds.push(row.id);
  const scope = AuthorizedOrganizationScope.fromLoadedRow(row);
  await prisma.$transaction((tx) =>
    bindOrganizationProduct(tx, {
      scope,
      productKey: KEY,
      offerVersionId: versionId,
    }),
  );
  const result = await prisma.$transaction((tx) =>
    createSubscriptionIntent(tx, {
      scope,
      holderUserId: holder.id,
      request: {
        productKey: KEY,
        packageCode: "premium",
        billingCycle: "monthly",
      },
      requestKey: `${RUN}-req-${seq}`,
      now: NOW,
    }),
  );
  return { holder, sub: result.subscription, charge: result.charge! };
}

/** O livro financeiro congela cobrança e tentativa: só o `_test` desliga. */
const raw = <T>(fn: (tx: Prisma.TransactionClient) => Promise<T>) =>
  prisma.$transaction(async (tx) => {
    await disableTriggersForTest(tx);
    return fn(tx);
  });

const markPaid = (chargeId: string) =>
  raw((tx) =>
    tx.saasCharge.update({
      where: { id: chargeId },
      data: { status: "paid", paidAt: NOW },
    }),
  );

describe("ensureReceipt (060.1)", () => {
  it("cobrança paga: emite um recibo com número, snapshot e referência", async () => {
    const { charge, sub } = await subscribe();
    await markPaid(charge.id);
    await raw((tx) =>
      tx.saasPaymentAttempt.create({
        data: {
          chargeId: charge.id,
          subscriptionId: sub.id,
          organizationId: charge.organizationId,
          provider: "mercadopago",
          externalId: `mp-${RUN}-1`,
          idempotencyKey: `${RUN}-att-1`,
          status: "approved",
          amountCents: charge.amountCents,
          paymentMethod: "pix",
        },
      }),
    );

    const receipt = await ensureReceipt(prisma, charge.id, NOW);
    expect(receipt.number).toMatch(/^REC-2033-\d{6}$/);
    expect(receipt.organizationId).toBe(charge.organizationId);
    expect(receipt.snapshot).toMatchObject({
      version: 1,
      product: { key: KEY, name: "LegisPro" },
      plan: { code: "premium", cycle: "mensal" },
      amounts: { paidCents: charge.amountCents, currency: "BRL" },
      payer: { holderName: "Titular Recibo" },
      transaction: { reference: `mp-${RUN}-1` },
    });
    expect(receipt.snapshot.amounts.grossCents).toBe(38900);
    expect(receipt.snapshot.paidAt).toBe(NOW.toISOString());
  });

  it("repetir devolve o mesmo recibo; chamadas paralelas emitem um só", async () => {
    const { charge } = await subscribe();
    await markPaid(charge.id);
    const results = await Promise.all(
      Array.from({ length: 6 }, () => ensureReceipt(prisma, charge.id, NOW)),
    );
    expect(new Set(results.map((r) => r.id)).size).toBe(1);
    expect(
      await prisma.saasReceipt.count({ where: { chargeId: charge.id } }),
    ).toBe(1);
    expect((await ensureReceipt(prisma, charge.id, NOW)).id).toBe(
      results[0]!.id,
    );
  });

  it("os números são sequenciais e únicos no ano", async () => {
    const a = await subscribe();
    const b = await subscribe();
    await markPaid(a.charge.id);
    await markPaid(b.charge.id);
    const ra = await ensureReceipt(prisma, a.charge.id, NOW);
    const rb = await ensureReceipt(prisma, b.charge.id, NOW);
    expect(ra.number).not.toBe(rb.number);
    expect(Number(rb.number.slice(-6))).toBe(Number(ra.number.slice(-6)) + 1);
  });

  it("cobrança em aberto, vencida ou anulada: sem recibo", async () => {
    const { charge } = await subscribe();
    await expect(ensureReceipt(prisma, charge.id, NOW)).rejects.toMatchObject({
      code: "NOT_PAID",
    });
    await raw((tx) =>
      tx.saasCharge.update({
        where: { id: charge.id },
        data: { status: "void" },
      }),
    );
    await expect(ensureReceipt(prisma, charge.id, NOW)).rejects.toBeInstanceOf(
      ReceiptError,
    );
    expect(
      await prisma.saasReceipt.count({ where: { chargeId: charge.id } }),
    ).toBe(0);
  });

  it("cobrança inexistente: NOT_FOUND", async () => {
    await expect(
      ensureReceipt(prisma, `nao-existe-${RUN}`, NOW),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("o recibo emitido é imutável no banco (sem editar nem apagar)", async () => {
    const { charge } = await subscribe();
    await markPaid(charge.id);
    const receipt = await ensureReceipt(prisma, charge.id, NOW);
    await expect(
      prisma.saasReceipt.update({
        where: { id: receipt.id },
        data: { productKey: "outro" },
      }),
    ).rejects.toThrow();
    await expect(
      prisma.saasReceipt.delete({ where: { id: receipt.id } }),
    ).rejects.toThrow();
  });

  it("estorno parcial confirmado: o recibo marca o valor; pedido não confirmado não conta", async () => {
    const { charge, sub, holder } = await subscribe();
    await markPaid(charge.id);
    const receipt = await ensureReceipt(prisma, charge.id, NOW);
    const refund = (n: number, status: string, confirmedCents: number | null) =>
      raw((tx) =>
        tx.saasRefundRequest.create({
          data: {
            chargeId: charge.id,
            subscriptionId: sub.id,
            organizationId: charge.organizationId,
            attemptId: `att-${RUN}-${n}`,
            amountCents: 5000,
            reason: "estorno parcial de teste",
            status,
            requestedByUserId: holder.id,
            requestedByKind: "master",
            decidedByUserId: holder.id,
            decidedAt: NOW,
            executedAt: status === "denied" ? null : NOW,
            idempotencyKey: `${RUN}-refund-${charge.id}-${n}`,
            confirmedCents,
          },
        }),
      );
    await refund(1, "denied", null);
    await refund(2, "failed", null);
    expect(await loadReceiptStatus(prisma, charge.id)).toEqual({
      kind: "paid",
    });

    await refund(3, "confirmed", 5000);
    expect(await loadReceiptStatus(prisma, charge.id)).toEqual({
      kind: "partially_refunded",
      refundedCents: 5000,
    });
    const bytes = await renderStoredReceiptPdf(prisma, receipt);
    expect(Buffer.from(bytes.slice(0, 5)).toString()).toBe("%PDF-");
  });

  it("estorno depois da emissão: o PDF acompanha o estado, o recibo não muda", async () => {
    const { charge } = await subscribe();
    await markPaid(charge.id);
    const receipt = await ensureReceipt(prisma, charge.id, NOW);
    expect(await loadReceiptStatus(prisma, charge.id)).toEqual({
      kind: "paid",
    });

    await raw((tx) =>
      tx.saasCharge.update({
        where: { id: charge.id },
        data: { status: "refunded" },
      }),
    );
    expect(await loadReceiptStatus(prisma, charge.id)).toMatchObject({
      kind: "refunded",
    });
    const bytes = await renderStoredReceiptPdf(prisma, receipt);
    const doc = await PDFDocument.load(bytes);
    expect(doc.getTitle()).toBe(`Recibo ${receipt.number}`);

    const stored = await prisma.saasReceipt.findUniqueOrThrow({
      where: { id: receipt.id },
    });
    expect(stored.snapshot).toEqual(receipt.snapshot);
  });
});
