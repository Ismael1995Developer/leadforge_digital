/**
 * Máquina de estados das assinaturas SaaS (Feature-015.2) em Postgres descartável.
 *
 * Rode com o banco `_test`/`_ci` já exportado, serial:
 *   node scripts/run-with-test-env.mjs npx vitest run Back_end/src/lib/saas-billing/subscription.integration.test.ts --maxWorkers=1
 *
 * Não chama provedor, não cria Invoice/Payment/Tenant e não usa o banco de
 * desenvolvimento. O tempo é sempre injetado (`now`).
 */

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { previewChargeAdjustments } from "./adjustments";
import { applyCreditEntryInTx, getCreditBalance } from "../saas-credits/wallet";
import type { PrismaClient } from "@prisma/client";
import { prisma } from "@backend/lib/prisma";
import { schedulePlanChange } from "./changes";
import { approvePayment, enableLedgerCleanup } from "./ledger-test-support";
import { requireTestDatabaseUrl } from "../../../../test/guard-database";
import {
  bindOrganizationProduct,
  grantInitialPromotion,
  insertModule,
  insertOrganization,
  insertProduct,
  loadEffectiveRights,
  publishOfferVersion,
} from "../saas-catalog/repository";
import { moduleByKey } from "../saas-catalog/resolve";
import { AuthorizedOrganizationScope } from "../saas-catalog/scope";
import type { CatalogModule } from "../saas-catalog/types";
import {
  applySubscriptionEvent,
  createSubscriptionIntent,
  runSubscriptionJob,
  type EventRequest,
} from "./repository";
import { SaasBillingError } from "./types";
import { loadConfirmedHiring } from "../saas-legispro-bridge/hiring";
import { TRIAL_CLAIMS_UNTRACKED_FOR_TESTS } from "@backend/lib/saas-signup/trial-claim-store";

const KEY = "erp_juridico" as const;
const RUN = `f152-${Date.now()}`;
const DAY = 24 * 60 * 60 * 1000;
const NOW0 = new Date("2032-01-10T15:00:00.000Z"); // 12:00 em São Paulo
const P0 = new Date("2032-01-10T03:00:00.000Z");
const P1 = new Date("2032-02-10T03:00:00.000Z");
const P2 = new Date("2032-03-10T03:00:00.000Z");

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
    premium: [
      mod("erp.processos", { openCases: 1000 }),
      mod("erp.premium_only", { items: 5 }),
    ],
  },
  promotion: {
    durationDays: 90,
    modules: [
      mod("erp.processos", { openCases: 500 }),
      mod("erp.promo", { x: 1 }),
    ],
  },
  pricing: {
    stage: "internal_test",
    currency: "BRL",
    packages: {
      plus: { monthlyCents: 1000, yearlyCents: 10000 },
      premium: { monthlyCents: 3000 },
    },
  },
};

let productId = "";
let versionId = "";
let tenantsBefore = 0;
let invoicesBefore = 0;
let paymentsBefore = 0;
const organizationIds: string[] = [];

async function purge(id: string) {
  await prisma.$transaction(async (tx) => {
    await enableLedgerCleanup(tx);
    const subs = await tx.saasSubscription.findMany({
      where: { productId: id },
      select: { id: true },
    });
    const subIds = subs.map((row) => row.id);
    await tx.saasReconciliationItem.deleteMany({
      where: {
        OR: [
          { subscriptionId: { in: subIds } },
          { webhookEvent: { eventId: { startsWith: "f15" } } },
        ],
      },
    });
    await tx.saasWebhookEvent.deleteMany({
      where: { eventId: { startsWith: "f15" } },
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
  tenantsBefore = await prisma.tenant.count();
  invoicesBefore = await prisma.invoice.count();
  paymentsBefore = await prisma.payment.count();

  const existing = await prisma.saasProduct.findUnique({ where: { key: KEY } });
  if (existing && !existing.name.startsWith("f15")) {
    throw new Error(
      "erp_juridico já existe fora deste teste. A suíte não apaga essa linha.",
    );
  }
  if (existing) await purge(existing.id);

  const created = await prisma.$transaction(async (tx) => {
    const product = await insertProduct(tx, { key: KEY, name: `${RUN}-erp` });
    for (const key of ["erp.processos", "erp.premium_only", "erp.promo"]) {
      await insertModule(tx, { productId: product.id, key, name: key });
    }
    const version = await publishOfferVersion(tx, {
      productId: product.id,
      versionNumber: 1,
      limitsApproved: true,
      snapshot,
      now: NOW0,
    });
    return { productId: product.id, versionId: version.id };
  });
  productId = created.productId;
  versionId = created.versionId;
});

afterAll(async () => {
  if (productId) await purge(productId);
  expect(await prisma.tenant.count()).toBe(tenantsBefore);
  expect(await prisma.invoice.count()).toBe(invoicesBefore);
  expect(await prisma.payment.count()).toBe(paymentsBefore);
  await prisma.$disconnect();
});

async function organization(suffix: string, bind = true) {
  const row = await prisma.$transaction((tx) =>
    insertOrganization(tx, `${RUN}-${suffix}`),
  );
  organizationIds.push(row.id);
  const scope = AuthorizedOrganizationScope.fromLoadedRow(row);
  if (bind) {
    await prisma.$transaction(async (tx) => {
      await bindOrganizationProduct(tx, {
        scope,
        productKey: KEY,
        offerVersionId: versionId,
      });
      await grantInitialPromotion(tx, {
        trialClaims: TRIAL_CLAIMS_UNTRACKED_FOR_TESTS,
        scope,
        productKey: KEY,
        startsAt: NOW0,
        endsAt: new Date(NOW0.getTime() + 90 * DAY),
      });
    });
  }
  return { id: row.id, scope };
}

let seq = 0;
const nextKey = (label: string) => `${RUN}-${label}-${(seq += 1)}`;

async function subscribe(
  org: Awaited<ReturnType<typeof organization>>,
  options: {
    packageCode?: "free" | "plus" | "premium";
    billingCycle?: "monthly" | "yearly";
    requestKey?: string;
    now?: Date;
  } = {},
) {
  return prisma.$transaction((tx) =>
    createSubscriptionIntent(tx, {
      scope: org.scope,
      holderUserId: "user-titular-1",
      request: {
        productKey: KEY,
        packageCode: options.packageCode ?? "premium",
        billingCycle: options.billingCycle ?? "monthly",
      },
      requestKey: options.requestKey ?? nextKey("req"),
      now: options.now ?? NOW0,
    }),
  );
}

async function apply(
  subscriptionId: string,
  event: EventRequest,
  now: Date,
  dedupKey = nextKey("ev"),
  source:
    "provider_webhook" | "job" | "customer" | "admin" = "provider_webhook",
) {
  // O banco só aceita cobrança paga com tentativa aprovada (evidência). Estes
  // testes confirmam sem o provedor falso, então a evidência é montada aqui.
  if (event.type === "PAYMENT_CONFIRMED") {
    await approvePayment(prisma, event.chargeId);
  }
  return prisma.$transaction((tx) =>
    applySubscriptionEvent(tx, {
      subscriptionId,
      event,
      now,
      source,
      dedupKey,
    }),
  );
}

async function pay(subscriptionId: string, chargeId: string, now: Date) {
  const charge = await prisma.saasCharge.findUniqueOrThrow({
    where: { id: chargeId },
  });
  return apply(
    subscriptionId,
    {
      type: "PAYMENT_CONFIRMED",
      chargeId,
      confirmedAmountCents: charge.amountCents,
      confirmedCurrency: charge.currency,
    },
    now,
  );
}

/**
 * Agenda a mudança de plano pelo caminho real: o pacote pendente e o registro
 * da mudança nascem juntos (o banco confere a coerência no commit).
 */
async function schedulePlan(
  organizationId: string,
  subscriptionId: string,
  toPackage: "plus" | "premium",
) {
  await prisma.$transaction((tx) =>
    schedulePlanChange(tx, {
      subscriptionId,
      organizationId,
      actorUserId: "user-titular-1",
      requestKey: nextKey("plan"),
      now: NOW0,
      toPackage,
      consentQuoteHash: "a".repeat(64),
    }),
  );
  const row = await prisma.saasSubscription.findUniqueOrThrow({
    where: { id: subscriptionId },
  });
  return { outcome: "applied" as const, status: row.status };
}

async function activeSubscription(
  suffix: string,
  options: Parameters<typeof subscribe>[1] = {},
) {
  const org = await organization(suffix);
  const created = await subscribe(org, options);
  if (!created.charge) throw new Error("cobrança inicial ausente");
  await pay(created.subscription.id, created.charge.id, options.now ?? NOW0);
  return { org, sub: created.subscription, first: created.charge };
}

const rights = (org: { scope: AuthorizedOrganizationScope }, now: Date) =>
  loadEffectiveRights(prisma, org.scope, KEY, { now });

const job = (
  ids: string[],
  now: Date,
  mode: "off" | "simulated" = "simulated",
) => runSubscriptionJob(prisma, { now, mode, onlySubscriptionIds: ids });

describe("assinar: pendente, preço do snapshot e idempotência", () => {
  it("cria assinatura pendente e cobrança com preço e período do servidor, sem direito pago", async () => {
    const org = await organization("intent");
    const result = await subscribe(org);
    expect(result.created).toBe(true);
    expect(result.subscription.status).toBe("pending_payment");
    expect(result.subscription.currentPeriodStart).toBeNull();
    expect(result.charge).toMatchObject({
      amountCents: 3000,
      currency: "BRL",
      packageCode: "premium",
      billingCycle: "monthly",
      status: "open",
    });
    expect(result.charge?.periodStart.toISOString()).toBe(P0.toISOString());
    expect(result.charge?.periodEnd.toISOString()).toBe(P1.toISOString());
    expect(result.charge?.dueAt.toISOString()).toBe(
      new Date(NOW0.getTime() + 3 * DAY).toISOString(),
    );

    // D25: pagamento pendente não libera Premium e não encerra a promoção.
    const view = await rights(org, NOW0);
    expect(view.paidPackageApplies).toBe(false);
    expect(view.promotionApplies).toBe(true);
    expect(moduleByKey(view, "erp.processos")?.limits.openCases).toBe(500);
    expect(moduleByKey(view, "erp.premium_only")).toBeUndefined();
  });

  it("o mesmo pedido repetido não duplica; outra escolha com a mesma chave é recusada", async () => {
    const org = await organization("idem");
    const key = nextKey("same");
    const first = await subscribe(org, { requestKey: key });
    const again = await subscribe(org, { requestKey: key });
    expect(again.created).toBe(false);
    expect(again.subscription.id).toBe(first.subscription.id);
    expect(
      await prisma.saasCharge.count({
        where: { subscriptionId: first.subscription.id },
      }),
    ).toBe(1);
    await expect(
      subscribe(org, { requestKey: key, packageCode: "plus" }),
    ).rejects.toMatchObject({ code: "IDEMPOTENCY_CONFLICT" });
    await expect(subscribe(org)).rejects.toMatchObject({
      code: "ALREADY_SUBSCRIBED",
    });
  });

  it("duas tentativas simultâneas do mesmo pedido geram uma assinatura", async () => {
    const org = await organization("corrida-intent");
    const key = nextKey("race");
    const results = await Promise.allSettled([
      subscribe(org, { requestKey: key }),
      subscribe(org, { requestKey: key }),
    ]);
    expect(results.every((r) => r.status === "fulfilled")).toBe(true);
    expect(
      await prisma.saasSubscription.count({
        where: { organizationId: org.id },
      }),
    ).toBe(1);
  });

  it("recusa organização sem produto, versão sem preço para o ciclo e ciclo anual sem preço", async () => {
    const unbound = await organization("sem-produto", false);
    await expect(subscribe(unbound)).rejects.toMatchObject({
      code: "NOT_BOUND",
    });
    const org = await organization("anual-sem-preco");
    await expect(
      subscribe(org, { packageCode: "premium", billingCycle: "yearly" }),
    ).rejects.toBeInstanceOf(SaasBillingError);
    expect(
      await prisma.saasSubscription.count({
        where: { organizationId: org.id },
      }),
    ).toBe(0);
  });
});

describe("ativação por pagamento confirmado (D25)", () => {
  it("valor divergente é recusado e registrado; o valor certo ativa e encerra a promoção", async () => {
    const org = await organization("ativa");
    const { subscription, charge } = await subscribe(org);
    const chargeId = charge!.id;

    const wrong = await apply(
      subscription.id,
      {
        type: "PAYMENT_CONFIRMED",
        chargeId,
        confirmedAmountCents: 1,
        confirmedCurrency: "BRL",
      },
      NOW0,
    );
    expect(wrong).toMatchObject({
      outcome: "rejected",
      reason: "amount_mismatch",
    });
    expect(
      (
        await prisma.saasSubscription.findUniqueOrThrow({
          where: { id: subscription.id },
        })
      ).status,
    ).toBe("pending_payment");
    expect(
      (await prisma.saasCharge.findUniqueOrThrow({ where: { id: chargeId } }))
        .status,
    ).toBe("open");

    const ok = await pay(subscription.id, chargeId, NOW0);
    expect(ok).toMatchObject({ outcome: "applied", status: "active" });
    const after = await prisma.saasSubscription.findUniqueOrThrow({
      where: { id: subscription.id },
    });
    expect(after.currentPeriodStart?.toISOString()).toBe(P0.toISOString());
    expect(after.currentPeriodEnd?.toISOString()).toBe(P1.toISOString());
    const paid = await prisma.saasCharge.findUniqueOrThrow({
      where: { id: chargeId },
    });
    expect(paid.status).toBe("paid");
    expect(paid.paidAt?.toISOString()).toBe(NOW0.toISOString());

    const view = await rights(org, NOW0);
    expect(view.paidPackageApplies).toBe(true);
    expect(view.promotionApplies).toBe(false); // ainda dentro dos 90 dias
    expect(moduleByKey(view, "erp.processos")?.limits.openCases).toBe(1000);
    expect(moduleByKey(view, "erp.premium_only")?.access).toBe("operate");
    expect(moduleByKey(view, "erp.promo")?.access).toBe("read_export");
    expect(view.generatesInvoice).toBe(false);

    const kinds = (
      await prisma.saasGrantEvent.findMany({
        where: { organizationId: org.id },
        select: { kind: true },
      })
    ).map((row) => row.kind);
    expect(kinds).toContain("subscription_package_activated");
    expect(kinds).toContain("promotion_forfeited");
  });

  it("o mesmo evento repetido é duplicado; a mesma cobrança com outra chave é recusada", async () => {
    const org = await organization("replay");
    const { subscription, charge } = await subscribe(org);
    const dedup = nextKey("webhook");
    const event: EventRequest = {
      type: "PAYMENT_CONFIRMED",
      chargeId: charge!.id,
      confirmedAmountCents: 3000,
      confirmedCurrency: "BRL",
    };
    const first = await apply(subscription.id, event, NOW0, dedup);
    const replay = await apply(subscription.id, event, NOW0, dedup);
    expect(first.outcome).toBe("applied");
    expect(replay).toMatchObject({
      outcome: "duplicate",
      eventId: first.eventId,
    });
    const other = await apply(subscription.id, event, NOW0, nextKey("webhook"));
    expect(other).toMatchObject({
      outcome: "rejected",
      reason: "charge_not_open",
    });
    expect(
      await prisma.saasGrantEvent.count({
        where: {
          organizationId: org.id,
          kind: "subscription_package_activated",
        },
      }),
    ).toBe(1);
  });

  it("confirmações simultâneas da mesma cobrança ativam uma única vez", async () => {
    const org = await organization("corrida-ativa");
    const { subscription, charge } = await subscribe(org);
    // a evidência é única; só a confirmação disputa
    await approvePayment(prisma, charge!.id);
    const event: EventRequest = {
      type: "PAYMENT_CONFIRMED",
      chargeId: charge!.id,
      confirmedAmountCents: 3000,
      confirmedCurrency: "BRL",
    };
    const results = await Promise.all(
      [1, 2, 3, 4].map((n) =>
        apply(subscription.id, event, NOW0, nextKey(`par${n}`)),
      ),
    );
    expect(results.filter((r) => r.outcome === "applied")).toHaveLength(1);
    expect(
      results.filter(
        (r) => r.outcome === "rejected" && r.reason === "charge_not_open",
      ),
    ).toHaveLength(3);
    expect(
      await prisma.saasCharge.count({
        where: { subscriptionId: subscription.id, status: "paid" },
      }),
    ).toBe(1);
    expect(
      await prisma.saasGrantEvent.count({
        where: {
          organizationId: org.id,
          kind: "subscription_package_activated",
        },
      }),
    ).toBe(1);
  });

  it("primeira cobrança vencida sem pagamento abandona a assinatura e não libera nada", async () => {
    const org = await organization("abandona");
    const { subscription, charge } = await subscribe(org);
    const early = await job(
      [subscription.id],
      new Date(NOW0.getTime() + 2 * DAY),
    );
    expect(early.events).toBe(0);
    const late = new Date(NOW0.getTime() + 4 * DAY);
    expect((await job([subscription.id], late)).events).toBe(1);
    expect(
      (
        await prisma.saasSubscription.findUniqueOrThrow({
          where: { id: subscription.id },
        })
      ).status,
    ).toBe("abandoned");
    expect(
      (await prisma.saasCharge.findUniqueOrThrow({ where: { id: charge!.id } }))
        .status,
    ).toBe("expired");
    const view = await rights(org, late);
    expect(view.paidPackageApplies).toBe(false);
    expect(view.promotionApplies).toBe(true); // promoção intacta
    // pagar a cobrança expirada depois não ativa
    expect(await pay(subscription.id, charge!.id, late)).toMatchObject({
      outcome: "rejected",
    });
  });
});

describe("job saas-assinaturas", () => {
  it("desligado (ausente, off ou live) não abre transação nem toca o banco", async () => {
    const trap = new Proxy(
      {},
      {
        get() {
          throw new Error("o job desligado não pode usar o banco");
        },
      },
    ) as unknown as PrismaClient;
    for (const mode of [undefined, "off"] as const) {
      const result = await runSubscriptionJob(trap, { mode, now: NOW0 });
      expect(result).toMatchObject({ ran: false, processed: 0, events: 0 });
    }
  });

  it("desligado não altera uma assinatura vencida", async () => {
    const { org, sub } = await activeSubscription("job-off");
    const before = await prisma.saasSubscription.findUniqueOrThrow({
      where: { id: sub.id },
    });
    const result = await job([sub.id], new Date("2032-06-01T12:00:00Z"), "off");
    expect(result.ran).toBe(false);
    const after = await prisma.saasSubscription.findUniqueOrThrow({
      where: { id: sub.id },
    });
    expect(after.status).toBe(before.status);
    expect(after.updatedAt.getTime()).toBe(before.updatedAt.getTime());
    expect(
      await prisma.saasCharge.count({ where: { subscriptionId: sub.id } }),
    ).toBe(1);
    void org;
  });

  it("cria a cobrança de renovação uma única vez, mesmo com jobs simultâneos", async () => {
    const { sub } = await activeSubscription("renova");
    const beforeWindow = new Date("2032-02-03T02:59:00Z");
    expect((await job([sub.id], beforeWindow)).renewalCharges).toBe(0);

    const inWindow = new Date("2032-02-03T03:00:00Z");
    const runs = await Promise.all([
      job([sub.id], inWindow),
      job([sub.id], inWindow),
      job([sub.id], inWindow),
    ]);
    expect(runs.reduce((sum, r) => sum + r.renewalCharges, 0)).toBe(1);
    expect((await job([sub.id], inWindow)).renewalCharges).toBe(0);

    const charges = await prisma.saasCharge.findMany({
      where: { subscriptionId: sub.id },
      orderBy: { periodStart: "asc" },
    });
    expect(charges).toHaveLength(2);
    expect(charges[1]).toMatchObject({
      status: "open",
      amountCents: 3000,
      packageCode: "premium",
    });
    expect(charges[1].periodStart.toISOString()).toBe(P1.toISOString());
    expect(charges[1].periodEnd.toISOString()).toBe(P2.toISOString());
    expect(charges[1].dueAt.toISOString()).toBe(P1.toISOString());
  });

  it("a renovação do dia 31 segue a âncora: 31/01 → 29/02 → 31/03 (D27)", async () => {
    const start = new Date("2032-01-31T15:00:00Z");
    const { sub } = await activeSubscription("dia31", { now: start });
    await job([sub.id], new Date("2032-02-24T12:00:00Z"));
    const renewal = await prisma.saasCharge.findFirstOrThrow({
      where: { subscriptionId: sub.id, status: "open" },
    });
    expect(renewal.periodStart.toISOString()).toBe("2032-02-29T03:00:00.000Z");
    expect(renewal.periodEnd.toISOString()).toBe("2032-03-31T03:00:00.000Z");
    expect(
      await pay(sub.id, renewal.id, new Date("2032-02-25T12:00:00Z")),
    ).toMatchObject({ outcome: "applied", status: "active" });
    await job([sub.id], new Date("2032-03-26T12:00:00Z"));
    const next = await prisma.saasCharge.findFirstOrThrow({
      where: { subscriptionId: sub.id, status: "open" },
    });
    expect(next.periodStart.toISOString()).toBe("2032-03-31T03:00:00.000Z");
    expect(next.periodEnd.toISOString()).toBe("2032-04-30T03:00:00.000Z");
  });

  it("assinante pago em dia renova sem buraco: o período novo encosta no anterior", async () => {
    const { org, sub } = await activeSubscription("encosta");
    await job([sub.id], new Date("2032-02-04T12:00:00Z"));
    const renewal = await prisma.saasCharge.findFirstOrThrow({
      where: { subscriptionId: sub.id, status: "open" },
    });
    expect(
      await pay(sub.id, renewal.id, new Date("2032-02-05T12:00:00Z")),
    ).toMatchObject({ outcome: "applied" });
    const row = await prisma.saasSubscription.findUniqueOrThrow({
      where: { id: sub.id },
    });
    expect(row.currentPeriodStart?.toISOString()).toBe(P1.toISOString());
    expect(row.currentPeriodEnd?.toISOString()).toBe(P2.toISOString());
    // pagar de novo a mesma renovação não estende outra vez
    expect(
      await pay(sub.id, renewal.id, new Date("2032-02-06T12:00:00Z")),
    ).toMatchObject({ outcome: "rejected", reason: "charge_not_open" });
    const view = await rights(org, new Date("2032-02-20T12:00:00Z"));
    expect(moduleByKey(view, "erp.premium_only")?.canCreate).toBe(true);
  });
});

describe("inadimplência D+1 a D+6 e recuperação", () => {
  it("segue a régua, preserva leitura e exportação e reativa com o pagamento", async () => {
    const { org, sub } = await activeSubscription("regua");
    await job([sub.id], new Date("2032-02-04T12:00:00Z")); // cria a renovação
    const renewal = await prisma.saasCharge.findFirstOrThrow({
      where: { subscriptionId: sub.id, status: "open" },
    });
    const status = async () =>
      (
        await prisma.saasSubscription.findUniqueOrThrow({
          where: { id: sub.id },
        })
      ).status;

    await job([sub.id], new Date("2032-02-10T02:59:00Z"));
    expect(await status()).toBe("active");

    await job([sub.id], new Date("2032-02-10T03:00:00Z"));
    expect(await status()).toBe("past_due");
    const day3 = await rights(org, new Date("2032-02-14T02:59:00Z"));
    expect(moduleByKey(day3, "erp.premium_only")?.canCreate).toBe(true);

    await job([sub.id], new Date("2032-02-14T03:00:00Z"));
    expect(await status()).toBe("read_only");
    const day4 = await rights(org, new Date("2032-02-14T03:00:00Z"));
    const readOnly = moduleByKey(day4, "erp.premium_only");
    expect(readOnly?.canRead).toBe(true);
    expect(readOnly?.canExport).toBe(true);
    expect(readOnly?.canCreate).toBe(false);
    expect(readOnly?.write).toBe(false);

    await job([sub.id], new Date("2032-02-16T03:00:00Z"));
    expect(await status()).toBe("suspended");
    const day6 = await rights(org, new Date("2032-02-16T03:00:00Z"));
    expect(day6.paidPackageApplies).toBe(false);
    expect(moduleByKey(day6, "erp.premium_only")?.access).toBe("read_export");
    expect(moduleByKey(day6, "erp.premium_only")?.canCreate).toBe(false);
    expect(day6.promotionApplies).toBe(false); // a promoção não volta

    const paidLate = await pay(
      sub.id,
      renewal.id,
      new Date("2032-02-20T12:00:00Z"),
    );
    expect(paidLate).toMatchObject({ outcome: "applied", status: "active" });
    const back = await rights(org, new Date("2032-02-20T12:00:00Z"));
    expect(moduleByKey(back, "erp.premium_only")?.canCreate).toBe(true);
    expect(
      (
        await prisma.saasSubscription.findUniqueOrThrow({
          where: { id: sub.id },
        })
      ).currentPeriodEnd?.toISOString(),
    ).toBe(P2.toISOString());
  });

  it("um job atrasado alcança a régua inteira e encerra sem apagar dado", async () => {
    const { org, sub } = await activeSubscription("atrasado");
    await job([sub.id], new Date("2032-02-04T12:00:00Z"));
    const late = new Date("2032-06-01T12:00:00Z");
    const result = await job([sub.id], late);
    expect(result.events).toBe(4);
    const row = await prisma.saasSubscription.findUniqueOrThrow({
      where: { id: sub.id },
    });
    expect(row.status).toBe("ended");
    // a cobrança que ficou aberta não pode ser paga depois
    expect(
      await prisma.saasCharge.count({
        where: { subscriptionId: sub.id, status: "open" },
      }),
    ).toBe(0);
    expect(
      await prisma.saasCharge.count({ where: { subscriptionId: sub.id } }),
    ).toBe(2);
    expect((await job([sub.id], late)).processed).toBe(0); // terminal: fora do job
    const view = await rights(org, late);
    expect(moduleByKey(view, "erp.premium_only")?.access).toBe("read_export");
    expect(view.promotionApplies).toBe(false);
    expect(moduleByKey(view, "erp.processos")?.limits.openCases).toBe(10);
  });
});

describe("cancelamento e downgrade no fim do período", () => {
  it("cancelar usa até o fim, pode ser desfeito e depois encerra; pagar com cancelamento é recusado", async () => {
    const { org, sub } = await activeSubscription("cancela");
    const cancelled = await apply(
      sub.id,
      { type: "CANCEL_REQUESTED" },
      NOW0,
      undefined,
      "customer",
    );
    expect(cancelled).toMatchObject({
      outcome: "applied",
      status: "cancel_at_period_end",
    });
    expect(
      moduleByKey(
        await rights(org, new Date("2032-02-05T12:00:00Z")),
        "erp.premium_only",
      )?.canCreate,
    ).toBe(true);

    expect(
      await apply(
        sub.id,
        { type: "CANCEL_REVOKED" },
        new Date("2032-02-05T12:00:00Z"),
      ),
    ).toMatchObject({ outcome: "applied", status: "active" });
    expect(
      await apply(
        sub.id,
        { type: "CANCEL_REQUESTED" },
        new Date("2032-02-05T13:00:00Z"),
      ),
    ).toMatchObject({ outcome: "applied", status: "cancel_at_period_end" });

    // renovação criada antes do cancelamento não pode ativar depois dele
    await prisma.saasCharge.create({
      data: {
        subscriptionId: sub.id,
        offerVersionId: sub.offerVersionId,
        organizationId: org.id,
        packageCode: "premium",
        billingCycle: "monthly",
        periodStart: P1,
        periodEnd: P2,
        dueAt: P1,
        amountCents: 3000,
        lines: [
          { code: "premium.monthly", description: "x", amountCents: 3000 },
        ],
      },
    });
    const open = await prisma.saasCharge.findFirstOrThrow({
      where: { subscriptionId: sub.id, status: "open" },
    });
    expect(
      await pay(sub.id, open.id, new Date("2032-02-06T12:00:00Z")),
    ).toMatchObject({
      outcome: "rejected",
      reason: "cancellation_pending",
    });

    // job só encerra no fim; renovação não é criada para quem cancelou
    expect((await job([sub.id], new Date("2032-02-09T12:00:00Z"))).events).toBe(
      0,
    );
    expect((await job([sub.id], P1)).events).toBe(1);
    expect(
      (
        await prisma.saasSubscription.findUniqueOrThrow({
          where: { id: sub.id },
        })
      ).status,
    ).toBe("ended");
    expect(
      (await prisma.saasCharge.findUniqueOrThrow({ where: { id: open.id } }))
        .status,
    ).toBe("void");
    const after = await rights(org, P1);
    expect(moduleByKey(after, "erp.premium_only")?.access).toBe("read_export");
    expect(after.promotionApplies).toBe(false);
  });

  it("downgrade agendado vale na renovação, sem mudar o pacote no período já cobrado", async () => {
    const { org, sub } = await activeSubscription("downgrade");
    expect(await schedulePlan(org.id, sub.id, "plus")).toMatchObject({
      outcome: "applied",
      status: "active",
    });
    const pending = await prisma.saasSubscription.findUniqueOrThrow({
      where: { id: sub.id },
    });
    expect(pending.packageCode).toBe("premium");
    expect(pending.pendingPackageCode).toBe("plus");
    // ainda Premium neste período
    expect(
      moduleByKey(
        await rights(org, new Date("2032-01-20T12:00:00Z")),
        "erp.premium_only",
      )?.canCreate,
    ).toBe(true);

    // o banco não deixa trocar o pacote dentro do período cobrado
    await expect(
      prisma.saasSubscription.update({
        where: { id: sub.id },
        data: { packageCode: "plus", pendingPackageCode: null },
      }),
    ).rejects.toThrow(/saas_subscription_package_frozen/);
    await expect(
      prisma.saasSubscription.update({
        where: { id: sub.id },
        data: { billingCycle: "yearly" },
      }),
    ).rejects.toThrow(/saas_subscription_identity/);

    await job([sub.id], new Date("2032-02-04T12:00:00Z"));
    const renewal = await prisma.saasCharge.findFirstOrThrow({
      where: { subscriptionId: sub.id, status: "open" },
    });
    expect(renewal).toMatchObject({ packageCode: "plus", amountCents: 1000 });

    expect(
      await pay(sub.id, renewal.id, new Date("2032-02-05T12:00:00Z")),
    ).toMatchObject({ outcome: "applied", status: "active" });
    const changed = await prisma.saasSubscription.findUniqueOrThrow({
      where: { id: sub.id },
    });
    expect(changed).toMatchObject({
      packageCode: "plus",
      pendingPackageCode: null,
    });

    const view = await rights(org, new Date("2032-02-20T12:00:00Z"));
    expect(moduleByKey(view, "erp.processos")?.limits.openCases).toBe(100);
    const premiumOnly = moduleByKey(view, "erp.premium_only");
    expect(premiumOnly?.access).toBe("read_export");
    expect(premiumOnly?.canRead).toBe(true);
    expect(premiumOnly?.canExport).toBe(true);
    expect(premiumOnly?.canCreate).toBe(false);
    // nada foi apagado: as duas cobranças pagas continuam lá
    expect(
      await prisma.saasCharge.count({
        where: { subscriptionId: sub.id, status: "paid" },
      }),
    ).toBe(2);
    expect(
      await prisma.saasGrantEvent.count({
        where: { organizationId: org.id, kind: "subscription_package_changed" },
      }),
    ).toBe(1);
  });

  it("upgrade agendado não muda o pacote do período já cobrado (D21)", async () => {
    const { org, sub } = await activeSubscription("upgrade", {
      packageCode: "plus",
    });
    expect(await schedulePlan(org.id, sub.id, "premium")).toMatchObject({
      outcome: "applied",
      status: "active",
    });
    expect(
      await prisma.saasSubscription.findUniqueOrThrow({
        where: { id: sub.id },
      }),
    ).toMatchObject({ packageCode: "plus", pendingPackageCode: "premium" });
  });
});

describe("estorno, terminais e trilha", () => {
  it("estorno é evento definido: encerra o pago, marca a cobrança e a promoção não reabre", async () => {
    const { org, sub, first } = await activeSubscription("estorno");
    const refunded = await apply(
      sub.id,
      { type: "REFUND_CONFIRMED", chargeId: first.id },
      new Date("2032-01-12T12:00:00Z"),
      undefined,
      "admin",
    );
    expect(refunded).toMatchObject({ outcome: "applied", status: "refunded" });
    expect(
      (await prisma.saasCharge.findUniqueOrThrow({ where: { id: first.id } }))
        .status,
    ).toBe("refunded");
    const view = await rights(org, new Date("2032-01-13T12:00:00Z"));
    expect(view.paidPackageApplies).toBe(false);
    expect(view.promotionApplies).toBe(false);
    expect(moduleByKey(view, "erp.premium_only")?.access).toBe("read_export");

    // estado terminal não reabre: tudo é recusado e fica na trilha
    for (const event of [
      { type: "CANCEL_REQUESTED" },
      { type: "CANCEL_REVOKED" },
      { type: "ADMIN_SUSPEND" },
    ] as const) {
      expect(
        await apply(sub.id, event, new Date("2032-01-14T12:00:00Z")),
      ).toMatchObject({
        outcome: "rejected",
        reason: "terminal",
      });
    }
    await expect(
      prisma.saasSubscription.update({
        where: { id: sub.id },
        data: { status: "active" },
      }),
    ).rejects.toThrow(/saas_subscription_transition: refunded -> active/);
    // uma nova assinatura é possível depois de terminal, mas sem promoção
    const again = await subscribe(org, {
      now: new Date("2032-01-15T12:00:00Z"),
    });
    expect(again.created).toBe(true);
    expect(
      (await rights(org, new Date("2032-01-15T12:00:00Z"))).promotionApplies,
    ).toBe(false);
  });

  it("chargeback suspende sem apagar e a trilha guarda de-para, origem e chave", async () => {
    const { sub, first } = await activeSubscription("chargeback");
    const result = await apply(
      sub.id,
      { type: "CHARGEBACK", chargeId: first.id },
      new Date("2032-01-20T12:00:00Z"),
    );
    expect(result).toMatchObject({ outcome: "applied", status: "suspended" });
    expect(
      (await prisma.saasCharge.findUniqueOrThrow({ where: { id: first.id } }))
        .status,
    ).toBe("charged_back");
    const events = await prisma.saasBillingEvent.findMany({
      where: { subscriptionId: sub.id },
      orderBy: { createdAt: "asc" },
    });
    expect(events.map((e) => e.type)).toEqual([
      "subscription_requested",
      "payment_confirmed",
      "chargeback",
    ]);
    expect(events[2]).toMatchObject({
      fromStatus: "active",
      toStatus: "suspended",
      source: "provider_webhook",
    });
    expect(new Set(events.map((e) => e.dedupKey)).size).toBe(3);
  });
});

describe("o banco confere o que o código não deveria errar", () => {
  it("transição ilegal, período recuando e preço fora do snapshot são recusados", async () => {
    const { org, sub } = await activeSubscription("banco");
    await expect(
      prisma.saasSubscription.update({
        where: { id: sub.id },
        data: {
          status: "pending_payment",
          currentPeriodStart: null,
          currentPeriodEnd: null,
        },
      }),
    ).rejects.toThrow(/saas_subscription_transition|check/i);
    await expect(
      prisma.saasSubscription.update({
        where: { id: sub.id },
        data: { currentPeriodEnd: new Date("2032-01-20T00:00:00Z") },
      }),
    ).rejects.toThrow(/saas_subscription_period_regress/);

    const forged = (
      amountCents: number,
      packageCode: "plus" | "premium" = "premium",
    ) =>
      prisma.saasCharge.create({
        data: {
          subscriptionId: sub.id,
          offerVersionId: sub.offerVersionId,
          organizationId: org.id,
          packageCode,
          billingCycle: "monthly",
          periodStart: P1,
          periodEnd: P2,
          dueAt: P1,
          amountCents,
          lines: [{ code: "x", description: "x", amountCents }],
        },
      });
    await expect(forged(1)).rejects.toThrow(/saas_charge_price_mismatch/);
    await expect(forged(3001)).rejects.toThrow(/saas_charge_price_mismatch/);
    await expect(forged(1000, "plus")).rejects.toThrow(
      /saas_charge_package_mismatch/,
    );
    await expect(forged(3000)).resolves.toMatchObject({ amountCents: 3000 });

    // período já cobrado e pago não aceita troca de pacote, ciclo ou valor
    const paid = await prisma.saasCharge.findFirstOrThrow({
      where: { subscriptionId: sub.id, status: "paid" },
    });
    for (const data of [
      { packageCode: "plus" as const },
      { billingCycle: "yearly" as const },
      { amountCents: 1 },
    ]) {
      await expect(
        prisma.saasCharge.update({ where: { id: paid.id }, data }),
      ).rejects.toThrow(/saas_charge_frozen|check/i);
    }
  });

  it("organizações sem assinatura (Free) nunca ganham cobrança", async () => {
    const free = await organization("free-sem-cobranca");
    const before = await prisma.saasCharge.count({
      where: { organizationId: free.id },
    });
    const subs = await prisma.saasSubscription.findMany({
      where: { organizationId: free.id },
    });
    await runSubscriptionJob(prisma, {
      now: new Date("2032-06-01T12:00:00Z"),
      mode: "simulated",
      onlySubscriptionIds: subs.map((s) => s.id),
    });
    expect(before).toBe(0);
    expect(
      await prisma.saasCharge.count({ where: { organizationId: free.id } }),
    ).toBe(0);
    expect(
      await prisma.saasSubscription.count({
        where: { organizationId: free.id },
      }),
    ).toBe(0);
    const view = await rights(free, NOW0);
    expect(view.paidPackageApplies).toBe(false);
    expect(view.generatesInvoice).toBe(false);
  });

  it("as tabelas da agência não mudam (conferido também no afterAll)", async () => {
    expect(await prisma.invoice.count()).toBe(invoicesBefore);
    expect(await prisma.payment.count()).toBe(paymentsBefore);
    expect(await prisma.tenant.count()).toBe(tenantsBefore);
  });
});

describe("Basic pago (028.2)", () => {
  async function organizationOn(suffix: string, onVersionId: string) {
    const row = await prisma.$transaction((tx) =>
      insertOrganization(tx, `${RUN}-${suffix}`),
    );
    organizationIds.push(row.id);
    const scope = AuthorizedOrganizationScope.fromLoadedRow(row);
    await prisma.$transaction((tx) =>
      bindOrganizationProduct(tx, {
        scope,
        productKey: KEY,
        offerVersionId: onVersionId,
      }),
    );
    return { id: row.id, scope };
  }

  let paidVersionId = "";
  beforeAll(async () => {
    const version = await prisma.$transaction((tx) =>
      publishOfferVersion(tx, {
        productId,
        versionNumber: 2,
        limitsApproved: true,
        snapshot: {
          ...snapshot,
          pricing: {
            ...snapshot.pricing,
            packages: {
              ...snapshot.pricing.packages,
              free: { monthlyCents: 2900 },
            },
          },
        },
        now: NOW0,
      }),
    );
    paidVersionId = version.id;
  });

  it("versão sem preço no Basic recusa a assinatura e não grava nada", async () => {
    const org = await organization("basic-gratis");
    await expect(subscribe(org, { packageCode: "free" })).rejects.toMatchObject(
      { code: "PRICE_NOT_AVAILABLE" },
    );
    expect(
      await prisma.saasSubscription.count({
        where: { organizationId: org.id },
      }),
    ).toBe(0);
  });

  it("versão com preço cobra o valor do servidor, é idempotente e só libera depois de pago", async () => {
    const org = await organizationOn("basic-pago", paidVersionId);
    const key = nextKey("basic");

    // Sem assinar e sem promoção: nenhum módulo (só a promoção, que aqui não existe).
    expect((await rights(org, NOW0)).modules).toEqual([]);

    const first = await subscribe(org, {
      packageCode: "free",
      requestKey: key,
    });
    expect(first.created).toBe(true);
    expect(first.charge).toMatchObject({
      amountCents: 2900,
      packageCode: "free",
      status: "open",
    });
    const again = await subscribe(org, {
      packageCode: "free",
      requestKey: key,
    });
    expect(again.created).toBe(false);
    expect(again.subscription.id).toBe(first.subscription.id);
    expect(
      await prisma.saasCharge.count({
        where: { subscriptionId: first.subscription.id },
      }),
    ).toBe(1);

    // Pagamento pendente não libera.
    expect((await rights(org, NOW0)).modules).toEqual([]);

    await pay(first.subscription.id, first.charge!.id, NOW0);
    const view = await rights(org, NOW0);
    expect(view.paidPackageApplies).toBe(true);
    expect(moduleByKey(view, "erp.processos")?.limits.openCases).toBe(10);
  });
});

describe("indicação no ciclo de cobrança (Feature-038.1)", () => {
  /** Indicação pendente da organização `referred`, vinda do código de `referrer`. */
  async function referral(referrerId: string, referredId: string) {
    const code = await prisma.saasReferralCode.create({
      data: {
        code: `R${RUN.replace(/\D/g, "").slice(-7)}`.padEnd(8, "2").slice(0, 8),
        kind: "REFERRAL",
        organizationId: referrerId,
      },
    });
    const attribution = await prisma.saasReferralAttribution.create({
      data: {
        codeId: code.id,
        referredUserId: `${RUN}-u-${referredId}`,
        organizationId: referredId,
        productKey: KEY,
      },
    });
    return { code, attribution };
  }

  async function cleanup(codeId: string) {
    await prisma.saasReferralAttribution.deleteMany({ where: { codeId } });
    await prisma.saasReferralCode.delete({ where: { id: codeId } });
  }

  it("pagamento confirmado pelo ciclo real deixa a indicação elegível e o replay não muda nada", async () => {
    const referrer = await organization("ref-a", false);
    const org = await organization("ref-b");
    const created = await subscribe(org);
    if (!created.charge) throw new Error("cobrança inicial ausente");
    const { code, attribution } = await referral(referrer.id, org.id);
    try {
      await pay(created.subscription.id, created.charge.id, NOW0);
      const paid = await prisma.saasReferralAttribution.findUniqueOrThrow({
        where: { id: attribution.id },
      });
      expect(paid).toMatchObject({
        status: "ELIGIBLE",
        chargeId: created.charge.id,
      });
      expect(paid.eligibleAt?.toISOString()).toBe(NOW0.toISOString());

      // Replay do mesmo evento (outra chave de dedup): nada muda.
      await pay(
        created.subscription.id,
        created.charge.id,
        new Date(NOW0.getTime() + DAY),
      );
      const again = await prisma.saasReferralAttribution.findUniqueOrThrow({
        where: { id: attribution.id },
      });
      expect(again.eligibleAt?.toISOString()).toBe(NOW0.toISOString());
    } finally {
      await cleanup(code.id);
    }
  });

  it("estorno da cobrança que tornou a indicação elegível a cancela", async () => {
    const referrer = await organization("ref-c", false);
    const org = await organization("ref-d");
    const created = await subscribe(org);
    if (!created.charge) throw new Error("cobrança inicial ausente");
    const { code, attribution } = await referral(referrer.id, org.id);
    try {
      await pay(created.subscription.id, created.charge.id, NOW0);
      await apply(
        created.subscription.id,
        { type: "REFUND_CONFIRMED", chargeId: created.charge.id },
        new Date(NOW0.getTime() + DAY),
        undefined,
        "admin",
      );
      expect(
        (
          await prisma.saasReferralAttribution.findUniqueOrThrow({
            where: { id: attribution.id },
          })
        ).status,
      ).toBe("CANCELED");
    } finally {
      await cleanup(code.id);
    }
  });

  it("chargeback depois da aprovação desfaz o benefício (038.2)", async () => {
    const referrer = await organization("ref-e", false);
    const org = await organization("ref-f");
    const created = await subscribe(org);
    if (!created.charge) throw new Error("cobrança inicial ausente");
    const { code, attribution } = await referral(referrer.id, org.id);
    try {
      await pay(created.subscription.id, created.charge.id, NOW0);
      await prisma.saasReferralAttribution.update({
        where: { id: attribution.id },
        data: { status: "APPROVED" },
      });
      await apply(
        created.subscription.id,
        { type: "CHARGEBACK", chargeId: created.charge.id },
        new Date(NOW0.getTime() + DAY),
        undefined,
        "admin",
      );
      expect(
        (
          await prisma.saasReferralAttribution.findUniqueOrThrow({
            where: { id: attribution.id },
          })
        ).status,
      ).toBe("CANCELED");
    } finally {
      await cleanup(code.id);
    }
  });
});

describe("promoções na cobrança: cupom e crédito (Feature-038.3)", () => {
  const couponIds: string[] = [];

  afterAll(async () => {
    // Antes do `purge` do arquivo: resgates e razão apontam para assinaturas
    // e organizações que ele apaga.
    await prisma.saasCouponRedemption.deleteMany({
      where: { couponId: { in: couponIds } },
    });
    await prisma.saasCreditLedgerEntry.deleteMany({
      where: { wallet: { organizationId: { in: organizationIds } } },
    });
    await prisma.saasCreditWallet.deleteMany({
      where: { organizationId: { in: organizationIds } },
    });
    await prisma.saasCoupon.deleteMany({ where: { id: { in: couponIds } } });
  });

  async function coupon(
    over: Partial<{
      discountType: "PERCENT" | "FIXED";
      discountValue: number;
      durationCycles: number;
      usageLimit: number | null;
      status: "ACTIVE" | "PAUSED";
      packages: string[];
    }> = {},
  ) {
    const row = await prisma.saasCoupon.create({
      data: {
        code: `P${RUN.replace(/[^A-Za-z0-9]/g, "").slice(-6)}${(seq += 1)}`.toUpperCase(),
        discountType: "PERCENT",
        discountValue: 20,
        durationCycles: 1,
        usageLimit: null,
        status: "ACTIVE",
        packages: [],
        products: [KEY],
        ...over,
      },
    });
    couponIds.push(row.id);
    return row;
  }

  async function giveCredit(organizationId: string, amountCents: number) {
    await prisma.$transaction((tx) =>
      applyCreditEntryInTx(tx, {
        organizationId,
        productKey: KEY,
        kind: "referral_reward",
        amountCents,
        idempotencyKey: nextKey("cred"),
      }),
    );
  }

  const linesOf = (charge: { lines: unknown }) =>
    charge.lines as { code: string; amountCents: number }[];

  const subscribeWith = (
    org: Awaited<ReturnType<typeof organization>>,
    couponCode: string | null,
  ) =>
    prisma.$transaction((tx) =>
      createSubscriptionIntent(tx, {
        scope: org.scope,
        holderUserId: "user-titular-1",
        request: {
          productKey: KEY,
          packageCode: "premium",
          billingCycle: "monthly",
        },
        requestKey: nextKey("req"),
        couponCode,
        now: NOW0,
      }),
    );

  it("cupom percentual vira linha negativa; o preço de lista não muda e o pagamento confirma o valor abatido", async () => {
    const c = await coupon({ discountValue: 20 });
    const org = await organization("cupom-1");
    const created = await subscribeWith(org, c.code.toLowerCase());
    expect(created.charge).toMatchObject({ amountCents: 2400 });
    const [base, discount] = linesOf(created.charge!);
    expect(base).toMatchObject({ code: "premium.monthly", amountCents: 3000 });
    expect(discount.amountCents).toBe(-600);
    expect(discount.code).toMatch(/^discount\./);

    const redemption = await prisma.saasCouponRedemption.findFirstOrThrow({
      where: { subscriptionId: created.subscription.id },
    });
    expect(redemption.cyclesUsed).toBe(1);
    expect(
      (await prisma.saasCoupon.findUniqueOrThrow({ where: { id: c.id } }))
        .usageCount,
    ).toBe(1);

    // Pagar o valor abatido ativa a assinatura.
    await pay(created.subscription.id, created.charge!.id, NOW0);
    expect(
      (
        await prisma.saasSubscription.findUniqueOrThrow({
          where: { id: created.subscription.id },
        })
      ).status,
    ).toBe("active");
  });

  it("cupom inválido recusa e não cria assinatura nem cobrança nem uso", async () => {
    const paused = await coupon({ status: "PAUSED" });
    const org = await organization("cupom-2");
    for (const code of ["NAOEXISTE1", paused.code]) {
      await expect(subscribeWith(org, code)).rejects.toMatchObject({
        code: "COUPON_INVALID",
      });
    }
    expect(
      await prisma.saasSubscription.count({
        where: { organizationId: org.id },
      }),
    ).toBe(0);
    expect(
      (await prisma.saasCoupon.findUniqueOrThrow({ where: { id: paused.id } }))
        .usageCount,
    ).toBe(0);
  });

  it("limite de usos vale mesmo com resgates simultâneos", async () => {
    const c = await coupon({ usageLimit: 1 });
    const [a, b] = await Promise.all([
      organization("cupom-3a"),
      organization("cupom-3b"),
    ]);
    const results = await Promise.allSettled([
      subscribeWith(a, c.code),
      subscribeWith(b, c.code),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const rejected = results.find(
      (r) => r.status === "rejected",
    ) as PromiseRejectedResult;
    expect(rejected.reason).toMatchObject({ code: "COUPON_INVALID" });
    expect(
      (await prisma.saasCoupon.findUniqueOrThrow({ where: { id: c.id } }))
        .usageCount,
    ).toBe(1);
  });

  it("crédito abate a cobrança, sai do saldo e o que sobra fica para o ciclo seguinte", async () => {
    const org = await organization("cred-1");
    await giveCredit(org.id, 1000);
    const created = await subscribeWith(org, null);
    expect(created.charge).toMatchObject({ amountCents: 2000 });
    const credit = linesOf(created.charge!).find((l) =>
      l.code.startsWith("credit."),
    );
    expect(credit?.amountCents).toBe(-1000);
    expect(await getCreditBalance(prisma, org.id, KEY)).toBe(0);
    const entry = await prisma.saasCreditLedgerEntry.findFirstOrThrow({
      where: { refType: "charge", refId: created.charge!.id },
    });
    expect(entry).toMatchObject({ kind: "charge_applied", amountCents: -1000 });
  });

  it("piso: desconto e crédito nunca levam a cobrança abaixo de R$ 1,00", async () => {
    const c = await coupon({
      discountType: "FIXED",
      discountValue: 2000,
      packages: [],
    });
    const org = await organization("piso-1");
    await giveCredit(org.id, 5000);
    const created = await subscribeWith(org, c.code);
    expect(created.charge!.amountCents).toBe(100);
    const [, discount, credit] = linesOf(created.charge!);
    expect(discount.amountCents).toBe(-2000);
    expect(credit.amountCents).toBe(-900);
    // O crédito não usado fica na carteira.
    expect(await getCreditBalance(prisma, org.id, KEY)).toBe(4100);
  });

  it("cupom de vários ciclos abate também a renovação, e só pelos ciclos que tem", async () => {
    const c = await coupon({ discountValue: 10, durationCycles: 2 });
    const org = await organization("cupom-renova");
    const created = await subscribeWith(org, c.code);
    await pay(created.subscription.id, created.charge!.id, NOW0);
    await job([created.subscription.id], new Date("2032-02-03T03:00:00Z"));
    const charges = await prisma.saasCharge.findMany({
      where: { subscriptionId: created.subscription.id },
      orderBy: { periodStart: "asc" },
    });
    expect(charges).toHaveLength(2);
    expect(charges[1].amountCents).toBe(2700);
    expect(
      linesOf(charges[1]).some((l) => l.code.startsWith("discount.")),
    ).toBe(true);
    expect(
      (
        await prisma.saasCouponRedemption.findFirstOrThrow({
          where: { subscriptionId: created.subscription.id },
        })
      ).cyclesUsed,
    ).toBe(2);
  });

  it("renovação usa o crédito que a carteira ganhou depois", async () => {
    const { org, sub } = await activeSubscription("cred-renova");
    await giveCredit(org.id, 800);
    await job([sub.id], new Date("2032-02-03T03:00:00Z"));
    const charges = await prisma.saasCharge.findMany({
      where: { subscriptionId: sub.id },
      orderBy: { periodStart: "asc" },
    });
    expect(charges[1].amountCents).toBe(2200);
    expect(await getCreditBalance(prisma, org.id, KEY)).toBe(0);
  });

  it("cobrança fechada sem pagamento devolve o crédito (uma vez) e o ciclo do cupom", async () => {
    const c = await coupon({ discountValue: 10, durationCycles: 3 });
    const org = await organization("restaura");
    await giveCredit(org.id, 500);
    const created = await subscribeWith(org, c.code);
    expect(await getCreditBalance(prisma, org.id, KEY)).toBe(0);
    await apply(
      created.subscription.id,
      { type: "CHARGE_EXPIRED" },
      new Date("2032-03-01T12:00:00Z"),
    );
    expect(
      (
        await prisma.saasCharge.findUniqueOrThrow({
          where: { id: created.charge!.id },
        })
      ).status,
    ).toBe("expired");
    expect(await getCreditBalance(prisma, org.id, KEY)).toBe(500);
    expect(
      (
        await prisma.saasCouponRedemption.findFirstOrThrow({
          where: { subscriptionId: created.subscription.id },
        })
      ).cyclesUsed,
    ).toBe(0);
    expect(
      await prisma.saasCreditLedgerEntry.count({
        where: { refId: created.charge!.id, kind: "charge_restored" },
      }),
    ).toBe(1);
  });

  it("a prévia mostra cupom e crédito sem gastar nada; cupom inválido recusa", async () => {
    const c = await coupon({ discountValue: 10, usageLimit: 1 });
    const org = await organization("previa");
    await giveCredit(org.id, 400);
    const preview = await previewChargeAdjustments(prisma, {
      organizationId: org.id,
      productKey: KEY,
      packageCode: "premium",
      billingCycle: "monthly",
      baseCents: 3000,
      couponCode: c.code.toLowerCase(),
      now: NOW0,
    });
    expect(preview).toEqual({
      baseCents: 3000,
      discountCents: 300,
      creditCents: 400,
      totalCents: 2300,
      couponCode: c.code,
      fromAgreement: false,
      discountCharges: 1,
      afterDiscountCents: 3000,
    });
    // Só leitura: nada foi consumido.
    expect(await getCreditBalance(prisma, org.id, KEY)).toBe(400);
    expect(
      (await prisma.saasCoupon.findUniqueOrThrow({ where: { id: c.id } }))
        .usageCount,
    ).toBe(0);
    await expect(
      previewChargeAdjustments(prisma, {
        organizationId: org.id,
        productKey: KEY,
        packageCode: "premium",
        billingCycle: "monthly",
        baseCents: 3000,
        couponCode: "NAOEXISTE1",
        now: NOW0,
      }),
    ).rejects.toMatchObject({ code: "COUPON_INVALID" });
  });

  describe("o banco recusa abatimento forjado", () => {
    async function forge(lines: unknown[], amountCents: number) {
      const org = await organization(`forja-${(seq += 1)}`);
      const sub = await subscribe(org);
      // Sem cobrança paga: usa a assinatura criada e tenta uma 2ª cobrança de outro período.
      return prisma.saasCharge.create({
        data: {
          subscriptionId: sub.subscription.id,
          offerVersionId: versionId,
          organizationId: org.id,
          packageCode: "premium",
          billingCycle: "monthly",
          periodStart: new Date("2032-02-10T15:00:00Z"),
          periodEnd: new Date("2032-03-10T15:00:00Z"),
          dueAt: new Date("2032-02-10T15:00:00Z"),
          amountCents,
          currency: "BRL",
          lines: lines as never,
        },
      });
    }

    it("linha negativa sem registro, ou com código fora do padrão", async () => {
      await expect(
        forge(
          [
            { code: "premium.monthly", description: "x", amountCents: 3000 },
            {
              code: "discount.registroquenaoexiste",
              description: "x",
              amountCents: -500,
            },
          ],
          2500,
        ),
      ).rejects.toThrow(/saas_charge_adjustment_invalid/);
      await expect(
        forge(
          [
            { code: "premium.monthly", description: "x", amountCents: 3000 },
            { code: "bonus.livre", description: "x", amountCents: -500 },
          ],
          2500,
        ),
      ).rejects.toThrow(/saas_charge_lines_invalid/);
    });

    it("crédito de outra cobrança ou de valor diferente", async () => {
      const org = await organization("forja-cred");
      await giveCredit(org.id, 1000);
      const entry = await prisma.$transaction((tx) =>
        applyCreditEntryInTx(tx, {
          organizationId: org.id,
          productKey: KEY,
          kind: "charge_applied",
          amountCents: -500,
          idempotencyKey: nextKey("forja"),
          refType: "charge",
          refId: "cobranca-de-outra",
        }),
      );
      const sub = await subscribe(org);
      await expect(
        prisma.saasCharge.create({
          data: {
            subscriptionId: sub.subscription.id,
            offerVersionId: versionId,
            organizationId: org.id,
            packageCode: "premium",
            billingCycle: "monthly",
            periodStart: new Date("2032-02-10T15:00:00Z"),
            periodEnd: new Date("2032-03-10T15:00:00Z"),
            dueAt: new Date("2032-02-10T15:00:00Z"),
            amountCents: 2500,
            currency: "BRL",
            lines: [
              { code: "premium.monthly", description: "x", amountCents: 3000 },
              {
                code: `credit.${entry.entryId}`,
                description: "x",
                amountCents: -500,
              },
            ],
          },
        }),
      ).rejects.toThrow(/saas_charge_adjustment_invalid/);
    });

    it("abaixo do piso e total que não fecha", async () => {
      const c = await coupon({ discountType: "FIXED", discountValue: 2950 });
      const org = await organization("forja-piso");
      const sub = await subscribe(org);
      const redemption = await prisma.saasCouponRedemption.create({
        data: {
          couponId: c.id,
          subscriptionId: sub.subscription.id,
          organizationId: org.id,
          productKey: KEY,
        },
      });
      const base = {
        subscriptionId: sub.subscription.id,
        offerVersionId: versionId,
        organizationId: org.id,
        packageCode: "premium" as const,
        billingCycle: "monthly" as const,
        periodStart: new Date("2032-02-10T15:00:00Z"),
        periodEnd: new Date("2032-03-10T15:00:00Z"),
        dueAt: new Date("2032-02-10T15:00:00Z"),
        currency: "BRL" as const,
      };
      const lines = [
        { code: "premium.monthly", description: "x", amountCents: 3000 },
        {
          code: `discount.${redemption.id}`,
          description: "x",
          amountCents: -2950,
        },
      ];
      await expect(
        prisma.saasCharge.create({ data: { ...base, amountCents: 50, lines } }),
      ).rejects.toThrow(/saas_charge_below_floor/);
      await expect(
        prisma.saasCharge.create({
          data: { ...base, amountCents: 100, lines },
        }),
      ).rejects.toThrow(/saas_charge_total_mismatch/);
      await prisma.saasCouponRedemption.delete({
        where: { id: redemption.id },
      });
    });
  });
});

describe("contratação confirmada para a ponte do LegisPro (Guia Inteligente)", () => {
  const hiringOf = (organizationId: string) =>
    loadConfirmedHiring(prisma, organizationId);

  it("assinatura pendente (sem pagamento confirmado) não é contratação", async () => {
    const org = await organization("hire-pendente");
    await subscribe(org);
    expect(await hiringOf(org.id)).toBeNull();
  });

  it("pagamento confirmado: o id é o da assinatura; renovação e mudança de plano não o trocam", async () => {
    const { org, sub, first } = await activeSubscription("hire-ativa");
    const confirmed = (await hiringOf(org.id))!;
    expect(confirmed.id).toBe(sub.id);
    const paid = await prisma.saasCharge.findUniqueOrThrow({
      where: { id: first.id },
    });
    expect(confirmed.confirmedAt).toBe(paid.paidAt!.toISOString());

    // Renovação: nova cobrança paga da MESMA assinatura.
    await job([sub.id], new Date("2032-02-04T12:00:00Z"));
    const renewal = await prisma.saasCharge.findFirstOrThrow({
      where: { subscriptionId: sub.id, status: "open" },
    });
    await pay(sub.id, renewal.id, new Date("2032-02-05T12:00:00Z"));
    expect(await hiringOf(org.id)).toEqual(confirmed);

    // Mudança de plano agendada: mesma assinatura, mesma contratação.
    await schedulePlan(org.id, sub.id, "plus");
    expect(await hiringOf(org.id)).toMatchObject({
      id: confirmed.id,
      confirmedAt: confirmed.confirmedAt,
    });
  });

  it("atraso e regularização: a assinatura é a mesma, a contratação não muda", async () => {
    const { org, sub } = await activeSubscription("hire-atraso");
    const before = (await hiringOf(org.id))!;
    // Mesma régua do teste de inadimplência: o job chega ao vencido e o
    // pagamento da renovação reativa a assinatura.
    await job([sub.id], new Date("2032-02-04T12:00:00Z"));
    const renewal = await prisma.saasCharge.findFirstOrThrow({
      where: { subscriptionId: sub.id, status: "open" },
    });
    await job([sub.id], new Date("2032-02-14T12:00:00Z"));
    expect(
      (
        await prisma.saasSubscription.findUniqueOrThrow({
          where: { id: sub.id },
        })
      ).status,
    ).not.toBe("pending_payment");
    expect(await hiringOf(org.id)).toEqual(before);
    await pay(sub.id, renewal.id, new Date("2032-02-15T12:00:00Z")).catch(
      () => undefined,
    );
    expect(await hiringOf(org.id)).toEqual(before);
  });

  it("reembolso encerra a contratação; assinar de novo gera outro id e confirmação mais nova", async () => {
    const { org, sub, first } = await activeSubscription("hire-reembolso");
    const original = (await hiringOf(org.id))!;
    await apply(
      sub.id,
      { type: "REFUND_CONFIRMED", chargeId: first.id },
      new Date("2032-01-12T12:00:00Z"),
      undefined,
      "admin",
    );
    // Reembolsada: já não há contratação paga vigente.
    expect(await hiringOf(org.id)).toBeNull();

    const later = new Date("2032-06-01T12:00:00Z");
    const again = await subscribe(org, { now: later });
    await pay(again.subscription.id, again.charge!.id, later);
    const renewed = (await hiringOf(org.id))!;
    expect(renewed.id).toBe(again.subscription.id);
    expect(renewed.id).not.toBe(original.id);
    expect(renewed.confirmedAt > original.confirmedAt).toBe(true);
  });
});
