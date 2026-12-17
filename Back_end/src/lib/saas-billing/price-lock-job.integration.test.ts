/**
 * Feature-075 — passada do preço travado do LegisPro em Postgres descartável.
 *
 * Rode com o banco `_test`/`_ci` já exportado, serial:
 *   node scripts/run-with-test-env.mjs npx vitest run Back_end/src/lib/saas-billing/price-lock-job.integration.test.ts --maxWorkers=1
 *
 * Linha do tempo: versão nova liberada como alvo de migração em 15/01/2031;
 * preço travado até 15/01/2032, aviso a partir de 16/12/2031, carência até
 * 15/04/2032.
 */

import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { prisma } from "@backend/lib/prisma";
import { requireTestDatabaseUrl } from "../../../../test/guard-database";
import { releaseSignupVersion } from "../saas-catalog/release";
import {
  bindOrganizationProduct,
  insertModule,
  insertOrganization,
  insertProduct,
  publishOfferVersion,
} from "../saas-catalog/repository";
import { AuthorizedOrganizationScope } from "../saas-catalog/scope";
import type { CatalogModule, SaasBillingCycle } from "../saas-catalog/types";
import {
  provisionIdempotencyKey,
  SIGNUP_PRODUCT_KEY,
} from "../saas-signup/key";
import {
  createTestMasterAdmin,
  enableLedgerCleanup,
} from "./ledger-test-support";
import {
  priceLockCutKey,
  priceLockNoticeKey,
  runPriceLockJob,
} from "./price-lock-job";
import { resetSaasBillingProviderForTests } from "./provider/registry";
import { SUBSCRIPTION_TERMS_VERSION } from "./quote";
import { getQuote, simulatePayment, subscribe } from "./self-service";

const mail = vi.hoisted(() => ({ send: vi.fn().mockResolvedValue(true) }));
vi.mock("../saas-client-notifications/client-email", () => ({
  sendClientEmail: mail.send,
}));
const bridge = vi.hoisted(() => ({ settle: vi.fn() }));
vi.mock("../saas-legispro-bridge/after-settlement", () => ({
  notifyLegisproAfterSettlement: bridge.settle,
}));

const KEY = "erp_juridico" as const;
// Prefixo `f15` de propósito: a suíte de transição (e esta) apagam no início
// uma sobra de execução interrompida só quando o nome começa assim.
const RUN = `f15pl${Date.now()}`;
const START = new Date("2031-01-15T03:00:00.000Z");
const MODE = "simulated" as const;

const mod = (limits: Record<string, number>): CatalogModule => ({
  key: "erp.processos",
  features: ["f"],
  write: true,
  limits,
});

const snapshotOf = (plusCents: number) => ({
  packages: {
    free: [mod({ openCases: 10 })],
    plus: [mod({ openCases: 100 })],
    premium: [mod({ openCases: 100 })],
  },
  promotion: { durationDays: 90, modules: [mod({ openCases: 500 })] },
  pricing: {
    stage: "internal_test",
    currency: "BRL",
    packages: {
      plus: { monthlyCents: plusCents, yearlyCents: plusCents * 10 },
      premium: { monthlyCents: 3000 },
    },
    addons: {},
  },
});

let productId = "";
let oldVersion = "";
let newVersion = "";
let masterId = "";
const organizationIds: string[] = [];
const userIds: string[] = [];
let seq = 0;

async function purge(id: string) {
  await prisma.$transaction(async (tx) => {
    await enableLedgerCleanup(tx);
    const subIds = (
      await tx.saasSubscription.findMany({
        where: { productId: id },
        select: { id: true },
      })
    ).map((row) => row.id);
    const bySub = { where: { subscriptionId: { in: subIds } } };
    await tx.saasVersionTransition.deleteMany({ where: { productId: id } });
    await tx.saasReconciliationItem.deleteMany(bySub);
    await tx.saasSubscriptionAddon.deleteMany(bySub);
    await tx.saasSubscriptionChange.deleteMany(bySub);
    await tx.saasPaymentAttempt.deleteMany(bySub);
    await tx.saasBillingEvent.deleteMany(bySub);
    await tx.saasCharge.deleteMany(bySub);
    await tx.saasSubscription.deleteMany({ where: { productId: id } });
    await tx.saasGrantEvent.deleteMany({ where: { productId: id } });
    await tx.saasPackageAssignment.deleteMany({ where: { productId: id } });
    await tx.saasPromotionGrant.deleteMany({ where: { productId: id } });
    await tx.saasProvision.deleteMany({ where: { productId: id } });
    await tx.saasOrganizationProduct.deleteMany({ where: { productId: id } });
    if (organizationIds.length > 0) {
      await tx.saasOrganization.deleteMany({
        where: { id: { in: organizationIds } },
      });
    }
    await tx.saasOfferRelease.deleteMany({ where: { productId: id } });
    await tx.saasOfferVersion.deleteMany({ where: { productId: id } });
    await tx.saasModule.deleteMany({ where: { productId: id } });
    await tx.saasProduct.delete({ where: { id } });
  });
}

beforeAll(async () => {
  requireTestDatabaseUrl();
  const existing = await prisma.saasProduct.findUnique({ where: { key: KEY } });
  if (existing && !existing.name.startsWith("f15")) {
    throw new Error(
      "erp_juridico já existe fora deste teste. A suíte não apaga essa linha.",
    );
  }
  if (existing) await purge(existing.id);
  const created = await prisma.$transaction(async (tx) => {
    const product = await insertProduct(tx, { key: KEY, name: `${RUN}-erp` });
    await insertModule(tx, {
      productId: product.id,
      key: "erp.processos",
      name: "erp.processos",
    });
    const v1 = await publishOfferVersion(tx, {
      productId: product.id,
      versionNumber: 1,
      limitsApproved: true,
      snapshot: snapshotOf(1000),
      now: START,
    });
    const v2 = await publishOfferVersion(tx, {
      productId: product.id,
      versionNumber: 2,
      limitsApproved: true,
      snapshot: snapshotOf(1500),
      now: START,
    });
    return { productId: product.id, v1: v1.id, v2: v2.id };
  });
  productId = created.productId;
  oldVersion = created.v1;
  newVersion = created.v2;
  masterId = await createTestMasterAdmin(prisma, `${RUN}-m`);
  userIds.push(masterId);
  // Marco zero: a versão nova vira alvo de migração (início do ano travado).
  await prisma.$transaction((tx) =>
    releaseSignupVersion(tx, {
      productKey: KEY,
      offerVersionId: newVersion,
      actorUserId: masterId,
      reason: "Marco zero de teste da Feature-075",
      channel: "migration_target",
      effectiveFrom: START,
    }),
  );
});

afterAll(async () => {
  if (productId) await purge(productId);
  await prisma.user.deleteMany({ where: { id: { in: userIds } } });
  resetSaasBillingProviderForTests();
  await prisma.$disconnect();
});

/** Assinante ativo da versão antiga, pago em `at`. */
async function subscriber(
  label: string,
  at: Date,
  billingCycle: SaasBillingCycle = "monthly",
) {
  seq += 1;
  const user = await prisma.user.create({
    data: {
      email: `f75-${label}-${Date.now()}-${seq}@example.test`,
      password: "!sem-login",
      name: "Titular",
      emailVerifiedAt: at,
      twoFactorEnabled: true,
    },
  });
  userIds.push(user.id);
  const org = await prisma.$transaction((tx) =>
    insertOrganization(tx, `${RUN}-${label}`),
  );
  organizationIds.push(org.id);
  const scope = AuthorizedOrganizationScope.fromLoadedRow(org);
  await prisma.$transaction(async (tx) => {
    await bindOrganizationProduct(tx, {
      scope,
      productKey: KEY,
      offerVersionId: oldVersion,
    });
    await tx.saasProvision.create({
      data: {
        idempotencyKey: provisionIdempotencyKey(user.id, SIGNUP_PRODUCT_KEY),
        organizationId: org.id,
        productId,
        offerVersionId: oldVersion,
      },
    });
  });
  const ctx = { now: at, mode: MODE };
  const quoted = await getQuote(
    user.id,
    { productKey: KEY, packageCode: "plus", billingCycle },
    ctx,
  );
  const created = await subscribe(
    user.id,
    {
      body: {
        productKey: KEY,
        packageCode: "plus",
        billingCycle,
        quote: { hash: quoted.quoteHash, issuedAt: quoted.quote.issuedAt },
        consent: { accepted: true, termsVersion: SUBSCRIPTION_TERMS_VERSION },
      },
      idempotencyKey: `${RUN}-${label}-sub`.padEnd(20, "x"),
    },
    ctx,
  );
  await simulatePayment(
    user.id,
    { subscriptionId: created.subscription.id, result: "approved" },
    ctx,
  );
  return { organizationId: org.id, subscriptionId: created.subscription.id };
}

const run = (subscriptionId: string, now: Date) =>
  runPriceLockJob(prisma, {
    now,
    mode: MODE,
    onlySubscriptionIds: [subscriptionId],
  });

const notificationsOf = (organizationId: string) =>
  prisma.saasClientNotification.findMany({
    where: { organizationId },
    orderBy: { createdAt: "asc" },
  });

describe("preço travado do LegisPro (Feature-075)", () => {
  it("cobrança desligada: não lê nada", async () => {
    const result = await runPriceLockJob(prisma, {
      now: new Date("2032-01-20T12:00:00.000Z"),
      mode: "off",
    });
    expect(result).toMatchObject({ ran: false, skipped: "billing_off" });
  });

  it("aviso 30 dias antes, uma vez só; renovação ainda no ano travado não gera proposta", async () => {
    const s = await subscriber("aviso", new Date("2031-12-01T15:00:00.000Z"));

    const early = await run(s.subscriptionId, new Date("2031-12-10T12:00Z"));
    expect(early).toMatchObject({ ran: true, checked: 0, notices: 0 });

    const first = await run(s.subscriptionId, new Date("2031-12-20T12:00Z"));
    expect(first).toMatchObject({ notices: 1, proposals: 0, cuts: 0 });
    const notes = await notificationsOf(s.organizationId);
    expect(notes).toHaveLength(1);
    expect(notes[0]).toMatchObject({
      dedupKey: priceLockNoticeKey(s.subscriptionId, newVersion),
      category: "FINANCIAL",
      href: "/painel/configuracoes/plano-e-cobranca",
    });
    expect(notes[0].title).toContain("15/01/2032");
    expect(mail.send).toHaveBeenCalledTimes(1);

    const again = await run(s.subscriptionId, new Date("2031-12-21T12:00Z"));
    expect(again).toMatchObject({ notices: 0, proposals: 0 });
    expect(await notificationsOf(s.organizationId)).toHaveLength(1);
    expect(
      await prisma.saasVersionTransition.count({
        where: { organizationId: s.organizationId },
      }),
    ).toBe(0);
  });

  it("renovação depois do ano travado: proposta com aceite do titular, em nome do Master que liberou", async () => {
    const s = await subscriber("prop", new Date("2032-01-05T15:00:00.000Z"));

    const first = await run(s.subscriptionId, new Date("2032-01-06T12:00Z"));
    expect(first).toMatchObject({ notices: 1, proposals: 1, cuts: 0 });
    const transition = await prisma.saasVersionTransition.findFirstOrThrow({
      where: { organizationId: s.organizationId },
    });
    expect(transition).toMatchObject({
      status: "proposed",
      requiresConsent: true,
      fromVersionId: oldVersion,
      toVersionId: newVersion,
      actorUserId: masterId,
    });
    expect(await notificationsOf(s.organizationId)).toHaveLength(2);

    // Mesma proposta viva: nada novo.
    const again = await run(s.subscriptionId, new Date("2032-01-07T12:00Z"));
    expect(again).toMatchObject({ notices: 0, proposals: 0 });
    expect(
      await prisma.saasVersionTransition.count({
        where: { organizationId: s.organizationId },
      }),
    ).toBe(1);
    const sub = await prisma.saasSubscription.findUniqueOrThrow({
      where: { id: s.subscriptionId },
    });
    expect(sub).toMatchObject({ status: "active", offerVersionId: oldVersion });
  });

  it("mensal sem aceite no fim da carência: não renova, uma vez só", async () => {
    const s = await subscriber("corte", new Date("2032-03-20T15:00:00.000Z"));
    bridge.settle.mockClear();

    const cut = await run(s.subscriptionId, new Date("2032-04-14T15:00Z"));
    expect(cut).toMatchObject({ cuts: 1, proposals: 0, failures: [] });
    const sub = await prisma.saasSubscription.findUniqueOrThrow({
      where: { id: s.subscriptionId },
    });
    expect(sub.status).toBe("cancel_at_period_end");
    expect(
      await prisma.saasBillingEvent.count({
        where: { dedupKey: priceLockCutKey(s.subscriptionId, newVersion) },
      }),
    ).toBe(1);
    const keys = (await notificationsOf(s.organizationId)).map(
      (n) => n.dedupKey,
    );
    expect(keys).toContain(priceLockCutKey(s.subscriptionId, newVersion));
    expect(bridge.settle).toHaveBeenCalledWith(s.subscriptionId);

    // Já cancelada: a passada nem a lista de novo.
    const again = await run(s.subscriptionId, new Date("2032-04-15T15:00Z"));
    expect(again).toMatchObject({ checked: 0, cuts: 0 });
  });

  it("anual sem aceite: termina no fim do ano pago", async () => {
    const s = await subscriber(
      "anual",
      new Date("2031-06-01T15:00:00.000Z"),
      "yearly",
    );
    const cut = await run(s.subscriptionId, new Date("2032-05-28T15:00Z"));
    expect(cut).toMatchObject({ cuts: 1, failures: [] });
    const sub = await prisma.saasSubscription.findUniqueOrThrow({
      where: { id: s.subscriptionId },
    });
    expect(sub.status).toBe("cancel_at_period_end");
  });
});
