/**
 * Planejamento e agendamento de transições de versão (Feature-015.6.2) em
 * Postgres descartável.
 *
 * Rode com o banco `_test`/`_ci` já exportado, serial:
 *   node scripts/run-with-test-env.mjs npx vitest run Back_end/src/lib/saas-billing/version-transition.integration.test.ts --maxWorkers=1
 *
 * Nada aqui troca versão: o objetivo é provar que PLANEJAR e AGENDAR não mexem
 * em vínculo, assinatura, cobrança nem direito.
 */

import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { prisma } from "@backend/lib/prisma";
import { requireTestDatabaseUrl } from "../../../../test/guard-database";
import { releaseSignupVersion } from "../saas-catalog/release";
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
  provisionIdempotencyKey,
  SIGNUP_PRODUCT_KEY,
} from "../saas-signup/key";
import { getChangeQuote, requestChange } from "./change-service";
import {
  createTestMasterAdmin,
  enableLedgerCleanup,
} from "./ledger-test-support";
import { resetSaasBillingProviderForTests } from "./provider/registry";
import { SUBSCRIPTION_TERMS_VERSION } from "./quote";
import { applySubscriptionEvent, runSubscriptionJob } from "./repository";
import {
  describeBillingError,
  getQuote,
  getStatus,
  simulatePayment,
  subscribe,
} from "./self-service";
import { adminReleases, adminTransitions } from "./version-admin";
import {
  applyDueTransitions,
  applyFreeTransition,
  safeCause,
  settleDueTransition,
} from "./version-apply";
import {
  forceViolation,
  installForceViolation,
  releaseViolation,
  uninstallForceViolation,
} from "./force-violation-support";
import { SaasBillingError } from "./types";
import { acceptTransitionConsent } from "./version-consent";
import {
  cancelTransition,
  expireDueProposals,
  scheduleTransition,
  simulateTransitions,
} from "./version-transition";
import { TRIAL_CLAIMS_UNTRACKED_FOR_TESTS } from "@backend/lib/saas-signup/trial-claim-store";

const KEY = "erp_juridico" as const;
const RUN = `f15t${Date.now()}`;
const DAY = 24 * 60 * 60 * 1000;
const NOW0 = new Date("2032-01-10T15:00:00.000Z");
const NOW_RENEW = new Date("2032-02-05T12:00:00.000Z");
const PERIOD_END = new Date("2032-02-10T03:00:00.000Z");
// D32: o direito do período novo só vale a partir do `periodStart`.
const AFTER_START = new Date("2032-02-10T04:00:00.000Z");
const NOW_RENEW_2 = new Date("2032-03-05T12:00:00.000Z");
const ctx = { now: NOW0, mode: "simulated" as const };

const mod = (key: string, limits: Record<string, number>): CatalogModule => ({
  key,
  features: ["f"],
  write: true,
  limits,
});

type Spec = {
  plus?: number | null;
  premium?: number | null;
  priced?: boolean;
  extraCases?: "both" | "premium" | "none";
  processos?: number;
  addonCents?: number;
  premiumOnly?: boolean;
};

function snapshotOf(spec: Spec = {}) {
  const packages: Record<string, unknown> = {};
  if (spec.plus !== null) packages.plus = { monthlyCents: spec.plus ?? 1000 };
  if (spec.premium !== null) {
    packages.premium = { monthlyCents: spec.premium ?? 3000 };
  }
  const addons: Record<string, unknown> = {};
  if (spec.extraCases !== "none") {
    addons.extra_cases = {
      stack: "add",
      moduleKey: "erp.processos",
      metric: "openCases",
      amount: 50,
      monthlyCents: spec.addonCents ?? 500,
      packages:
        spec.extraCases === "premium" ? ["premium"] : ["plus", "premium"],
    };
  }
  const processos = mod("erp.processos", { openCases: spec.processos ?? 100 });
  return {
    packages: {
      free: [mod("erp.processos", { openCases: 10 })],
      plus: [processos],
      premium: [
        processos,
        ...(spec.premiumOnly === false
          ? []
          : [mod("erp.premium_only", { items: 5 })]),
      ],
    },
    promotion: {
      durationDays: 90,
      modules: [mod("erp.processos", { openCases: 500 })],
    },
    ...(spec.priced === false
      ? {}
      : {
          pricing: {
            stage: "internal_test",
            currency: "BRL",
            packages,
            addons,
          },
        }),
  };
}

const SPECS: Record<string, Spec> = {
  t1: {},
  t2: { processos: 80 }, // mesmo preço, limite menor
  t3: { plus: 1200 }, // preço maior
  t4: { extraCases: "none" }, // complemento removido
  t5: { premium: null }, // Premium sem preço
  t6: { priced: false }, // sem preço algum
  t7: { extraCases: "premium" }, // complemento só Premium
  t8: { plus: 1200, extraCases: "premium" }, // preço maior e sem o complemento no Plus
  t9: { addonCents: 700 }, // complemento mais caro
  t10: { premiumOnly: false }, // Premium sem o módulo premium_only
};

const versions: Record<string, string> = {};
let productId = "";
let masterId = "";
let tenantsBefore = 0;
let invoicesBefore = 0;
let paymentsBefore = 0;
const organizationIds: string[] = [];
const userIds: string[] = [];
let seq = 0;
const nextKey = (label: string) =>
  `${RUN}-${label}-${(seq += 1)}`
    .padEnd(20, "x")
    .replace(/[^A-Za-z0-9_-]/g, "-");

async function purge(id: string) {
  await prisma.$transaction(async (tx) => {
    await enableLedgerCleanup(tx);
    const subs = await tx.saasSubscription.findMany({
      where: { productId: id },
      select: { id: true },
    });
    const subIds = subs.map((row) => row.id);
    await tx.saasVersionTransition.deleteMany({ where: { productId: id } });
    await tx.saasReconciliationItem.deleteMany({
      where: { subscriptionId: { in: subIds } },
    });
    await tx.saasSubscriptionAddon.deleteMany({
      where: { subscriptionId: { in: subIds } },
    });
    await tx.saasSubscriptionChange.deleteMany({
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
    for (const key of ["erp.processos", "erp.premium_only"]) {
      await insertModule(tx, { productId: product.id, key, name: key });
    }
    const out: Record<string, string> = {};
    let number = 0;
    for (const [name, spec] of Object.entries(SPECS)) {
      number += 1;
      const version = await publishOfferVersion(tx, {
        productId: product.id,
        versionNumber: number,
        limitsApproved: true,
        snapshot: snapshotOf(spec),
        now: NOW0,
      });
      out[name] = version.id;
    }
    return { productId: product.id, versions: out };
  });
  productId = created.productId;
  Object.assign(versions, created.versions);
  masterId = await createTestMasterAdmin(prisma, `${RUN}-m`);
  userIds.push(masterId);
  await installForceViolation(prisma);
});

afterAll(async () => {
  await uninstallForceViolation(prisma);
  if (productId) await purge(productId);
  await prisma.user.deleteMany({ where: { id: { in: userIds } } });
  expect(await prisma.tenant.count()).toBe(tenantsBefore);
  expect(await prisma.invoice.count()).toBe(invoicesBefore);
  expect(await prisma.payment.count()).toBe(paymentsBefore);
  resetSaasBillingProviderForTests();
  await prisma.$disconnect();
});

afterEach(() => vi.unstubAllEnvs());

// ---------------------------------------------------------------- fixtures

/** Libera o alvo de migração (o último liberado é o destino das transições). */
async function target(name: keyof typeof SPECS) {
  return prisma.$transaction((tx) =>
    releaseSignupVersion(tx, {
      productKey: KEY,
      offerVersionId: versions[name],
      actorUserId: masterId,
      reason: "Alvo de migração de teste da 015.6.2",
      channel: "migration_target",
    }),
  );
}

async function user(label: string, options: { twoFactor?: boolean } = {}) {
  const row = await prisma.user.create({
    data: {
      email: `f15t-${label}-${Date.now()}-${seq}@example.test`,
      password: "!sem-login",
      name: "Titular",
      emailVerifiedAt: NOW0,
      twoFactorEnabled: options.twoFactor ?? true,
    },
  });
  userIds.push(row.id);
  return row.id;
}

async function holder(
  label: string,
  options: { promotion?: boolean; twoFactor?: boolean } = {},
) {
  const userId = await user(label, options);
  const org = await prisma.$transaction((tx) =>
    insertOrganization(tx, `${RUN}-${label}`),
  );
  organizationIds.push(org.id);
  const scope = AuthorizedOrganizationScope.fromLoadedRow(org);
  await prisma.$transaction(async (tx) => {
    await bindOrganizationProduct(tx, {
      scope,
      productKey: KEY,
      offerVersionId: versions.t1,
    });
    if (options.promotion) {
      await grantInitialPromotion(tx, {
        trialClaims: TRIAL_CLAIMS_UNTRACKED_FOR_TESTS,
        scope,
        productKey: KEY,
        startsAt: NOW0,
        endsAt: new Date(NOW0.getTime() + 90 * DAY),
      });
    }
    await tx.saasProvision.create({
      data: {
        idempotencyKey: provisionIdempotencyKey(userId, SIGNUP_PRODUCT_KEY),
        organizationId: org.id,
        productId,
        offerVersionId: versions.t1,
      },
    });
  });
  return { userId, organizationId: org.id, scope };
}

async function activeHolder(
  label: string,
  packageCode: "plus" | "premium" = "plus",
) {
  const h = await holder(label, { promotion: true });
  const quoted = await getQuote(
    h.userId,
    { productKey: KEY, packageCode, billingCycle: "monthly" },
    ctx,
  );
  const created = await subscribe(
    h.userId,
    {
      body: {
        productKey: KEY,
        packageCode,
        billingCycle: "monthly",
        quote: { hash: quoted.quoteHash, issuedAt: quoted.quote.issuedAt },
        consent: { accepted: true, termsVersion: SUBSCRIPTION_TERMS_VERSION },
      },
      idempotencyKey: nextKey("sub"),
    },
    ctx,
  );
  await simulatePayment(
    h.userId,
    { subscriptionId: created.subscription.id, result: "approved" },
    ctx,
  );
  return { ...h, subscriptionId: created.subscription.id };
}

const schedule = (
  organizationId: string,
  options: { now?: Date; key?: string; actor?: string } = {},
) =>
  scheduleTransition(prisma, {
    productKey: KEY,
    organizationId,
    actorUserId: options.actor ?? masterId,
    reason: "Transição de teste da 015.6.2",
    requestKey: options.key ?? nextKey("sch"),
    now: options.now ?? NOW0,
  });

const simulate = (organizationIds: string[], now = NOW0) =>
  simulateTransitions(prisma, { productKey: KEY, organizationIds, now });

const rightsOf = (organizationId: string, now: Date) =>
  loadEffectiveRights(
    prisma,
    AuthorizedOrganizationScope.fromLoadedRow({ id: organizationId }),
    KEY,
    { now },
  );

const bindingOf = async (organizationId: string) =>
  (
    await prisma.saasOrganizationProduct.findFirstOrThrow({
      where: { organizationId, productId },
    })
  ).offerVersionId;

async function counts() {
  const [t, s, c, e, ch, a, r, rec, g] = await Promise.all([
    prisma.saasVersionTransition.count(),
    prisma.saasSubscription.count(),
    prisma.saasCharge.count(),
    prisma.saasBillingEvent.count(),
    prisma.saasSubscriptionChange.count(),
    prisma.saasSubscriptionAddon.count(),
    prisma.saasOfferRelease.count(),
    prisma.saasReconciliationItem.count(),
    prisma.saasGrantEvent.count(),
  ]);
  return { t, s, c, e, ch, a, r, rec, g };
}

const blockersOf = (entry: Awaited<ReturnType<typeof simulate>>[number]) =>
  entry.plan?.blockers.map((b) => b.code) ?? [];

// ------------------------------------------------------------------- testes

describe("sem alvo liberado nada se agenda", () => {
  it("o destino precisa estar liberado como alvo de migração; publicar não basta", async () => {
    const h = await holder("sem-alvo");
    const [entry] = await simulate([h.organizationId]);
    expect(blockersOf(entry)).toEqual(["destination_not_released"]);
    await expect(schedule(h.organizationId)).rejects.toMatchObject({
      code: "TRANSITION_BLOCKED",
      details: { blockers: [{ code: "destination_not_released" }] },
    });
    expect(await prisma.saasVersionTransition.count()).toBe(0);
  });
});

describe("organização sem assinatura (Free) e a promoção (D30)", () => {
  it("promoção ativa impede; depois da janela agenda, imediata, sem trocar nada", async () => {
    await target("t2");
    const h = await holder("free", { promotion: true });
    const during = new Date(NOW0.getTime() + DAY);
    const [blocked] = await simulate([h.organizationId], during);
    expect(blockersOf(blocked)).toEqual(["promotion_active"]);
    await expect(
      schedule(h.organizationId, { now: during }),
    ).rejects.toMatchObject({
      code: "TRANSITION_BLOCKED",
    });

    const later = new Date(NOW0.getTime() + 100 * DAY);
    const rightsBefore = await rightsOf(h.organizationId, later);
    const result = await schedule(h.organizationId, { now: later });
    expect(result).toMatchObject({
      created: true,
      status: "scheduled",
      requiresConsent: false,
      effectiveKind: "immediate",
      effectiveAt: null,
    });
    const row = await prisma.saasVersionTransition.findUniqueOrThrow({
      where: { id: result.transitionId },
    });
    expect(row).toMatchObject({
      organizationId: h.organizationId,
      subscriptionId: null,
      fromVersionId: versions.t1,
      toVersionId: versions.t2,
      actorUserId: masterId,
      requestedAt: later,
    });
    // nada foi aplicado: o vínculo e os direitos são os mesmos
    expect(await bindingOf(h.organizationId)).toBe(versions.t1);
    expect(await rightsOf(h.organizationId, later)).toEqual(rightsBefore);
  });
});

describe("assinatura paga: sem aumento, agendada na virada do período", () => {
  it("agenda para o fim do período pago e não toca vínculo, assinatura, cobrança nem direitos", async () => {
    await target("t2");
    const h = await activeHolder("paga");
    const sub = await prisma.saasSubscription.findUniqueOrThrow({
      where: { id: h.subscriptionId },
    });
    const chargesBefore = await prisma.saasCharge.findMany({
      where: { subscriptionId: h.subscriptionId },
    });
    const rightsBefore = await rightsOf(h.organizationId, NOW0);

    const result = await schedule(h.organizationId);
    expect(result).toMatchObject({
      created: true,
      status: "scheduled",
      requiresConsent: false,
      effectiveKind: "next_period",
      effectiveAt: PERIOD_END.toISOString(),
    });
    const row = await prisma.saasVersionTransition.findUniqueOrThrow({
      where: { id: result.transitionId },
    });
    expect(row.subscriptionId).toBe(h.subscriptionId);
    expect(row.plan).toMatchObject({
      price: { currentCents: 1000, nextCents: 1000, increase: false },
    });

    // nada mudou
    expect(await bindingOf(h.organizationId)).toBe(versions.t1);
    expect(
      await prisma.saasSubscription.findUniqueOrThrow({
        where: { id: sub.id },
      }),
    ).toMatchObject({ offerVersionId: versions.t1, packageCode: "plus" });
    expect(
      await prisma.saasCharge.findMany({
        where: { subscriptionId: h.subscriptionId },
      }),
    ).toEqual(chargesBefore);
    expect(await rightsOf(h.organizationId, NOW0)).toEqual(rightsBefore);
  });

  it("D25 e D2 seguem intactos: quem já pagou não reabre a promoção", async () => {
    const h = await activeHolder("d25");
    const rights = await rightsOf(
      h.organizationId,
      new Date(NOW0.getTime() + DAY),
    );
    expect(rights.promotionApplies).toBe(false);
    expect(rights.paidPackageApplies).toBe(true);
    // a promoção da organização está na janela, mas foi encerrada pelo pagamento
    const [entry] = await simulate(
      [h.organizationId],
      new Date(NOW0.getTime() + DAY),
    );
    expect(blockersOf(entry)).not.toContain("promotion_active");
  });
});

describe("D29: preço maior vira proposta e só o titular agenda", () => {
  it("proposta, aceite com hash, replay, e as recusas", async () => {
    await target("t3");
    const h = await activeHolder("aumento");
    const proposal = await schedule(h.organizationId);
    expect(proposal).toMatchObject({
      status: "proposed",
      requiresConsent: true,
      effectiveKind: "next_period",
    });
    const row = await prisma.saasVersionTransition.findUniqueOrThrow({
      where: { id: proposal.transitionId },
    });
    expect(row).toMatchObject({ consentAt: null, consentUserId: null });
    expect(row.proposalExpiresAt).not.toBeNull();
    expect(row.plan).toMatchObject({
      price: { currentCents: 1000, nextCents: 1200, increase: true },
    });

    // o titular enxerga a proposta (e o hash), sem dado interno
    const status = await getStatus(h.userId, ctx);
    expect(status.versionTransition).toMatchObject({
      id: proposal.transitionId,
      status: "proposed",
      requiresConsent: true,
      quoteHash: proposal.quoteHash,
      price: { currentCents: 1000, nextCents: 1200 },
    });
    expect(JSON.stringify(status.versionTransition)).not.toMatch(
      /actorUserId|reason|idempotencyKey|consentUserId/,
    );

    const accept = (
      hash: string,
      userId = h.userId,
      at = NOW0,
      terms = SUBSCRIPTION_TERMS_VERSION,
    ) =>
      acceptTransitionConsent(
        userId,
        {
          transitionId: proposal.transitionId,
          quote: { hash },
          consent: { accepted: true, termsVersion: terms },
        },
        { ...ctx, now: at },
      );

    await expect(accept("a".repeat(64))).rejects.toMatchObject({
      code: "TRANSITION_STALE",
    });
    await expect(
      accept(proposal.quoteHash, h.userId, NOW0, "antigos"),
    ).rejects.toMatchObject({
      code: "TERMS_NOT_ACCEPTED",
    });
    // outro titular não alcança a proposta
    const intruder = await activeHolder("aumento-intruso");
    await expect(
      accept(proposal.quoteHash, intruder.userId),
    ).rejects.toMatchObject({
      code: "TRANSITION_NOT_FOUND",
    });
    // sem 2FA não aceita
    await prisma.user.update({
      where: { id: h.userId },
      data: { twoFactorEnabled: false },
    });
    await expect(accept(proposal.quoteHash)).rejects.toMatchObject({
      code: "TWO_FACTOR_REQUIRED",
    });
    await prisma.user.update({
      where: { id: h.userId },
      data: { twoFactorEnabled: true },
    });
    expect(
      (
        await prisma.saasVersionTransition.findUniqueOrThrow({
          where: { id: proposal.transitionId },
        })
      ).status,
    ).toBe("proposed");

    // aceite correto agenda; repetir devolve o mesmo resultado
    await expect(accept(proposal.quoteHash)).resolves.toMatchObject({
      accepted: true,
      replay: false,
      status: "scheduled",
    });
    await expect(accept(proposal.quoteHash)).resolves.toMatchObject({
      replay: true,
    });
    const accepted = await prisma.saasVersionTransition.findUniqueOrThrow({
      where: { id: proposal.transitionId },
    });
    expect(accepted).toMatchObject({
      status: "scheduled",
      consentUserId: h.userId,
      consentQuoteHash: proposal.quoteHash,
    });
    expect(accepted.consentMeta).toMatchObject({
      termsVersion: SUBSCRIPTION_TERMS_VERSION,
      priceNextCents: 1200,
    });
    // ainda nada trocou
    expect(await bindingOf(h.organizationId)).toBe(versions.t1);
  });

  it("sem consentimento o banco não deixa a proposta virar agendada", async () => {
    await target("t3");
    const h = await activeHolder("aumento-sql");
    const proposal = await schedule(h.organizationId);
    await expect(
      prisma.saasVersionTransition.update({
        where: { id: proposal.transitionId },
        data: { status: "scheduled" },
      }),
    ).rejects.toThrow(/saas_transition_status_shape|check/i);
    await expect(
      prisma.saasVersionTransition.update({
        where: { id: proposal.transitionId },
        data: {
          status: "scheduled",
          consentAt: NOW0,
          consentUserId: h.userId,
          consentQuoteHash: "b".repeat(64),
        },
      }),
    ).rejects.toThrow(/status_shape|check/i);
  });

  it("o plano mudou depois da proposta: o aceite é recusado e a proposta refeita", async () => {
    await target("t3");
    const h = await activeHolder("aumento-mudou");
    const proposal = await schedule(h.organizationId);
    // 015.5: contratar um complemento muda o total da próxima cobrança
    const quote = await getChangeQuote(
      h.userId,
      {
        subscriptionId: h.subscriptionId,
        action: "addon_add",
        target: "extra_cases",
      },
      ctx,
    );
    await requestChange(
      h.userId,
      {
        body: {
          action: "addon_add",
          subscriptionId: h.subscriptionId,
          addonKey: "extra_cases",
          quote: { hash: quote.quoteHash, issuedAt: quote.quote.issuedAt },
          consent: { accepted: true, termsVersion: SUBSCRIPTION_TERMS_VERSION },
        },
        idempotencyKey: nextKey("add"),
      },
      ctx,
    );
    await expect(
      acceptTransitionConsent(
        h.userId,
        {
          transitionId: proposal.transitionId,
          quote: { hash: proposal.quoteHash },
          consent: { accepted: true, termsVersion: SUBSCRIPTION_TERMS_VERSION },
        },
        ctx,
      ),
    ).rejects.toMatchObject({ code: "TRANSITION_STALE" });
    // cancelar e propor de novo com o plano atual
    await cancelTransition(prisma, {
      transitionId: proposal.transitionId,
      actorUserId: masterId,
      reason: "Plano mudou desde a proposta",
      requestKey: nextKey("can"),
      now: NOW0,
    });
    const again = await schedule(h.organizationId);
    expect(again.status).toBe("proposed");
    expect(again.quoteHash).not.toBe(proposal.quoteHash);
  });
});

describe("cobrança aberta desloca a transição sem tocar valores congelados", () => {
  it("a data passa para o fim da cobrança aberta", async () => {
    await target("t2");
    const h = await activeHolder("aberta");
    await runSubscriptionJob(prisma, {
      now: NOW_RENEW,
      mode: "simulated",
      onlySubscriptionIds: [h.subscriptionId],
    });
    const open = await prisma.saasCharge.findFirstOrThrow({
      where: { subscriptionId: h.subscriptionId, status: "open" },
    });
    const result = await schedule(h.organizationId, { now: NOW_RENEW });
    expect(result.effectiveAt).toBe(open.periodEnd.toISOString());
    expect(new Date(result.effectiveAt!).getTime()).toBeGreaterThan(
      PERIOD_END.getTime(),
    );
    const row = await prisma.saasVersionTransition.findUniqueOrThrow({
      where: { id: result.transitionId },
    });
    expect(row.plan).toMatchObject({ effective: { shifted: true } });
    // a cobrança aberta continua exatamente como estava
    expect(
      await prisma.saasCharge.findUniqueOrThrow({ where: { id: open.id } }),
    ).toEqual(open);
    expect(open.offerVersionId).toBe(versions.t1);
  });
});

describe("D31: pacote ou complemento que não cabe bloqueia", () => {
  async function addonHolder(
    label: string,
    packageCode: "plus" | "premium" = "plus",
  ) {
    const h = await activeHolder(label, packageCode);
    const quote = await getChangeQuote(
      h.userId,
      {
        subscriptionId: h.subscriptionId,
        action: "addon_add",
        target: "extra_cases",
      },
      ctx,
    );
    await requestChange(
      h.userId,
      {
        body: {
          action: "addon_add",
          subscriptionId: h.subscriptionId,
          addonKey: "extra_cases",
          quote: { hash: quote.quoteHash, issuedAt: quote.quote.issuedAt },
          consent: { accepted: true, termsVersion: SUBSCRIPTION_TERMS_VERSION },
        },
        idempotencyKey: nextKey("add"),
      },
      ctx,
    );
    return h;
  }

  it.each([
    ["t4", "addon_removed", "plus"],
    ["t7", "addon_incompatible", "plus"],
  ] as const)("destino %s → %s", async (name, code, packageCode) => {
    await target(name);
    const h = await addonHolder(`d31-${name}`, packageCode);
    const [entry] = await simulate([h.organizationId]);
    expect(blockersOf(entry)).toEqual([code]);
    await expect(schedule(h.organizationId)).rejects.toMatchObject({
      code: "TRANSITION_BLOCKED",
    });
    expect(
      await prisma.saasVersionTransition.count({
        where: { organizationId: h.organizationId },
      }),
    ).toBe(0);
  });

  it("pacote removido no destino e destino sem preço", async () => {
    await target("t5");
    const premium = await activeHolder("d31-t5", "premium");
    expect(blockersOf((await simulate([premium.organizationId]))[0])).toEqual([
      "package_removed",
    ]);
    // quem está em Plus não é afetado pelo Premium removido
    const plus = await activeHolder("d31-t5-plus", "plus");
    expect((await simulate([plus.organizationId]))[0].plan?.canSchedule).toBe(
      true,
    );
    await target("t6");
    expect(blockersOf((await simulate([plus.organizationId]))[0])).toEqual([
      "destination_unpriced",
    ]);
  });

  it("o plano agendado (015.5) também precisa existir no destino", async () => {
    const h = await activeHolder("d31-agendado", "plus");
    const quote = await getChangeQuote(
      h.userId,
      {
        subscriptionId: h.subscriptionId,
        action: "plan_change",
        target: "premium",
      },
      ctx,
    );
    await requestChange(
      h.userId,
      {
        body: {
          action: "plan_change",
          subscriptionId: h.subscriptionId,
          toPackage: "premium",
          quote: { hash: quote.quoteHash, issuedAt: quote.quote.issuedAt },
          consent: { accepted: true, termsVersion: SUBSCRIPTION_TERMS_VERSION },
        },
        idempotencyKey: nextKey("plan"),
      },
      ctx,
    );
    await target("t5");
    expect(blockersOf((await simulate([h.organizationId]))[0])).toEqual([
      "package_removed",
    ]);
  });

  it("assinatura que não está ativa bloqueia", async () => {
    await target("t2");
    const h = await holder("d31-pendente");
    const quoted = await getQuote(
      h.userId,
      { productKey: KEY, packageCode: "plus", billingCycle: "monthly" },
      ctx,
    );
    await subscribe(
      h.userId,
      {
        body: {
          productKey: KEY,
          packageCode: "plus",
          billingCycle: "monthly",
          quote: { hash: quoted.quoteHash, issuedAt: quoted.quote.issuedAt },
          consent: { accepted: true, termsVersion: SUBSCRIPTION_TERMS_VERSION },
        },
        idempotencyKey: nextKey("pend"),
      },
      ctx,
    );
    expect(blockersOf((await simulate([h.organizationId]))[0])).toEqual([
      "subscription_not_active",
    ]);
  });
});

describe("compatibilidade com as mudanças da 015.5 (plano e complementos)", () => {
  it("com transição pendente, a mudança só vale se o destino também comporta", async () => {
    await target("t7");
    const h = await activeHolder("compat", "premium");
    // t7: complemento só Premium. Premium cabe; transição agenda.
    await schedule(h.organizationId);
    // mudar para Plus faria o complemento (se existisse) não caber, mas aqui o
    // que importa é o preço do Plus no destino: t7 tem Plus; a mudança passa.
    // Já um complemento que o destino não comporta é recusado.
    await expect(
      getChangeQuote(
        h.userId,
        {
          subscriptionId: h.subscriptionId,
          action: "addon_add",
          target: "extra_cases",
        },
        ctx,
      ),
    ).resolves.toBeDefined();

    // destino sem o complemento: a mudança é recusada enquanto a transição existir
    const g = await activeHolder("compat-2", "plus");
    await target("t4");
    await schedule(g.organizationId);
    await expect(
      getChangeQuote(
        g.userId,
        {
          subscriptionId: g.subscriptionId,
          action: "addon_add",
          target: "extra_cases",
        },
        ctx,
      ),
    ).rejects.toMatchObject({ code: "TRANSITION_INCOMPATIBLE" });
    // cancelada a transição, a mudança volta a valer
    const live = await prisma.saasVersionTransition.findFirstOrThrow({
      where: {
        organizationId: g.organizationId,
        status: { in: ["proposed", "scheduled"] },
      },
    });
    await cancelTransition(prisma, {
      transitionId: live.id,
      actorUserId: masterId,
      reason: "Liberar a mudança do titular",
      requestKey: nextKey("can"),
      now: NOW0,
    });
    await expect(
      getChangeQuote(
        g.userId,
        {
          subscriptionId: g.subscriptionId,
          action: "addon_add",
          target: "extra_cases",
        },
        ctx,
      ),
    ).resolves.toBeDefined();
  });
});

describe("uma transição viva, idempotência, cancelamento e concorrência", () => {
  it("segunda transição é recusada; mesma chave devolve o mesmo resultado", async () => {
    await target("t2");
    const h = await activeHolder("viva");
    const key = nextKey("same");
    const first = await schedule(h.organizationId, { key });
    const replay = await schedule(h.organizationId, { key });
    expect(replay).toMatchObject({
      created: false,
      transitionId: first.transitionId,
    });
    await expect(schedule(h.organizationId)).rejects.toMatchObject({
      code: "TRANSITION_EXISTS",
    });
    expect(
      await prisma.saasVersionTransition.count({
        where: { organizationId: h.organizationId },
      }),
    ).toBe(1);
    // o banco também impede a segunda viva
    await expect(
      prisma.saasVersionTransition.create({
        data: {
          organizationId: h.organizationId,
          productId,
          subscriptionId: h.subscriptionId,
          fromVersionId: versions.t1,
          toVersionId: versions.t2,
          status: "scheduled",
          effectiveKind: "next_period",
          effectiveAt: PERIOD_END,
          plan: {},
          quoteHash: "c".repeat(64),
          requiresConsent: false,
          actorUserId: masterId,
          reason: "Segunda tentativa direta",
          requestedAt: NOW0,
          idempotencyKey: nextKey("dup"),
        },
      }),
    ).rejects.toThrow(/one_live|Unique|duplicate/i);
  });

  it("cancelar fica no histórico, é idempotente e libera nova transição", async () => {
    await target("t2");
    const h = await activeHolder("cancela");
    const first = await schedule(h.organizationId);
    const key = nextKey("cx");
    const cancel = () =>
      cancelTransition(prisma, {
        transitionId: first.transitionId,
        actorUserId: masterId,
        reason: "Cancelamento de teste da 015.6.2",
        requestKey: key,
        now: NOW0,
      });
    await expect(cancel()).resolves.toMatchObject({
      cancelled: true,
      replay: false,
    });
    await expect(cancel()).resolves.toMatchObject({
      cancelled: true,
      replay: true,
    });
    await expect(
      cancelTransition(prisma, {
        transitionId: first.transitionId,
        actorUserId: masterId,
        reason: "Outra chave, já cancelada",
        requestKey: nextKey("cy"),
        now: NOW0,
      }),
    ).rejects.toMatchObject({ code: "TRANSITION_NOT_LIVE" });
    const row = await prisma.saasVersionTransition.findUniqueOrThrow({
      where: { id: first.transitionId },
    });
    expect(row).toMatchObject({
      status: "cancelled",
      cancelledByUserId: masterId,
    });
    const second = await schedule(h.organizationId);
    expect(second.transitionId).not.toBe(first.transitionId);
    await expect(
      cancelTransition(prisma, {
        transitionId: "transicao-inexistente",
        actorUserId: masterId,
        reason: "Não existe nenhuma assim",
        requestKey: nextKey("cz"),
        now: NOW0,
      }),
    ).rejects.toMatchObject({ code: "TRANSITION_NOT_FOUND" });
  });

  it("agendamentos simultâneos da mesma organização geram uma única transição", async () => {
    await target("t2");
    const h = await activeHolder("corrida");
    const results = await Promise.allSettled([
      schedule(h.organizationId, { key: nextKey("pa") }),
      schedule(h.organizationId, { key: nextKey("pb") }),
      schedule(h.organizationId, { key: nextKey("pc") }),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    for (const r of results) {
      if (r.status === "rejected") {
        expect((r.reason as { code?: string }).code).toBe("TRANSITION_EXISTS");
      }
    }
    expect(
      await prisma.saasVersionTransition.count({
        where: { organizationId: h.organizationId },
      }),
    ).toBe(1);
  });

  it("agendar em paralelo com mudança de complemento não trava nem se contradiz", async () => {
    await target("t2");
    for (let round = 0; round < 3; round += 1) {
      const h = await activeHolder(`corrida-015-5-${round}`);
      const quote = await getChangeQuote(
        h.userId,
        {
          subscriptionId: h.subscriptionId,
          action: "addon_add",
          target: "extra_cases",
        },
        ctx,
      );
      const change = () =>
        requestChange(
          h.userId,
          {
            body: {
              action: "addon_add",
              subscriptionId: h.subscriptionId,
              addonKey: "extra_cases",
              quote: { hash: quote.quoteHash, issuedAt: quote.quote.issuedAt },
              consent: {
                accepted: true,
                termsVersion: SUBSCRIPTION_TERMS_VERSION,
              },
            },
            idempotencyKey: nextKey("pc"),
          },
          ctx,
        );
      const run = [() => schedule(h.organizationId), change];
      if (round % 2 === 1) run.reverse();
      const results = await Promise.allSettled(run.map((fn) => fn()));
      for (const r of results) {
        if (r.status === "rejected") {
          expect(["TRANSITION_INCOMPATIBLE", "CHANGE_LOCKED"]).toContain(
            (r.reason as { code?: string }).code,
          );
        }
      }
      expect(
        await prisma.saasVersionTransition.count({
          where: {
            organizationId: h.organizationId,
            status: { in: ["proposed", "scheduled"] },
          },
        }),
      ).toBe(1);
      expect(
        await prisma.saasSubscriptionAddon.count({
          where: {
            subscriptionId: h.subscriptionId,
            status: { in: ["scheduled", "active"] },
          },
        }),
      ).toBeLessThanOrEqual(1);
    }
  });
});

describe("agendar em paralelo com a renovação, nas duas ordens", () => {
  it("sem deadlock, uma transição, no máximo uma cobrança aberta, valores intactos", async () => {
    await target("t2");
    for (let round = 0; round < 4; round += 1) {
      const h = await activeHolder(`corrida-renova-${round}`);
      const job = () =>
        runSubscriptionJob(prisma, {
          now: NOW_RENEW,
          mode: "simulated",
          onlySubscriptionIds: [h.subscriptionId],
        });
      const run = [job, () => schedule(h.organizationId, { now: NOW_RENEW })];
      if (round % 2 === 1) run.reverse();
      const results = await Promise.allSettled(run.map((fn) => fn()));
      expect(results.every((r) => r.status === "fulfilled")).toBe(true);
      const transitions = await prisma.saasVersionTransition.findMany({
        where: { organizationId: h.organizationId },
      });
      expect(transitions).toHaveLength(1);
      const open = await prisma.saasCharge.findMany({
        where: { subscriptionId: h.subscriptionId, status: "open" },
      });
      expect(open).toHaveLength(1);
      // a renovação nasceu com a versão e o preço de sempre
      expect(open[0]).toMatchObject({
        offerVersionId: versions.t1,
        amountCents: 1000,
      });
      expect(await bindingOf(h.organizationId)).toBe(versions.t1);
    }
  });
});

describe("simulação em lote sem efeito colateral", () => {
  it("não escreve nada e é somente leitura de fato", async () => {
    await target("t3");
    const a = await activeHolder("sim-a");
    const b = await holder("sim-b");
    const c = await activeHolder("sim-c", "premium");
    const before = await counts();
    const entries = await simulate([
      a.organizationId,
      b.organizationId,
      c.organizationId,
      "org-inexistente",
    ]);
    expect(await counts()).toEqual(before);
    expect(entries.map((e) => e.organizationId)).toEqual([
      a.organizationId,
      b.organizationId,
      c.organizationId,
      "org-inexistente",
    ]);
    expect(entries[0].plan?.requiresConsent).toBe(true);
    expect(entries[3].error).toBe("NOT_BOUND");
    // a mesma garantia estrutural: a transação de simulação recusa escrita
    await expect(
      prisma.$transaction(async (tx) => {
        await tx.$executeRaw`SET TRANSACTION READ ONLY`;
        await tx.saasModule.create({
          data: { productId, key: "erp.nao_deve_existir", name: "x" },
        });
      }),
    ).rejects.toThrow(/read-only|somente leitura/i);
    expect(await counts()).toEqual(before);
  });
});

describe("entrada administrativa em lote (Master)", () => {
  it("simular e agendar em lote: cada organização na sua transação, idempotente", async () => {
    await target("t2");
    const ok = await activeHolder("lote-ok");
    const ok2 = await holder("lote-free");
    const blockedFree = await holder("lote-promo", { promotion: true });
    const body = {
      productKey: KEY,
      organizationIds: [
        ok.organizationId,
        ok2.organizationId,
        blockedFree.organizationId,
        "org-inexistente-1",
      ],
    };
    const before = await counts();
    const simulated = await adminTransitions(
      masterId,
      { body: { action: "simulate", ...body }, idempotencyKey: null },
      ctx,
    );
    expect(await counts()).toEqual(before);
    expect(simulated.action).toBe("simulate");

    const key = nextKey("lote");
    const run = () =>
      adminTransitions(
        masterId,
        {
          body: {
            action: "schedule",
            ...body,
            reason: "Lote de teste da 015.6.2",
          },
          idempotencyKey: key,
        },
        ctx,
      );
    const first = await run();
    // no dia 0 a promoção do lote-promo ainda vale (D30): só ela bloqueia;
    // a organização inexistente falha sozinha, sem derrubar o lote
    const outcomes = Object.fromEntries(
      (
        first as { results: { organizationId: string; outcome: string }[] }
      ).results.map((r) => [r.organizationId, r.outcome]),
    );
    expect(outcomes[ok.organizationId]).toBe("created");
    expect(outcomes[ok2.organizationId]).toBe("created");
    expect(outcomes[blockedFree.organizationId]).toBe("blocked");
    expect(outcomes["org-inexistente-1"]).toBe("error");

    // repetir com a mesma chave não cria nada novo
    const again = await run();
    const replays = (again as { results: { outcome: string }[] }).results.map(
      (r) => r.outcome,
    );
    expect(replays.filter((o) => o === "replay")).toHaveLength(2);
    expect((await counts()).t).toBe(before.t + 2);

    // schedule exige Idempotency-Key e o corpo não escolhe o destino
    await expect(
      adminTransitions(
        masterId,
        {
          body: {
            action: "schedule",
            ...body,
            reason: "Sem chave de idempotência",
          },
          idempotencyKey: null,
        },
        ctx,
      ),
    ).rejects.toThrow();
    await expect(
      adminTransitions(
        masterId,
        {
          body: {
            action: "schedule",
            ...body,
            reason: "Destino vindo do corpo",
            toVersionId: versions.t3,
          },
          idempotencyKey: nextKey("x"),
        },
        ctx,
      ),
    ).rejects.toThrow();
  });

  it("a promoção ativa bloqueia dentro do lote sem derrubar as demais", async () => {
    await target("t2");
    const free = await holder("lote-b-free");
    const promo = await holder("lote-b-promo", { promotion: true });
    // dia 1: a promoção da organização está ativa
    const result = await adminTransitions(
      masterId,
      {
        body: {
          action: "schedule",
          productKey: KEY,
          organizationIds: [free.organizationId, promo.organizationId],
          reason: "Lote com promoção ativa",
        },
        idempotencyKey: nextKey("lotb"),
      },
      { ...ctx, now: new Date(NOW0.getTime() + DAY) },
    );
    const map = Object.fromEntries(
      (
        result as { results: { organizationId: string; outcome: string }[] }
      ).results.map((r) => [r.organizationId, r.outcome]),
    );
    expect(map[free.organizationId]).toBe("created");
    expect(map[promo.organizationId]).toBe("blocked");
  });

  it("a liberação de versão funciona fora de produção, é auditada e some em produção", async () => {
    const before = await prisma.saasOfferRelease.count({
      where: { productId },
    });
    const released = await adminReleases(masterId, {
      body: {
        action: "release",
        productKey: KEY,
        channel: "migration_target",
        offerVersionId: versions.t2,
        reason: "Alvo de migração de teste",
      },
    });
    expect(released).toMatchObject({
      action: "release",
      channel: "migration_target",
    });
    const withdrawn = await adminReleases(masterId, {
      body: {
        action: "withdraw",
        productKey: KEY,
        channel: "migration_target",
        reason: "Retirada do alvo de teste",
      },
    });
    expect(withdrawn.seq).toBeGreaterThan(released.seq);
    expect(await prisma.saasOfferRelease.count({ where: { productId } })).toBe(
      before + 2,
    );
    // sem alvo, nada se agenda
    const h = await holder("sem-alvo-2");
    await expect(schedule(h.organizationId)).rejects.toMatchObject({
      code: "TRANSITION_BLOCKED",
    });
    vi.stubEnv("NODE_ENV", "production");
    await expect(
      adminReleases(masterId, {
        body: {
          action: "release",
          productKey: KEY,
          channel: "migration_target",
          offerVersionId: versions.t2,
          reason: "Tentativa em produção",
        },
      }),
    ).rejects.toMatchObject({ code: "BILLING_DISABLED" });
    vi.unstubAllEnvs();
    expect(await prisma.saasOfferRelease.count({ where: { productId } })).toBe(
      before + 2,
    );
    // quem não é Master não libera pelo caminho de dados
    const ordinary = await user("libera-comum");
    await expect(
      adminReleases(ordinary, {
        body: {
          action: "release",
          productKey: KEY,
          channel: "migration_target",
          offerVersionId: versions.t2,
          reason: "Sem poder para isto",
        },
      }),
    ).rejects.toMatchObject({ code: "RELEASE_FORBIDDEN" });
    // deixa o alvo liberado de novo para o resto do arquivo
    await target("t2");
  });
});

describe("P3: proposta vencida sai da vaga por transição de estado auditada", () => {
  const LONG_AGO = new Date(NOW0.getTime() - 40 * DAY);

  it("a 015.5 e o status ignoram a vencida; a próxima operação a encerra com registro e libera a vaga", async () => {
    await target("t8");
    // controle: proposta ainda válida impede o complemento que o destino não comporta
    const control = await activeHolder("venc-controle");
    await schedule(control.organizationId);
    const quoteOf = (h: { userId: string; subscriptionId: string }) =>
      getChangeQuote(
        h.userId,
        {
          subscriptionId: h.subscriptionId,
          action: "addon_add",
          target: "extra_cases",
        },
        ctx,
      );
    await expect(quoteOf(control)).rejects.toMatchObject({
      code: "TRANSITION_INCOMPATIBLE",
    });

    // vencida: não bloqueia a 015.5 nem aparece como pendente
    const stale = await activeHolder("venc-015-5");
    const old = await schedule(stale.organizationId, { now: LONG_AGO });
    expect(old.status).toBe("proposed");
    await expect(quoteOf(stale)).resolves.toBeDefined();
    expect((await getStatus(stale.userId, ctx)).versionTransition).toBeNull();
    // ainda não houve operação sob lock: o registro segue como estava
    expect(
      (
        await prisma.saasVersionTransition.findUniqueOrThrow({
          where: { id: old.transitionId },
        })
      ).status,
    ).toBe("proposed");

    // nova proposta: a vencida vira `expired` (instante e motivo) e a vaga é liberada
    const other = await activeHolder("venc-vaga");
    const first = await schedule(other.organizationId, { now: LONG_AGO });
    const second = await schedule(other.organizationId);
    expect(second.transitionId).not.toBe(first.transitionId);
    const closed = await prisma.saasVersionTransition.findUniqueOrThrow({
      where: { id: first.transitionId },
    });
    expect(closed).toMatchObject({
      status: "expired",
      expireReason: "proposal_expired",
      consentAt: null,
      cancelledAt: null,
    });
    expect(closed.expiredAt?.toISOString()).toBe(NOW0.toISOString());
    expect(closed.proposalExpiresAt!.getTime()).toBeLessThan(NOW0.getTime());
    expect(
      await prisma.saasVersionTransition.count({
        where: {
          organizationId: other.organizationId,
          status: { in: ["proposed", "scheduled"] },
        },
      }),
    ).toBe(1);
  });

  it("aceite vencido registra o vencimento (não desfaz com a recusa) e a vaga volta", async () => {
    await target("t3");
    const h = await activeHolder("venc-aceite");
    const proposal = await schedule(h.organizationId, { now: LONG_AGO });
    const accept = () =>
      acceptTransitionConsent(
        h.userId,
        {
          transitionId: proposal.transitionId,
          quote: { hash: proposal.quoteHash },
          consent: { accepted: true, termsVersion: SUBSCRIPTION_TERMS_VERSION },
        },
        ctx,
      );
    await expect(accept()).rejects.toMatchObject({
      code: "TRANSITION_EXPIRED",
    });
    expect(
      await prisma.saasVersionTransition.findUniqueOrThrow({
        where: { id: proposal.transitionId },
      }),
    ).toMatchObject({ status: "expired", consentAt: null });
    // depois de vencida, a mesma proposta não é aceita
    await expect(accept()).rejects.toMatchObject({
      code: "TRANSITION_NOT_LIVE",
    });
    expect((await schedule(h.organizationId)).status).toBe("proposed");
  });

  it("o banco só deixa vencer proposta sem aceite e depois do prazo; o final não reabre", async () => {
    await target("t3");
    const h = await activeHolder("venc-sql");
    const proposal = await schedule(h.organizationId);
    const expire = (at: Date) =>
      prisma.saasVersionTransition.update({
        where: { id: proposal.transitionId },
        data: {
          status: "expired",
          expiredAt: at,
          expireReason: "proposal_expired",
        },
      });
    // dentro do prazo: recusado
    await expect(expire(NOW0)).rejects.toThrow(/saas_transition_not_expirable/);
    // sem instante e motivo: a regra de forma recusa
    await expect(
      prisma.saasVersionTransition.update({
        where: { id: proposal.transitionId },
        data: { status: "expired" },
      }),
    ).rejects.toThrow();
    // campos de vencimento não se gravam sem vencer
    await expect(
      prisma.saasVersionTransition.update({
        where: { id: proposal.transitionId },
        data: { expiredAt: NOW0 },
      }),
    ).rejects.toThrow(/saas_transition_frozen/);
    // vencida de verdade (relógio depois do prazo): passa e é final
    const row = await prisma.saasVersionTransition.findUniqueOrThrow({
      where: { id: proposal.transitionId },
    });
    const after = new Date(row.proposalExpiresAt!.getTime() + 1000);
    await expire(after);
    await expect(
      prisma.saasVersionTransition.update({
        where: { id: proposal.transitionId },
        data: { status: "proposed" },
      }),
    ).rejects.toThrow(/saas_transition_final/);
  });

  it("agendada sem cobrança emitida pode ser encerrada pelo sistema, com motivo; sem motivo não", async () => {
    await target("t2");
    const h = await activeHolder("venc-agendada");
    const s = await schedule(h.organizationId);
    expect(s.status).toBe("scheduled");
    await expect(
      prisma.saasVersionTransition.update({
        where: { id: s.transitionId },
        data: { status: "expired", expiredAt: NOW0 },
      }),
    ).rejects.toThrow();
    await prisma.saasVersionTransition.update({
      where: { id: s.transitionId },
      data: {
        status: "expired",
        expiredAt: NOW0,
        expireReason: "destination_changed",
      },
    });
    expect(
      (
        await prisma.saasVersionTransition.findUniqueOrThrow({
          where: { id: s.transitionId },
        })
      ).status,
    ).toBe("expired");
  });

  it("expiração concorrente: aceite, novo agendamento e varredura juntos deixam uma só viva", async () => {
    await target("t3");
    for (let round = 0; round < 3; round += 1) {
      const h = await activeHolder(`venc-corrida-${round}`);
      const old = await schedule(h.organizationId, { now: LONG_AGO });
      const accept = () =>
        acceptTransitionConsent(
          h.userId,
          {
            transitionId: old.transitionId,
            quote: { hash: old.quoteHash },
            consent: {
              accepted: true,
              termsVersion: SUBSCRIPTION_TERMS_VERSION,
            },
          },
          ctx,
        );
      const run: Array<() => Promise<unknown>> = [
        accept,
        () => schedule(h.organizationId),
        () => expireDueProposals(prisma, NOW0),
      ];
      if (round % 2 === 1) run.reverse();
      const results = await Promise.allSettled(run.map((fn) => fn()));
      for (const r of results) {
        if (r.status === "rejected") {
          expect(["TRANSITION_EXPIRED", "TRANSITION_NOT_LIVE"]).toContain(
            (r.reason as { code?: string }).code,
          );
        }
      }
      const rows = await prisma.saasVersionTransition.findMany({
        where: { organizationId: h.organizationId },
      });
      const oldRow = rows.find((r) => r.id === old.transitionId)!;
      expect(oldRow.status).toBe("expired");
      expect(oldRow.consentAt).toBeNull();
      expect(
        rows.filter((r) => ["proposed", "scheduled"].includes(r.status)),
      ).toHaveLength(1);
      expect(await bindingOf(h.organizationId)).toBe(versions.t1);
    }
  });
});

describe("P1: complementos pagos são lidos pela assinatura viva", () => {
  it("o complemento coberto vale mesmo com a linha em outra versão; histórico e vencido não somam", async () => {
    const h = await activeHolder("addon-leitura", "plus");
    const quote = await getChangeQuote(
      h.userId,
      {
        subscriptionId: h.subscriptionId,
        action: "addon_add",
        target: "extra_cases",
      },
      ctx,
    );
    await requestChange(
      h.userId,
      {
        body: {
          action: "addon_add",
          subscriptionId: h.subscriptionId,
          addonKey: "extra_cases",
          quote: { hash: quote.quoteHash, issuedAt: quote.quote.issuedAt },
          consent: { accepted: true, termsVersion: SUBSCRIPTION_TERMS_VERSION },
        },
        idempotencyKey: nextKey("addon-leitura"),
      },
      ctx,
    );
    await runSubscriptionJob(prisma, {
      now: NOW_RENEW,
      mode: "simulated",
      onlySubscriptionIds: [h.subscriptionId],
    });
    await simulatePayment(
      h.userId,
      { subscriptionId: h.subscriptionId, result: "approved" },
      { ...ctx, now: NOW_RENEW },
    );
    const addon = await prisma.saasSubscriptionAddon.findFirstOrThrow({
      where: { subscriptionId: h.subscriptionId, addonKey: "extra_cases" },
    });
    expect(addon.status).toBe("active");
    const openCases = async () =>
      moduleByKey(
        await rightsOf(h.organizationId, AFTER_START),
        "erp.processos",
      )?.limits.openCases;
    // D32: pago antes do fim do período, o complemento só soma depois dele
    expect(
      moduleByKey(await rightsOf(h.organizationId, NOW_RENEW), "erp.processos")
        ?.limits.openCases,
    ).toBe(100);
    expect(await openCases()).toBe(150);

    // Estado de uma troca legítima de versão (015.6.3): a linha do complemento
    // segue na versão em que nasceu, diferente da vinculada. O gatilho de
    // congelamento é suspenso só aqui para reproduzir esse estado.
    const rewrite = async (set: string) => {
      await prisma.$executeRawUnsafe(
        'ALTER TABLE "SaasSubscriptionAddon" DISABLE TRIGGER saas_addon_update_guard',
      );
      try {
        await prisma.$executeRawUnsafe(
          `UPDATE "SaasSubscriptionAddon" SET ${set} WHERE "id" = '${addon.id}'`,
        );
      } finally {
        await prisma.$executeRawUnsafe(
          'ALTER TABLE "SaasSubscriptionAddon" ENABLE TRIGGER saas_addon_update_guard',
        );
      }
    };
    await rewrite(`"offerVersionId" = '${versions.t2}'`);
    expect(await bindingOf(h.organizationId)).toBe(versions.t1);
    expect(await openCases()).toBe(150);

    const later = new Date("2032-02-12T12:00:00.000Z");
    const openCasesAt = async (at: Date) =>
      moduleByKey(await rightsOf(h.organizationId, at), "erp.processos")?.limits
        .openCases;
    // remoção agendada segue valendo até o fim do período pago
    await rewrite(`"status" = 'removal_scheduled'`);
    expect(await openCasesAt(later)).toBe(150);
    // histórico encerrado: não soma
    await rewrite(`"status" = 'ended', "endsAt" = '2032-02-11T03:00:00.000Z'`);
    expect(await openCasesAt(later)).toBe(100);
  });
});

describe("P2: planejamento recusa em produção e com a cobrança desligada", () => {
  it("simular, agendar e cancelar não escrevem nada", async () => {
    await target("t2");
    const h = await activeHolder("p2-gate");
    const before = await counts();
    const body = {
      action: "schedule",
      productKey: KEY,
      organizationIds: [h.organizationId],
      reason: "Tentativa com a cobrança desligada",
    };
    await expect(
      adminTransitions(
        masterId,
        { body, idempotencyKey: nextKey("p2") },
        { now: NOW0, mode: "off" },
      ),
    ).rejects.toMatchObject({ code: "BILLING_DISABLED" });
    vi.stubEnv("NODE_ENV", "production");
    const simulateBody = {
      action: "simulate",
      productKey: KEY,
      organizationIds: [h.organizationId],
    };
    for (const b of [body, simulateBody]) {
      await expect(
        adminTransitions(
          masterId,
          { body: b, idempotencyKey: nextKey("p2") },
          { now: NOW0, mode: "simulated" },
        ),
      ).rejects.toMatchObject({ code: "BILLING_DISABLED" });
    }
    vi.unstubAllEnvs();
    expect(await counts()).toEqual(before);
  });
});

// ===================================================================
// Feature-015.6.3 — aplicação segura de versões (D32)
// ===================================================================

const subOf = (id: string) =>
  prisma.saasSubscription.findUniqueOrThrow({ where: { id } });
const transitionOf = (id: string) =>
  prisma.saasVersionTransition.findUniqueOrThrow({ where: { id } });
const jobAtNow = (subscriptionId: string, now: Date) =>
  runSubscriptionJob(prisma, {
    now,
    mode: "simulated",
    onlySubscriptionIds: [subscriptionId],
  });
const pay = (
  h: { userId: string; subscriptionId: string },
  now: Date,
  result: "approved" | "rejected" | "pending" = "approved",
) =>
  simulatePayment(
    h.userId,
    { subscriptionId: h.subscriptionId, result },
    { ...ctx, now },
  );
const openCasesAt = async (organizationId: string, at: Date) =>
  moduleByKey(await rightsOf(organizationId, at), "erp.processos")?.limits
    .openCases;

/** Org Plus ativa, transição agendada, renovação emitida na versão de destino. */
async function issued(label: string, name: keyof typeof SPECS = "t2") {
  await target(name);
  const h = await activeHolder(label, "plus");
  const scheduled = await schedule(h.organizationId);
  await jobAtNow(h.subscriptionId, NOW_RENEW);
  return { ...h, scheduled };
}

describe("Bug-048: renovação que troca de versão mantém cupom e crédito", () => {
  it("a cobrança de destino sai com a linha de desconto e consome um ciclo do cupom", async () => {
    await target("t2");
    const h = await activeHolder("bug-048", "plus");
    const coupon = await prisma.saasCoupon.create({
      data: {
        code: `B048${Date.now()}`,
        discountType: "PERCENT",
        discountValue: 25,
        durationCycles: 24,
        packages: [],
        products: [KEY],
      },
    });
    try {
      const redemption = await prisma.saasCouponRedemption.create({
        data: {
          couponId: coupon.id,
          subscriptionId: h.subscriptionId,
          organizationId: h.organizationId,
          productKey: KEY,
          cyclesUsed: 1,
        },
      });
      const proposal = await schedule(h.organizationId);
      await jobAtNow(h.subscriptionId, NOW_RENEW);
      const t = await transitionOf(proposal.transitionId);
      const charge = await prisma.saasCharge.findUniqueOrThrow({
        where: { id: t.chargeId! },
      });
      expect(charge).toMatchObject({
        offerVersionId: versions.t2,
        amountCents: 750,
      });
      expect(charge.lines).toContainEqual(
        expect.objectContaining({
          code: `discount.${redemption.id}`,
          amountCents: -250,
        }),
      );
      expect(
        (
          await prisma.saasCouponRedemption.findUniqueOrThrow({
            where: { id: redemption.id },
          })
        ).cyclesUsed,
      ).toBe(2);
      await pay(h, NOW_RENEW);
      await jobAtNow(
        h.subscriptionId,
        new Date(PERIOD_END.getTime() + 3600_000),
      );
      expect((await transitionOf(t.id)).status).toBe("applied");
    } finally {
      await prisma.saasCouponRedemption.deleteMany({
        where: { couponId: coupon.id },
      });
      await prisma.saasCoupon.delete({ where: { id: coupon.id } });
    }
  });
});

describe("D32: pagamento antecipado não muda o período vigente", () => {
  it("pago até 7 dias antes: o período rola, a versão e os direitos só mudam no periodStart", async () => {
    const h = await issued("d32-cedo", "t2");
    const t = await transitionOf(h.scheduled.transitionId);
    expect(t.status).toBe("scheduled");
    expect(t.chargeId).not.toBeNull();
    const charge = await prisma.saasCharge.findUniqueOrThrow({
      where: { id: t.chargeId! },
    });
    // cobrança congelada na versão de destino, mesmo preço da origem
    expect(charge).toMatchObject({
      offerVersionId: versions.t2,
      status: "open",
      amountCents: 1000,
    });
    expect(charge.periodStart.toISOString()).toBe(PERIOD_END.toISOString());
    // a emissão não mexe em versão nem direito
    expect((await subOf(h.subscriptionId)).offerVersionId).toBe(versions.t1);
    expect(await openCasesAt(h.organizationId, NOW_RENEW)).toBe(100);

    await pay(h, NOW_RENEW);
    expect(
      (await prisma.saasCharge.findUniqueOrThrow({ where: { id: charge.id } }))
        .status,
    ).toBe("paid");
    const sub = await subOf(h.subscriptionId);
    // período financeiro rolou; versão NÃO trocou; transição aguarda vigência
    expect(sub.currentPeriodStart!.toISOString()).toBe(
      PERIOD_END.toISOString(),
    );
    expect(sub.offerVersionId).toBe(versions.t1);
    expect(await bindingOf(h.organizationId)).toBe(versions.t1);
    expect((await transitionOf(h.scheduled.transitionId)).status).toBe(
      "scheduled",
    );
    // direitos do período vigente intactos (limite da versão antiga)
    expect(await openCasesAt(h.organizationId, NOW_RENEW)).toBe(100);
    expect(
      await openCasesAt(h.organizationId, new Date(PERIOD_END.getTime() - 1)),
    ).toBe(100);
    // job antes da vigência: nada aplica
    await jobAtNow(h.subscriptionId, new Date(PERIOD_END.getTime() - 1000));
    expect((await subOf(h.subscriptionId)).offerVersionId).toBe(versions.t1);

    // limite exato: no instante do periodStart o destino já vale (sem job)
    expect(await openCasesAt(h.organizationId, PERIOD_END)).toBe(80);
    expect((await subOf(h.subscriptionId)).offerVersionId).toBe(versions.t1);
  });

  it("a virada persiste uma única vez, atômica e idempotente, mesmo com ticks em paralelo", async () => {
    const h = await issued("d32-virada", "t2");
    await pay(h, NOW_RENEW);
    const before = await prisma.saasCharge.findMany({
      where: { subscriptionId: h.subscriptionId },
      orderBy: { periodStart: "asc" },
    });
    const at = new Date(PERIOD_END.getTime() + 3600_000);
    const results = await Promise.allSettled([
      jobAtNow(h.subscriptionId, at),
      jobAtNow(h.subscriptionId, at),
      applyDueTransitions(prisma, { now: at, mode: "simulated" }),
      applyDueTransitions(prisma, { now: at, mode: "simulated" }),
    ]);
    for (const r of results) expect(r.status).toBe("fulfilled");
    const sub = await subOf(h.subscriptionId);
    expect(sub.offerVersionId).toBe(versions.t2);
    expect(await bindingOf(h.organizationId)).toBe(versions.t2);
    const t = await transitionOf(h.scheduled.transitionId);
    expect(t.status).toBe("applied");
    expect(t.appliedAt).not.toBeNull();
    expect(
      await prisma.saasBillingEvent.count({
        where: { dedupKey: `transition-applied:${t.id}` },
      }),
    ).toBe(1);
    // cobranças e consentimento históricos não foram reescritos
    const after = await prisma.saasCharge.findMany({
      where: {
        subscriptionId: h.subscriptionId,
        id: { in: before.map((c) => c.id) },
      },
      orderBy: { periodStart: "asc" },
    });
    expect(after).toEqual(before);
    expect(t.consentAt).toBeNull();
    // mesmo direito antes e depois de persistir
    expect(await openCasesAt(h.organizationId, at)).toBe(80);
    // reprocessar não duplica nem desfaz
    await jobAtNow(h.subscriptionId, at);
    expect((await transitionOf(t.id)).status).toBe("applied");
    // a renovação seguinte já nasce na versão aplicada
    await jobAtNow(h.subscriptionId, NOW_RENEW_2);
    const next = await prisma.saasCharge.findFirstOrThrow({
      where: { subscriptionId: h.subscriptionId, status: "open" },
    });
    expect(next.offerVersionId).toBe(versions.t2);
  });

  it("pagamento recusado ou atrasado: versão antiga mantida, régua normal, aplica no pagamento tardio", async () => {
    const h = await issued("d32-atraso", "t2");
    await pay(h, NOW_RENEW, "rejected");
    expect((await subOf(h.subscriptionId)).offerVersionId).toBe(versions.t1);
    expect((await transitionOf(h.scheduled.transitionId)).status).toBe(
      "scheduled",
    );
    // o período acaba sem pagar: atraso, nada trocou
    await jobAtNow(h.subscriptionId, new Date("2032-02-11T12:00:00Z"));
    expect(await subOf(h.subscriptionId)).toMatchObject({
      status: "past_due",
      offerVersionId: versions.t1,
    });
    expect((await transitionOf(h.scheduled.transitionId)).status).toBe(
      "scheduled",
    );
    // pagamento tardio: o período rola e a virada acontece na mesma operação
    await pay(h, new Date("2032-02-12T12:00:00Z"));
    expect(await subOf(h.subscriptionId)).toMatchObject({
      status: "active",
      offerVersionId: versions.t2,
    });
    expect(await bindingOf(h.organizationId)).toBe(versions.t2);
    expect((await transitionOf(h.scheduled.transitionId)).status).toBe(
      "applied",
    );
  });
});

describe("revalidação na emissão: consentimento, preço e destino", () => {
  it("destino trocado antes da emissão: transição encerrada com motivo, pendência e renovação na versão anterior", async () => {
    await target("t2");
    const h = await activeHolder("emi-destino", "plus");
    const scheduled = await schedule(h.organizationId);
    await target("t7"); // o alvo de migração mudou
    await jobAtNow(h.subscriptionId, NOW_RENEW);
    const t = await transitionOf(scheduled.transitionId);
    expect(t).toMatchObject({
      status: "expired",
      expireReason: "destination_changed",
      chargeId: null,
    });
    const renewal = await prisma.saasCharge.findFirstOrThrow({
      where: { subscriptionId: h.subscriptionId, status: "open" },
    });
    expect(renewal).toMatchObject({
      offerVersionId: versions.t1,
      amountCents: 1000,
    });
    expect(
      await prisma.saasReconciliationItem.count({
        where: {
          kind: "transition_invalidated",
          dedupKey: `recon:transition_invalidated:${t.id}`,
        },
      }),
    ).toBe(1);
    // nada de direito novo; a vaga foi liberada
    expect((await subOf(h.subscriptionId)).offerVersionId).toBe(versions.t1);
    expect(
      await prisma.saasVersionTransition.count({
        where: {
          organizationId: h.organizationId,
          status: { in: ["proposed", "scheduled"] },
        },
      }),
    ).toBe(0);
  });

  it("preço maior sem novo aceite: o plano mudou depois do aceite e a renovação sai na versão antiga", async () => {
    await target("t3");
    const h = await activeHolder("emi-aceite", "plus");
    const proposal = await schedule(h.organizationId);
    await acceptTransitionConsent(
      h.userId,
      {
        transitionId: proposal.transitionId,
        quote: { hash: proposal.quoteHash },
        consent: { accepted: true, termsVersion: SUBSCRIPTION_TERMS_VERSION },
      },
      ctx,
    );
    expect((await transitionOf(proposal.transitionId)).status).toBe(
      "scheduled",
    );
    // 015.5: um complemento muda a composição do total depois do aceite
    const quote = await getChangeQuote(
      h.userId,
      {
        subscriptionId: h.subscriptionId,
        action: "addon_add",
        target: "extra_cases",
      },
      ctx,
    );
    await requestChange(
      h.userId,
      {
        body: {
          action: "addon_add",
          subscriptionId: h.subscriptionId,
          addonKey: "extra_cases",
          quote: { hash: quote.quoteHash, issuedAt: quote.quote.issuedAt },
          consent: { accepted: true, termsVersion: SUBSCRIPTION_TERMS_VERSION },
        },
        idempotencyKey: nextKey("emi-add"),
      },
      ctx,
    );
    await jobAtNow(h.subscriptionId, NOW_RENEW);
    expect(await transitionOf(proposal.transitionId)).toMatchObject({
      status: "expired",
      expireReason: "consent_stale",
    });
    const renewal = await prisma.saasCharge.findFirstOrThrow({
      where: { subscriptionId: h.subscriptionId, status: "open" },
    });
    // renovação na versão anterior, com o complemento que o cliente contratou
    expect(renewal).toMatchObject({
      offerVersionId: versions.t1,
      amountCents: 1500,
    });
  });

  it("aumento sem consentimento (o plano não exigia): bloqueia na emissão", async () => {
    await target("t9"); // mesmo pacote, complemento mais caro
    const h = await activeHolder("emi-aumento", "plus");
    const scheduled = await schedule(h.organizationId);
    expect(scheduled.status).toBe("scheduled"); // sem complemento: sem aumento
    const quote = await getChangeQuote(
      h.userId,
      {
        subscriptionId: h.subscriptionId,
        action: "addon_add",
        target: "extra_cases",
      },
      ctx,
    );
    await requestChange(
      h.userId,
      {
        body: {
          action: "addon_add",
          subscriptionId: h.subscriptionId,
          addonKey: "extra_cases",
          quote: { hash: quote.quoteHash, issuedAt: quote.quote.issuedAt },
          consent: { accepted: true, termsVersion: SUBSCRIPTION_TERMS_VERSION },
        },
        idempotencyKey: nextKey("emi-aum"),
      },
      ctx,
    );
    await jobAtNow(h.subscriptionId, NOW_RENEW);
    expect(await transitionOf(scheduled.transitionId)).toMatchObject({
      status: "expired",
      expireReason: "price_increase_without_consent",
    });
    expect(
      await prisma.saasCharge.findFirstOrThrow({
        where: { subscriptionId: h.subscriptionId, status: "open" },
      }),
    ).toMatchObject({ offerVersionId: versions.t1, amountCents: 1500 });
  });

  it("proposta sem aceite na emissão: segue na versão anterior e não vira cobrança de destino", async () => {
    await target("t3");
    const h = await activeHolder("emi-sem-aceite", "plus");
    const proposal = await schedule(h.organizationId);
    expect(proposal.status).toBe("proposed");
    await jobAtNow(h.subscriptionId, NOW_RENEW);
    const renewal = await prisma.saasCharge.findFirstOrThrow({
      where: { subscriptionId: h.subscriptionId, status: "open" },
    });
    expect(renewal).toMatchObject({
      offerVersionId: versions.t1,
      amountCents: 1000,
    });
    expect((await transitionOf(proposal.transitionId)).chargeId).toBeNull();
    // e o aceite tardio não ressuscita a proposta: o período já foi cobrado
    await expect(
      acceptTransitionConsent(
        h.userId,
        {
          transitionId: proposal.transitionId,
          quote: { hash: proposal.quoteHash },
          consent: { accepted: true, termsVersion: SUBSCRIPTION_TERMS_VERSION },
        },
        { ...ctx, now: NOW_RENEW },
      ),
    ).rejects.toMatchObject({
      code: expect.stringMatching(/TRANSITION_(STALE|BLOCKED)/),
    });
  });

  it("preço maior com aceite válido: a cobrança de destino sai no valor consentido e a virada acontece", async () => {
    await target("t3");
    const h = await activeHolder("emi-consentido", "plus");
    const proposal = await schedule(h.organizationId);
    await acceptTransitionConsent(
      h.userId,
      {
        transitionId: proposal.transitionId,
        quote: { hash: proposal.quoteHash },
        consent: { accepted: true, termsVersion: SUBSCRIPTION_TERMS_VERSION },
      },
      ctx,
    );
    await jobAtNow(h.subscriptionId, NOW_RENEW);
    const t = await transitionOf(proposal.transitionId);
    const charge = await prisma.saasCharge.findUniqueOrThrow({
      where: { id: t.chargeId! },
    });
    expect(charge).toMatchObject({
      offerVersionId: versions.t3,
      amountCents: 1200,
    });
    await pay(h, NOW_RENEW);
    await jobAtNow(h.subscriptionId, new Date(PERIOD_END.getTime() + 3600_000));
    expect(await subOf(h.subscriptionId)).toMatchObject({
      offerVersionId: versions.t3,
    });
    expect((await transitionOf(t.id)).status).toBe("applied");
    // o consentimento histórico continua exatamente o mesmo
    expect(await transitionOf(t.id)).toMatchObject({
      consentUserId: h.userId,
      consentQuoteHash: proposal.quoteHash,
    });
  });
});

describe("direitos entre versões (D2, D25, complementos)", () => {
  it("complemento pago é preservado entre versões e os direitos não se somam", async () => {
    await target("t2");
    const h = await activeHolder("dir-addon", "plus");
    const quote = await getChangeQuote(
      h.userId,
      {
        subscriptionId: h.subscriptionId,
        action: "addon_add",
        target: "extra_cases",
      },
      ctx,
    );
    await requestChange(
      h.userId,
      {
        body: {
          action: "addon_add",
          subscriptionId: h.subscriptionId,
          addonKey: "extra_cases",
          quote: { hash: quote.quoteHash, issuedAt: quote.quote.issuedAt },
          consent: { accepted: true, termsVersion: SUBSCRIPTION_TERMS_VERSION },
        },
        idempotencyKey: nextKey("dir-add"),
      },
      ctx,
    );
    // contratar o complemento é do período 2; a transição entra no período 3
    await jobAtNow(h.subscriptionId, NOW_RENEW);
    await pay(h, NOW_RENEW);
    expect(await openCasesAt(h.organizationId, AFTER_START)).toBe(150); // t1: 100+50
    const second = await schedule(h.organizationId, { now: AFTER_START });
    expect(second.status).toBe("scheduled");
    const periodEnd2 = new Date("2032-03-10T03:00:00.000Z");
    await jobAtNow(h.subscriptionId, new Date("2032-03-05T12:00:00.000Z"));
    await pay(h, new Date("2032-03-05T12:00:00.000Z"));
    // antes de periodEnd2: ainda a versão antiga (100 + 50)
    expect(
      await openCasesAt(h.organizationId, new Date("2032-03-05T12:00:00.000Z")),
    ).toBe(150);
    // a partir dele: o limite de t2 (80) + o complemento (50), sem somar as duas versões
    expect(await openCasesAt(h.organizationId, periodEnd2)).toBe(130);
    await jobAtNow(h.subscriptionId, new Date(periodEnd2.getTime() + 3600_000));
    expect((await subOf(h.subscriptionId)).offerVersionId).toBe(versions.t2);
    const addon = await prisma.saasSubscriptionAddon.findFirstOrThrow({
      where: { subscriptionId: h.subscriptionId, addonKey: "extra_cases" },
    });
    // a linha do complemento segue na versão em que nasceu e o direito continua
    expect(addon).toMatchObject({
      status: "active",
      offerVersionId: versions.t1,
    });
    expect(
      await openCasesAt(
        h.organizationId,
        new Date(periodEnd2.getTime() + 3600_000),
      ),
    ).toBe(130);
  });

  it("módulo removido fica em leitura e exportação; a promoção não reabre", async () => {
    await target("t10"); // Premium sem erp.premium_only
    const h = await activeHolder("dir-d2", "premium");
    const scheduled = await schedule(h.organizationId);
    expect(scheduled.status).toBe("scheduled");
    expect((await transitionOf(scheduled.transitionId)).plan).toMatchObject({
      legacyModules: ["erp.premium_only"],
    });
    await jobAtNow(h.subscriptionId, NOW_RENEW);
    await pay(h, NOW_RENEW);
    // antes da vigência o módulo ainda opera
    expect(
      moduleByKey(
        await rightsOf(h.organizationId, NOW_RENEW),
        "erp.premium_only",
      )?.access,
    ).toBe("operate");
    // a partir do periodStart: leitura e exportação, sem criar; nada apagado
    for (const at of [PERIOD_END, new Date(PERIOD_END.getTime() + 3600_000)]) {
      const rights = await rightsOf(h.organizationId, at);
      const legacy = moduleByKey(rights, "erp.premium_only");
      expect(legacy).toMatchObject({
        access: "read_export",
        canRead: true,
        canExport: true,
        canCreate: false,
      });
      // D25: a promoção do cadastro não reabre na versão nova
      expect(rights.promotionApplies).toBe(false);
      expect(moduleByKey(rights, "erp.processos")?.limits.openCases).toBe(100);
      if (at > PERIOD_END) {
        // persistido: o mesmo resultado
        await jobAtNow(h.subscriptionId, at);
        expect((await subOf(h.subscriptionId)).offerVersionId).toBe(
          versions.t10,
        );
      }
    }
    const final = await rightsOf(
      h.organizationId,
      new Date(PERIOD_END.getTime() + 2 * 3600_000),
    );
    expect(moduleByKey(final, "erp.premium_only")?.access).toBe("read_export");
    expect(final.promotionApplies).toBe(false);
  });

  it("assinatura histórica ou de outra organização não vira direito pela cobertura", async () => {
    await target("t2");
    const a = await issued("dir-iso-a", "t2");
    const b = await activeHolder("dir-iso-b", "plus");
    await pay(a, NOW_RENEW);
    // a organização B não recebe a versão de A, em nenhum instante
    for (const at of [NOW_RENEW, PERIOD_END, AFTER_START]) {
      expect(await openCasesAt(b.organizationId, at)).toBe(100);
    }
    expect(await bindingOf(b.organizationId)).toBe(versions.t1);
  });
});

describe("Free: caminho explícito e protegido, sem cobrança", () => {
  it("só Master com 2FA aplica; repetir é idempotente; nenhuma cobrança nasce", async () => {
    await target("t2");
    const free = await holder("free-aplica");
    const chargesBefore = await prisma.saasCharge.count();
    const scheduled = await schedule(free.organizationId, {
      now: new Date(NOW0.getTime() + 100 * DAY),
    });
    expect(scheduled).toMatchObject({
      status: "scheduled",
      effectiveKind: "immediate",
    });
    const later = new Date(NOW0.getTime() + 100 * DAY);
    // ninguém aplica por SQL direto nem por outra conta
    await expect(
      prisma.saasVersionTransition.update({
        where: { id: scheduled.transitionId },
        data: { status: "applied", appliedAt: later },
      }),
    ).rejects.toThrow(/saas_transition_apply_binding/);
    const ordinary = await user("free-ordinario");
    await expect(
      applyFreeTransition(prisma, {
        transitionId: scheduled.transitionId,
        actorUserId: ordinary,
        now: later,
      }),
    ).rejects.toMatchObject({ code: "TRANSITION_FORBIDDEN" });
    expect(await bindingOf(free.organizationId)).toBe(versions.t1);

    const applied = await applyFreeTransition(prisma, {
      transitionId: scheduled.transitionId,
      actorUserId: masterId,
      now: later,
    });
    expect(applied).toMatchObject({ applied: true, replay: false });
    expect(await bindingOf(free.organizationId)).toBe(versions.t2);
    expect((await transitionOf(scheduled.transitionId)).status).toBe("applied");
    await expect(
      applyFreeTransition(prisma, {
        transitionId: scheduled.transitionId,
        actorUserId: masterId,
        now: later,
      }),
    ).resolves.toMatchObject({ replay: true });
    expect(await prisma.saasCharge.count()).toBe(chargesBefore);
    expect(await openCasesAt(free.organizationId, later)).toBeDefined();
  });

  it("Free × criação de assinatura: nunca fica assinatura e vínculo em versões diferentes", async () => {
    await target("t2");
    for (let round = 0; round < 3; round += 1) {
      const free = await holder(`free-corrida-${round}`);
      const later = new Date(NOW0.getTime() + 100 * DAY);
      const scheduled = await schedule(free.organizationId, { now: later });
      const quoted = await getQuote(
        free.userId,
        { productKey: KEY, packageCode: "plus", billingCycle: "monthly" },
        { ...ctx, now: later },
      ).catch(() => null);
      const run: Array<() => Promise<unknown>> = [
        () =>
          applyFreeTransition(prisma, {
            transitionId: scheduled.transitionId,
            actorUserId: masterId,
            now: later,
          }),
        async () => {
          if (!quoted) return;
          await subscribe(
            free.userId,
            {
              body: {
                productKey: KEY,
                packageCode: "plus",
                billingCycle: "monthly",
                quote: {
                  hash: quoted.quoteHash,
                  issuedAt: quoted.quote.issuedAt,
                },
                consent: {
                  accepted: true,
                  termsVersion: SUBSCRIPTION_TERMS_VERSION,
                },
              },
              idempotencyKey: nextKey("free-sub"),
            },
            { ...ctx, now: later },
          );
        },
      ];
      if (round % 2 === 1) run.reverse();
      await Promise.allSettled(run.map((fn) => fn()));
      const binding = await bindingOf(free.organizationId);
      const subs = await prisma.saasSubscription.findMany({
        where: { organizationId: free.organizationId },
      });
      for (const sub of subs) expect(sub.offerVersionId).toBe(binding);
      expect(["applied", "expired", "scheduled"]).toContain(
        (await transitionOf(scheduled.transitionId)).status,
      );
    }
  });
});

describe("cancelamento, estorno e mudanças depois da emissão", () => {
  it("depois da cobrança de destino emitida, cancelar é recusado (serviço e banco) e a 015.5 fica travada", async () => {
    const h = await issued("pos-emissao", "t2");
    await expect(
      cancelTransition(prisma, {
        transitionId: h.scheduled.transitionId,
        actorUserId: masterId,
        reason: "Tentativa depois da emissão",
        requestKey: nextKey("can-emi"),
        now: NOW_RENEW,
      }),
    ).rejects.toMatchObject({ code: "TRANSITION_CHARGE_ISSUED" });
    await expect(
      prisma.saasVersionTransition.update({
        where: { id: h.scheduled.transitionId },
        data: {
          status: "cancelled",
          cancelledAt: NOW_RENEW,
          cancelledByUserId: masterId,
          cancelReason: "Tentativa direta no banco",
          cancelKey: nextKey("can-sql"),
        },
      }),
    ).rejects.toThrow(/saas_transition_charge_issued/);
    // mudar plano ou complemento durante a troca é recusado
    await expect(
      getChangeQuote(
        h.userId,
        {
          subscriptionId: h.subscriptionId,
          action: "plan_change",
          target: "premium",
        },
        ctx,
      ),
    ).rejects.toMatchObject({ code: "CHANGE_LOCKED" });
    // a associação da cobrança é única e imutável
    await expect(
      prisma.saasVersionTransition.update({
        where: { id: h.scheduled.transitionId },
        data: { chargeId: null, issuedAt: null },
      }),
    ).rejects.toThrow(/saas_transition_frozen/);
  });

  it("cancelar × emitir em paralelo: nunca cancelada com cobrança de destino", async () => {
    await target("t2");
    for (let round = 0; round < 3; round += 1) {
      const h = await activeHolder(`cancel-corrida-${round}`, "plus");
      const s = await schedule(h.organizationId);
      const run: Array<() => Promise<unknown>> = [
        () => jobAtNow(h.subscriptionId, NOW_RENEW),
        () =>
          cancelTransition(prisma, {
            transitionId: s.transitionId,
            actorUserId: masterId,
            reason: "Cancelamento concorrente",
            requestKey: nextKey("can-race"),
            now: NOW_RENEW,
          }),
      ];
      if (round % 2 === 1) run.reverse();
      await Promise.allSettled(run.map((fn) => fn()));
      const t = await transitionOf(s.transitionId);
      const charges = await prisma.saasCharge.findMany({
        where: { subscriptionId: h.subscriptionId, status: "open" },
      });
      expect(charges).toHaveLength(1);
      if (t.status === "cancelled") {
        expect(t.chargeId).toBeNull();
        expect(charges[0].offerVersionId).toBe(versions.t1);
      } else {
        expect(t.chargeId).toBe(charges[0].id);
        expect(charges[0].offerVersionId).toBe(versions.t2);
      }
    }
  });

  it("chargeback da cobrança de destino antes da vigência encerra a transição; a versão nunca troca", async () => {
    const h = await issued("estorno-cedo", "t2");
    await pay(h, NOW_RENEW);
    const t = await transitionOf(h.scheduled.transitionId);
    const result = await prisma.$transaction((tx) =>
      applySubscriptionEvent(tx, {
        subscriptionId: h.subscriptionId,
        event: { type: "CHARGEBACK", chargeId: t.chargeId! },
        now: new Date("2032-02-06T12:00:00Z"),
        source: "admin",
        dedupKey: nextKey("cb-cedo"),
      }),
    );
    expect(result.outcome).toBe("applied");
    expect(await transitionOf(t.id)).toMatchObject({
      status: "expired",
      expireReason: "charge_charged_back",
    });
    expect((await subOf(h.subscriptionId)).offerVersionId).toBe(versions.t1);
    expect(await bindingOf(h.organizationId)).toBe(versions.t1);
    // nenhum direito do destino em momento algum
    expect(await openCasesAt(h.organizationId, PERIOD_END)).not.toBe(80);
  });

  it("depois de aplicada, estorno não desfaz a versão (segue o fluxo da assinatura)", async () => {
    const h = await issued("estorno-tarde", "t2");
    await pay(h, NOW_RENEW);
    await jobAtNow(h.subscriptionId, new Date(PERIOD_END.getTime() + 3600_000));
    expect((await transitionOf(h.scheduled.transitionId)).status).toBe(
      "applied",
    );
    await prisma.$transaction((tx) =>
      applySubscriptionEvent(tx, {
        subscriptionId: h.subscriptionId,
        event: { type: "REFUND_CONFIRMED" },
        now: new Date(PERIOD_END.getTime() + 2 * 3600_000),
        source: "admin",
        dedupKey: nextKey("rf-tarde"),
      }),
    );
    expect((await transitionOf(h.scheduled.transitionId)).status).toBe(
      "applied",
    );
    expect(await bindingOf(h.organizationId)).toBe(versions.t2);
  });

  it("depois da aplicação, a 015.5 volta a funcionar na versão nova", async () => {
    const h = await issued("pos-aplicada", "t2");
    await pay(h, NOW_RENEW);
    const at = new Date(PERIOD_END.getTime() + 3600_000);
    await jobAtNow(h.subscriptionId, at); // persiste a virada antes de cotar
    const quote = await getChangeQuote(
      h.userId,
      {
        subscriptionId: h.subscriptionId,
        action: "addon_add",
        target: "extra_cases",
      },
      { ...ctx, now: at },
    );
    await requestChange(
      h.userId,
      {
        body: {
          action: "addon_add",
          subscriptionId: h.subscriptionId,
          addonKey: "extra_cases",
          quote: { hash: quote.quoteHash, issuedAt: quote.quote.issuedAt },
          consent: { accepted: true, termsVersion: SUBSCRIPTION_TERMS_VERSION },
        },
        idempotencyKey: nextKey("pos-add"),
      },
      { ...ctx, now: at },
    );
    expect((await subOf(h.subscriptionId)).offerVersionId).toBe(versions.t2);
    expect(
      await prisma.saasSubscriptionAddon.findFirstOrThrow({
        where: { subscriptionId: h.subscriptionId },
      }),
    ).toMatchObject({ status: "scheduled", offerVersionId: versions.t2 });
  });
});

describe("SQL direto não força versão nem estado", () => {
  it("troca de versão sem transição, sem pagamento ou fora de ordem é recusada pelo banco", async () => {
    const h = await issued("sql-forca", "t2");
    const t = await transitionOf(h.scheduled.transitionId);
    // assinatura: sem cobrança de destino paga
    await expect(
      prisma.saasSubscription.update({
        where: { id: h.subscriptionId },
        data: { offerVersionId: versions.t2 },
      }),
    ).rejects.toThrow(/saas_subscription_version_frozen/);
    // vínculo: sem a assinatura já no destino
    await expect(
      prisma.saasOrganizationProduct.update({
        where: {
          organizationId_productId: {
            organizationId: h.organizationId,
            productId,
          },
        },
        data: { offerVersionId: versions.t2 },
      }),
    ).rejects.toThrow(/saas_binding_version_frozen/);
    // transição: aplicar sem vínculo/pagamento
    await expect(
      prisma.saasVersionTransition.update({
        where: { id: t.id },
        data: { status: "applied", appliedAt: PERIOD_END },
      }),
    ).rejects.toThrow(/saas_transition_apply_binding/);
    // cobrança de destino fora de uma transição que a explique
    const sub = await subOf(h.subscriptionId);
    await expect(
      prisma.saasCharge.create({
        data: {
          subscriptionId: h.subscriptionId,
          offerVersionId: versions.t2,
          organizationId: h.organizationId,
          packageCode: "plus",
          billingCycle: "monthly",
          periodStart: new Date(PERIOD_END.getTime() + 40 * DAY),
          periodEnd: new Date(PERIOD_END.getTime() + 70 * DAY),
          dueAt: PERIOD_END,
          amountCents: 1000,
          lines: [
            { code: "plus.monthly", description: "x", amountCents: 1000 },
          ],
        },
      }),
    ).rejects.toThrow(/saas_charge_version_mismatch/);
    // e a cobrança na versão ANTIGA do período da vigência, com transição agendada
    expect(sub.offerVersionId).toBe(versions.t1);
    // vínculo e assinatura divergentes não passam do commit
    await pay(h, NOW_RENEW);
    await expect(
      prisma.$transaction(async (tx) => {
        await tx.saasSubscription.update({
          where: { id: h.subscriptionId },
          data: { offerVersionId: versions.t2 },
        });
        // a conferência é deferida: no commit, ou já, se pedida
        await tx.$executeRaw`SET CONSTRAINTS ALL IMMEDIATE`;
      }),
    ).rejects.toThrow(/saas_version_divergence/);
    expect((await subOf(h.subscriptionId)).offerVersionId).toBe(versions.t1);
  });

  it("cobrança na versão antiga para o período da vigência é recusada enquanto a transição está agendada", async () => {
    await target("t2");
    const h = await activeHolder("sql-pendente", "plus");
    const s = await schedule(h.organizationId);
    expect(s.status).toBe("scheduled");
    await expect(
      prisma.saasCharge.create({
        data: {
          subscriptionId: h.subscriptionId,
          offerVersionId: versions.t1,
          organizationId: h.organizationId,
          packageCode: "plus",
          billingCycle: "monthly",
          periodStart: PERIOD_END,
          periodEnd: new Date("2032-03-10T03:00:00.000Z"),
          dueAt: PERIOD_END,
          amountCents: 1000,
          lines: [
            { code: "plus.monthly", description: "x", amountCents: 1000 },
          ],
        },
      }),
    ).rejects.toThrow(/saas_charge_transition_pending/);
  });

  it("status sem motivo é recusado (cancelada ou vencida)", async () => {
    await target("t3");
    const h = await activeHolder("sql-motivo", "plus");
    const proposal = await schedule(h.organizationId);
    await expect(
      prisma.saasVersionTransition.update({
        where: { id: proposal.transitionId },
        data: {
          status: "cancelled",
          cancelledAt: NOW0,
          cancelledByUserId: masterId,
        },
      }),
    ).rejects.toThrow();
  });
});

describe("pagamento duplicado e conciliação não duplicam a virada", () => {
  it("duas confirmações do mesmo pagamento: uma cobrança paga, uma aplicação", async () => {
    const h = await issued("pag-duplo", "t2");
    const t = await transitionOf(h.scheduled.transitionId);
    const charge = await prisma.saasCharge.findUniqueOrThrow({
      where: { id: t.chargeId! },
    });
    const at = new Date(PERIOD_END.getTime() + 3600_000);
    // tentativa aprovada para a cobrança de destino (evidência)
    await pay(h, NOW_RENEW);
    const replays = await Promise.allSettled(
      [0, 1, 2].map((i) =>
        prisma.$transaction((tx) =>
          applySubscriptionEvent(tx, {
            subscriptionId: h.subscriptionId,
            event: {
              type: "PAYMENT_CONFIRMED",
              chargeId: charge.id,
              confirmedAmountCents: charge.amountCents,
              confirmedCurrency: "BRL",
            },
            now: at,
            source: i === 0 ? "provider_webhook" : "admin",
            dedupKey: nextKey(`dup-${i}`),
          }),
        ),
      ),
    );
    for (const r of replays) expect(r.status).toBe("fulfilled");
    await jobAtNow(h.subscriptionId, at);
    expect(
      await prisma.saasBillingEvent.count({
        where: { dedupKey: `transition-applied:${t.id}` },
      }),
    ).toBe(1);
    expect(
      await prisma.saasCharge.count({
        where: { subscriptionId: h.subscriptionId, status: "paid" },
      }),
    ).toBe(2);
    expect((await subOf(h.subscriptionId)).offerVersionId).toBe(versions.t2);
  });

  it("transição com cobrança de destino aberta não pode ser encerrada na mão", async () => {
    const h = await issued("pag-sem-explicar", "t2");
    const t = await transitionOf(h.scheduled.transitionId);
    // a transição é encerrada na mão enquanto a cobrança está aberta: o banco recusa
    await expect(
      prisma.saasVersionTransition.update({
        where: { id: t.id },
        data: {
          status: "expired",
          expiredAt: NOW_RENEW,
          expireReason: "manual_teste",
        },
      }),
    ).rejects.toThrow(/saas_transition_not_expirable/);
    expect((await transitionOf(t.id)).status).toBe("scheduled");
  });
});

describe("B1 nas transições: agendar e aplicar rejeitam a violação deferida", () => {
  it("agendamento: rejeita, nada persiste, e depois passa", async () => {
    await target("t2");
    const h = await activeHolder("b1-agenda", "plus");
    await forceViolation(prisma, h.organizationId, "deferred");
    await expect(schedule(h.organizationId)).rejects.toThrow(
      /saas_forced_violation_probe/,
    );
    expect(
      await prisma.saasVersionTransition.count({
        where: { organizationId: h.organizationId },
      }),
    ).toBe(0);
    await releaseViolation(prisma, h.organizationId, "deferred");
    expect((await schedule(h.organizationId)).status).toBe("scheduled");
  });

  it("aplicação: o job registra a falha, nada troca, e a repetição aplica uma vez", async () => {
    const h = await issued("b1-aplica", "t2");
    await pay(h, NOW_RENEW);
    const at = new Date(PERIOD_END.getTime() + 3600_000);
    await forceViolation(prisma, h.organizationId, "deferred");
    const failed = await jobAtNow(h.subscriptionId, at);
    expect(failed.failures).toHaveLength(1);
    expect(failed.processed).toBe(0);
    expect((await subOf(h.subscriptionId)).offerVersionId).toBe(versions.t1);
    expect(await bindingOf(h.organizationId)).toBe(versions.t1);
    expect((await transitionOf(h.scheduled.transitionId)).status).toBe(
      "scheduled",
    );
    expect(
      await prisma.saasBillingEvent.count({
        where: { dedupKey: `transition-applied:${h.scheduled.transitionId}` },
      }),
    ).toBe(0);
    await expect(
      settleDueTransition(prisma, {
        subscriptionId: h.subscriptionId,
        organizationId: h.organizationId,
        now: at,
        source: "customer",
      }),
    ).rejects.toThrow(/saas_forced_violation_probe/);
    await releaseViolation(prisma, h.organizationId, "deferred");
    const ok = await jobAtNow(h.subscriptionId, at);
    expect(ok.failures).toEqual([]);
    expect((await subOf(h.subscriptionId)).offerVersionId).toBe(versions.t2);
    expect(
      await prisma.saasBillingEvent.count({
        where: { dedupKey: `transition-applied:${h.scheduled.transitionId}` },
      }),
    ).toBe(1);
  });
});

describe("CHANGE_LOCKED: a vigência vencida e paga é aplicada sob lock antes da cotação", () => {
  it("cotar depois do periodStart aplica a troca (sem job), com a versão nova", async () => {
    const h = await issued("lock-aplica", "t2");
    await pay(h, NOW_RENEW);
    // antes da vigência a trava continua
    await expect(
      getChangeQuote(
        h.userId,
        {
          subscriptionId: h.subscriptionId,
          action: "addon_add",
          target: "extra_cases",
        },
        { ...ctx, now: NOW_RENEW },
      ),
    ).rejects.toMatchObject({ code: "CHANGE_LOCKED" });
    expect((await subOf(h.subscriptionId)).offerVersionId).toBe(versions.t1);

    const at = new Date(PERIOD_END.getTime() + 3600_000);
    const charges = await prisma.saasCharge.count();
    const quote = await getChangeQuote(
      h.userId,
      {
        subscriptionId: h.subscriptionId,
        action: "addon_add",
        target: "extra_cases",
      },
      { ...ctx, now: at },
    );
    expect(quote.quote.target).toBe("extra_cases");
    expect((await subOf(h.subscriptionId)).offerVersionId).toBe(versions.t2);
    expect(await bindingOf(h.organizationId)).toBe(versions.t2);
    expect((await transitionOf(h.scheduled.transitionId)).status).toBe(
      "applied",
    );
    // não criou cobrança nenhuma
    expect(await prisma.saasCharge.count()).toBe(charges);
  });

  it("sem pagamento da cobrança de destino, ou fora de assinatura ativa, nada é aplicado", async () => {
    const h = await issued("lock-nao-paga", "t2");
    await pay(h, NOW_RENEW, "rejected");
    const at = new Date(PERIOD_END.getTime() + 3600_000);
    await expect(
      getChangeQuote(
        h.userId,
        {
          subscriptionId: h.subscriptionId,
          action: "addon_add",
          target: "extra_cases",
        },
        { ...ctx, now: at },
      ),
    ).rejects.toBeDefined();
    expect((await subOf(h.subscriptionId)).offerVersionId).toBe(versions.t1);
    expect((await transitionOf(h.scheduled.transitionId)).status).toBe(
      "scheduled",
    );

    // outra organização não alcança a assinatura
    const other = await activeHolder("lock-intruso", "plus");
    await expect(
      settleDueTransition(prisma, {
        subscriptionId: h.subscriptionId,
        organizationId: other.organizationId,
        now: at,
        source: "customer",
      }),
    ).resolves.toBe(false);

    // assinatura em atraso: o job a leva a past_due e o aplicador não troca nada
    await jobAtNow(h.subscriptionId, new Date("2032-02-11T12:00:00Z"));
    expect(await subOf(h.subscriptionId)).toMatchObject({
      status: "past_due",
      offerVersionId: versions.t1,
    });
    await expect(
      settleDueTransition(prisma, {
        subscriptionId: h.subscriptionId,
        organizationId: h.organizationId,
        now: new Date("2032-02-11T12:00:00Z"),
        source: "customer",
      }),
    ).resolves.toBe(false);
  });
});

describe("falha controlada na emissão da renovação (SAVEPOINT)", () => {
  it("a renovação sai na versão anterior e a pendência guarda só a causa segura", async () => {
    await target("t2");
    const h = await activeHolder("sp-falha", "plus");
    const scheduled = await schedule(h.organizationId);
    // a cobrança na versão de destino violará uma regra do banco, de verdade
    await forceViolation(prisma, h.organizationId, "charge_dest", versions.t2);
    const run = await jobAtNow(h.subscriptionId, NOW_RENEW);
    expect(run.failures).toEqual([]);
    expect(run.renewalCharges).toBe(1);

    const t = await transitionOf(scheduled.transitionId);
    expect(t).toMatchObject({ status: "expired", chargeId: null });
    expect(t.expireReason).toBe("issue_failed:saas_forced_violation_probe");
    const renewal = await prisma.saasCharge.findFirstOrThrow({
      where: { subscriptionId: h.subscriptionId, status: "open" },
    });
    expect(renewal).toMatchObject({
      offerVersionId: versions.t1,
      amountCents: 1000,
    });
    expect((await subOf(h.subscriptionId)).offerVersionId).toBe(versions.t1);

    const recon = await prisma.saasReconciliationItem.findFirstOrThrow({
      where: { dedupKey: `recon:transition_invalidated:${t.id}` },
    });
    expect(recon.kind).toBe("transition_invalidated");
    expect(recon.detail).toMatchObject({
      reason: "issue_failed:saas_forced_violation_probe",
      cause: {
        kind: "database",
        guard: "saas_forced_violation_probe",
      },
    });
    const event = await prisma.saasBillingEvent.findUniqueOrThrow({
      where: { dedupKey: `transition-expired:${t.id}` },
    });
    for (const text of [
      JSON.stringify(recon.detail),
      JSON.stringify(event.safeFields),
    ]) {
      expect(text).not.toMatch(
        /INSERT|SELECT|UPDATE|prisma|\\n\s+at |stack|invocation/i,
      );
      expect(text.length).toBeLessThan(600);
    }
    await releaseViolation(prisma, h.organizationId, "charge_dest");
  });
});

describe("causa segura (unidade)", () => {
  it("só sai código e regra; mensagem, SQL e pilha nunca", () => {
    const prismaLike = Object.assign(
      new Error(
        'Invalid `prisma.saasCharge.create()` invocation: INSERT INTO "SaasCharge" … ERROR: saas_charge_price_mismatch senha=abc',
      ),
      { code: "P2010", meta: { code: "23514" } },
    );
    expect(safeCause(prismaLike)).toEqual({
      kind: "database",
      code: "P2010/23514",
      guard: "saas_charge_price_mismatch",
    });
    expect(JSON.stringify(safeCause(prismaLike))).not.toMatch(
      /senha|INSERT|prisma/i,
    );
    expect(safeCause(new SaasBillingError("PRICING_ABSENT", "x"))).toEqual({
      kind: "billing",
      code: "PRICING_ABSENT",
    });
    expect(safeCause(new Error("segredo: token=xyz"))).toEqual({
      kind: "unknown",
      code: "unknown",
    });
    expect(safeCause("texto")).toEqual({ kind: "unknown", code: "unknown" });
  });
});

describe("autoria, banco direto e isolamento", () => {
  it("só Master humano, ativo e com 2FA agenda ou cancela; o banco confere de novo", async () => {
    await target("t2");
    const h = await activeHolder("autoria");
    const ordinary = await user("comum");
    const noTwoFactor = await createTestMasterAdmin(prisma, `${RUN}-s2fa`, {
      twoFactor: false,
    });
    const ai = await createTestMasterAdmin(prisma, `${RUN}-ia`, { kind: "AI" });
    userIds.push(noTwoFactor, ai);
    for (const actor of [ordinary, noTwoFactor, ai, "usuario-inexistente"]) {
      await expect(schedule(h.organizationId, { actor })).rejects.toMatchObject(
        {
          code: "TRANSITION_FORBIDDEN",
        },
      );
    }
    expect(
      describeBillingError(
        await schedule(h.organizationId, { actor: ordinary }).catch(
          (e: unknown) => e,
        ),
      ),
    ).toMatchObject({ status: 403 });
    // direto no banco
    const base = {
      organizationId: h.organizationId,
      productId,
      subscriptionId: h.subscriptionId,
      fromVersionId: versions.t1,
      toVersionId: versions.t2,
      status: "scheduled" as const,
      effectiveKind: "next_period",
      effectiveAt: PERIOD_END,
      plan: {},
      quoteHash: "d".repeat(64),
      requiresConsent: false,
      reason: "Tentativa direta no banco",
      requestedAt: NOW0,
    };
    await expect(
      prisma.saasVersionTransition.create({
        data: { ...base, actorUserId: ordinary, idempotencyKey: nextKey("s1") },
      }),
    ).rejects.toThrow(/saas_transition_actor_not_authorized/);
    // origem diferente do vínculo, alvo não liberado, aplicado
    await expect(
      prisma.saasVersionTransition.create({
        data: {
          ...base,
          actorUserId: masterId,
          fromVersionId: versions.t3,
          idempotencyKey: nextKey("s2"),
        },
      }),
    ).rejects.toThrow(/saas_transition_from_mismatch/);
    await expect(
      prisma.saasVersionTransition.create({
        data: {
          ...base,
          actorUserId: masterId,
          toVersionId: versions.t3,
          idempotencyKey: nextKey("s3"),
        },
      }),
    ).rejects.toThrow(/saas_transition_target_not_released/);
    await expect(
      prisma.saasVersionTransition.create({
        data: {
          ...base,
          actorUserId: masterId,
          effectiveKind: "immediate",
          effectiveAt: null,
          idempotencyKey: nextKey("s4"),
        },
      }),
    ).rejects.toThrow(/saas_transition_effective_mismatch/);
    await expect(
      prisma.saasVersionTransition.create({
        data: {
          ...base,
          actorUserId: masterId,
          status: "applied",
          appliedAt: NOW0,
          idempotencyKey: nextKey("s5"),
        },
      }),
    ).rejects.toThrow(/saas_transition_must_start_open|check/i);

    // ninguém aplica: nem o Master direto no banco
    const row = await schedule(h.organizationId);
    await expect(
      prisma.saasVersionTransition.update({
        where: { id: row.transitionId },
        data: { status: "applied", appliedAt: NOW0 },
      }),
    ).rejects.toThrow(
      /saas_transition_apply_binding|saas_transition_apply_payment/,
    );
    await expect(
      prisma.saasVersionTransition.update({
        where: { id: row.transitionId },
        data: { toVersionId: versions.t3 },
      }),
    ).rejects.toThrow(/saas_transition_frozen/);
    await expect(
      prisma.saasVersionTransition.update({
        where: { id: row.transitionId },
        data: { plan: { alterado: true } },
      }),
    ).rejects.toThrow(/saas_transition_frozen/);
    await expect(
      prisma.$executeRawUnsafe(
        `DELETE FROM "SaasVersionTransition" WHERE "id" = $1`,
        row.transitionId,
      ),
    ).rejects.toThrow(/saas_ledger_immutable/);
    await expect(
      prisma.$executeRawUnsafe(
        `TRUNCATE TABLE "SaasVersionTransition" CASCADE`,
      ),
    ).rejects.toThrow(/saas_ledger_immutable/);
  });

  it("toda versão trocada tem uma transição aplicada; assinatura e vínculo coerentes; agência intacta", async () => {
    for (const organizationId of organizationIds) {
      const binding = await prisma.saasOrganizationProduct.findFirst({
        where: { organizationId, productId },
      });
      if (!binding) continue;
      const applied = await prisma.saasVersionTransition.findMany({
        where: { organizationId, productId, status: "applied" },
        orderBy: { appliedAt: "asc" },
      });
      if (binding.offerVersionId !== versions.t1) {
        // só se chega a outra versão por transição aplicada
        expect(applied.length).toBeGreaterThan(0);
        expect(applied[applied.length - 1].toVersionId).toBe(
          binding.offerVersionId,
        );
      }
      for (const sub of await prisma.saasSubscription.findMany({
        where: {
          organizationId,
          productId,
          status: { notIn: ["ended", "refunded", "abandoned"] },
        },
      })) {
        expect(sub.offerVersionId).toBe(binding.offerVersionId);
      }
    }
    // toda cobrança em versão diferente da assinatura tem transição que a explica
    const unexplained = await prisma.saasCharge.findMany({
      where: { subscription: { productId } },
      include: { subscription: true, versionTransition: true },
    });
    for (const charge of unexplained) {
      if (charge.offerVersionId === charge.subscription.offerVersionId)
        continue;
      // ou é a cobrança de destino de uma transição, ou é de uma versão que a
      // assinatura deixou por uma transição aplicada
      const left = await prisma.saasVersionTransition.count({
        where: {
          subscriptionId: charge.subscriptionId,
          status: "applied",
          fromVersionId: charge.offerVersionId,
        },
      });
      expect(
        charge.versionTransition?.toVersionId === charge.offerVersionId ||
          left > 0,
      ).toBe(true);
    }
    expect(await prisma.invoice.count()).toBe(invoicesBefore);
    expect(await prisma.payment.count()).toBe(paymentsBefore);
    expect(await prisma.tenant.count()).toBe(tenantsBefore);
    void moduleByKey;
  });
});
