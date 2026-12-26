/**
 * Feature-078 — convênios de ponta a ponta no servidor, em Postgres de teste.
 * Teste com dias do convênio, adesão única por OAB/CPF, desconto na cotação,
 * na 1ª cobrança e nas renovações, aprovação e controle por cliente.
 *
 * node scripts/run-with-test-env.mjs npx vitest run Back_end/src/lib/saas-agreements/agreements.integration.test.ts --maxWorkers=1
 */

import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("@/auth", () => ({ auth: vi.fn() }));
vi.mock("@backend/lib/saas-legispro-bridge/after-provision", () => ({
  notifyLegisproAfterProvision: vi.fn(),
  syncLegisproForOrganization: vi.fn(),
}));
vi.mock("@backend/lib/automacoes/repository", async (importOriginal) => ({
  ...(await importOriginal<
    typeof import("@backend/lib/automacoes/repository")
  >()),
  triggerAutomationsByType: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("@backend/lib/tracking/crmPurchase", async (importOriginal) => ({
  ...(await importOriginal<
    typeof import("@backend/lib/tracking/crmPurchase")
  >()),
  sendMetaPurchaseForWonDeal: vi.fn().mockResolvedValue(undefined),
}));
const mail = vi.hoisted(() => ({ send: vi.fn().mockResolvedValue(true) }));
vi.mock("./mail", () => ({ sendAgreementMail: mail.send }));

import type { Prisma } from "@prisma/client";
import { prisma } from "@backend/lib/prisma";
import {
  insertModule,
  insertProduct,
  publishOfferVersion,
} from "@backend/lib/saas-catalog/repository";
import { releaseSignupVersion } from "@backend/lib/saas-catalog/release";
import { ERP_OFFER_DRAFT_V1 } from "@backend/lib/saas-catalog/draft-catalog";
import { AuthorizedOrganizationScope } from "@backend/lib/saas-catalog/scope";
import { previewChargeAdjustments } from "@backend/lib/saas-billing/adjustments";
import {
  approvePayment,
  createTestMasterAdmin,
  enableLedgerCleanup,
} from "@backend/lib/saas-billing/ledger-test-support";
import {
  applySubscriptionEvent,
  createSubscriptionIntent,
  runSubscriptionJob,
} from "@backend/lib/saas-billing/repository";
import { getQuote } from "@backend/lib/saas-billing/self-service";
import {
  createCoupon,
  listCoupons,
  updateCoupon,
} from "@backend/lib/saas-coupons/repository";
import { provisionIdempotencyKey } from "@backend/lib/saas-signup/key";
import { completeFreeSignup } from "@backend/lib/saas-signup/provision";
import { requireTestDatabaseUrl } from "../../../../test/guard-database";
import {
  approveRedemption,
  checkRedemption,
  createAgreement,
  getAgreement,
  listAgreements,
  listRedemptions,
  rejectRedemption,
  setRedemptionBenefit,
  updateAgreement,
} from "./admin";
import { joinAgreementAtCheckout, loadAgreementOffer } from "./join";
import { agreementResults } from "./results";
import type { AgreementRule } from "./rules";
import { agreementCreateSchema } from "./validation";

requireTestDatabaseUrl();

const KEY = "erp_juridico";
const PREFIX = "t078";
const RUN = `${PREFIX}${Date.now()}`;
const DAY = 24 * 60 * 60 * 1000;
const ENV_KEYS = [
  "TRIAL_CLAIM_HMAC_SECRET",
  "TRIAL_CLAIM_HMAC_KEY_VERSION",
  "TRIAL_CLAIM_HMAC_SECRET_PREVIOUS",
] as const;
const savedEnv = Object.fromEntries(ENV_KEYS.map((k) => [k, process.env[k]]));
/** Mensal do Plus no catálogo de teste; 25% = 4725. */
const PLUS = 18900;
const PLUS_OFF = PLUS - 4725;

let productId = "";
let versionId = "";
let adminId = "";
const userIds: string[] = [];
const extraCouponIds: string[] = [];

function erpSnapshot(): Prisma.InputJsonValue {
  const { packages, promotion } = ERP_OFFER_DRAFT_V1;
  return JSON.parse(
    JSON.stringify({
      packages: {
        free: packages.free,
        plus: packages.plus,
        premium: packages.premium,
      },
      promotion: promotion
        ? { durationDays: promotion.durationDays, modules: promotion.modules }
        : null,
      pricing: {
        stage: "approved",
        currency: "BRL",
        packages: {
          free: { monthlyCents: 5990, yearlyCents: 65900 },
          plus: { monthlyCents: 18900, yearlyCents: 210000 },
          premium: { monthlyCents: 38900, yearlyCents: 445900 },
        },
      },
    }),
  );
}

async function purge() {
  if (!productId) return;
  const bindings = await prisma.saasOrganizationProduct.findMany({
    where: { productId },
    select: { organizationId: true },
  });
  const provisions = await prisma.saasProvision.findMany({
    where: { productId },
    select: { organizationId: true },
  });
  const organizationIds = [
    ...new Set([
      ...bindings.map((b) => b.organizationId),
      ...provisions.map((p) => p.organizationId),
    ]),
  ];
  const tenants = await prisma.saasOrganization.findMany({
    where: { id: { in: organizationIds }, tenantId: { not: null } },
    select: { tenantId: true },
  });
  const tenantIds = tenants.flatMap((t) => (t.tenantId ? [t.tenantId] : []));
  await prisma.$transaction(async (tx) => {
    await enableLedgerCleanup(tx);
    const agreements = await tx.saasPartnerAgreement.findMany({
      where: { productId },
      select: { couponId: true },
    });
    const couponIds = [
      ...extraCouponIds,
      ...agreements.flatMap((a) => (a.couponId ? [a.couponId] : [])),
    ];
    const subs = await tx.saasSubscription.findMany({
      where: { productId },
      select: { id: true },
    });
    const bySub = { subscriptionId: { in: subs.map((s) => s.id) } };
    await tx.saasPaymentAttempt.deleteMany({ where: bySub });
    await tx.saasBillingEvent.deleteMany({ where: bySub });
    await tx.saasCharge.deleteMany({ where: bySub });
    await tx.saasCouponRedemption.deleteMany({ where: bySub });
    await tx.saasSubscription.deleteMany({ where: { productId } });
    await tx.saasPartnerAgreementRedemption.deleteMany({
      where: { productId },
    });
    await tx.saasPartnerAgreement.deleteMany({ where: { productId } });
    await tx.saasCoupon.deleteMany({ where: { id: { in: couponIds } } });
    await tx.deal.deleteMany({
      where: { saasOrganizationId: { in: organizationIds } },
    });
    await tx.saasTrialClaim.deleteMany({ where: { productId } });
    await tx.saasTrialPolicy.deleteMany({ where: { productId } });
    await tx.saasOfferRelease.deleteMany({ where: { productId } });
    await tx.saasProvision.deleteMany({ where: { productId } });
    await tx.saasGrantEvent.deleteMany({ where: { productId } });
    await tx.saasPackageAssignment.deleteMany({ where: { productId } });
    await tx.saasPromotionGrant.deleteMany({ where: { productId } });
    await tx.saasOrganizationProduct.deleteMany({ where: { productId } });
    if (organizationIds.length > 0) {
      await tx.saasOrganization.deleteMany({
        where: { id: { in: organizationIds } },
      });
    }
    if (tenantIds.length > 0) {
      await tx.tenant.deleteMany({ where: { id: { in: tenantIds } } });
    }
    await tx.saasOfferVersion.deleteMany({ where: { productId } });
    await tx.saasModule.deleteMany({ where: { productId } });
    await tx.saasProduct.delete({ where: { id: productId } });
  });
}

let seq = 0;
const next = () => (seq += 1);
const REGRAS_OAB: AgreementRule[] = [
  { type: "trial", days: 30 },
  { type: "discount", discountType: "PERCENT", value: 25, months: 24 },
  { type: "oab", ufs: ["RS"] },
];
const discount = (months: number | null): AgreementRule => ({
  type: "discount",
  discountType: "PERCENT",
  value: 25,
  months,
});

async function convenio(
  options: Partial<{
    rules: AgreementRule[];
    approvalMode: "auto" | "discount_after_approval";
    usageLimit: number | null;
    status: "NEGOTIATION" | "ACTIVE";
    profile: object;
  }> = {},
) {
  return createAgreement(
    prisma,
    adminId,
    agreementCreateSchema.parse({
      code: `T078-${Date.now()}-${next()}`,
      partnerName: "Parceiro de Teste",
      rules: options.rules ?? REGRAS_OAB,
      approvalMode: options.approvalMode ?? "discount_after_approval",
      usageLimit: options.usageLimit ?? null,
      status: options.status,
      profile: options.profile,
    }),
  );
}

async function pessoa(intent: "trial" | "purchase" = "trial") {
  const n = next();
  const user = await prisma.user.create({
    data: {
      email: `${RUN}p${n}@empresa.example`,
      password: "x",
      name: "pessoa",
      role: "colaborador",
      kind: "HUMAN",
      spaces: [],
      isMasterAdmin: false,
      emailVerifiedAt: new Date(),
      twoFactorEnabled: false,
      adultDeclaredAt: new Date(),
    },
  });
  userIds.push(user.id);
  await prisma.saasSignupDraft.create({
    data: {
      userId: user.id,
      organizationName: "Meu escritório",
      productKey: KEY,
      intent,
    },
  });
  return user;
}

/** Avisos por e-mail: [adesão, tipo], sem o cliente do banco. */
const avisos = () => mail.send.mock.calls.map((c) => c.slice(1));

const oabNova = () => String(100000 + next());
const identidade = (oab: string, uf = "RS") => ({
  nome: "Pessoa Fictícia",
  oab,
  uf,
});

const testar = (
  userId: string,
  agreement: { code: string; identity: object } | null = null,
) =>
  completeFreeSignup({
    userId,
    action: "provision_trial",
    now: new Date(),
    agreement,
  });

async function orgDe(userId: string) {
  const p = await prisma.saasProvision.findUnique({
    where: { idempotencyKey: provisionIdempotencyKey(userId, KEY) },
    select: { organizationId: true },
  });
  return p?.organizationId ?? null;
}

async function diasDe(organizationId: string) {
  const g = await prisma.saasPromotionGrant.findFirstOrThrow({
    where: { organizationId },
  });
  return Math.round((g.endsAt.getTime() - g.startsAt.getTime()) / DAY);
}

/** Pessoa com organização e SEM convênio, pronta para assinar. */
async function comprador() {
  const user = await pessoa("purchase");
  await completeFreeSignup({
    userId: user.id,
    action: "provision_checkout",
    now: new Date(),
  });
  return { user, organizationId: (await orgDe(user.id))! };
}

/** Comprador já aderido (e aprovado, se pedido). */
async function aderido(
  rules: AgreementRule[],
  approvalMode: "auto" | "discount_after_approval" = "auto",
) {
  const c = await convenio({ rules, approvalMode });
  const buyer = await comprador();
  const oab = oabNova();
  await joinAgreementAtCheckout(prisma, {
    userId: buyer.user.id,
    code: c.code,
    identity: identidade(oab),
    productKey: KEY,
    ip: null,
    now: new Date(),
  });
  const row = await prisma.saasPartnerAgreementRedemption.findFirstOrThrow({
    where: { organizationId: buyer.organizationId },
  });
  return { ...buyer, convenio: c, oab, redemptionId: row.id };
}

async function assinar(
  organizationId: string,
  options: { cycle?: "monthly" | "yearly"; couponCode?: string } = {},
) {
  const result = await prisma.$transaction((tx) =>
    createSubscriptionIntent(tx, {
      scope: AuthorizedOrganizationScope.fromLoadedRow({ id: organizationId }),
      holderUserId: "titular",
      request: {
        productKey: KEY,
        packageCode: "plus",
        billingCycle: options.cycle ?? "monthly",
      },
      requestKey: `${RUN}-req-${next()}`,
      now: new Date(),
      couponCode: options.couponCode ?? null,
    }),
  );
  return { id: result.subscription.id, charge: result.charge! };
}

async function pagar(subscriptionId: string, chargeId: string, now: Date) {
  await approvePayment(prisma, chargeId);
  const charge = await prisma.saasCharge.findUniqueOrThrow({
    where: { id: chargeId },
  });
  await prisma.$transaction((tx) =>
    applySubscriptionEvent(tx, {
      subscriptionId,
      event: {
        type: "PAYMENT_CONFIRMED",
        chargeId,
        confirmedAmountCents: charge.amountCents,
        confirmedCurrency: charge.currency,
      },
      now,
      source: "provider_webhook",
      dedupKey: `${RUN}-ev-${next()}`,
    }),
  );
}

/** Paga a cobrança aberta e gera a do próximo período. */
async function renovar(subscriptionId: string) {
  const open = await prisma.saasCharge.findFirstOrThrow({
    where: { subscriptionId, status: "open" },
  });
  // Renovação é gerada 7 dias antes do fim do período pago.
  const paidAt = new Date(
    Math.max(Date.now(), open.periodStart.getTime() - 3 * DAY),
  );
  await pagar(subscriptionId, open.id, paidAt);
  const job = await runSubscriptionJob(prisma, {
    now: new Date(open.periodEnd.getTime() - 5 * DAY),
    mode: "simulated",
    onlySubscriptionIds: [subscriptionId],
  });
  expect(job.failures).toEqual([]);
  return prisma.saasCharge.findFirstOrThrow({
    where: { subscriptionId, status: "open" },
  });
}

beforeAll(async () => {
  const existing = await prisma.saasProduct.findUnique({ where: { key: KEY } });
  if (existing && !existing.name.startsWith(PREFIX)) {
    throw new Error(
      "erp_juridico já existe fora deste teste. A suíte não apaga essa linha.",
    );
  }
  if (existing) {
    productId = existing.id;
    await purge();
  }
  productId = await prisma.$transaction(async (tx) => {
    const product = await insertProduct(tx, {
      key: KEY,
      name: `${RUN} Legispro`,
    });
    for (const key of [
      "jur.essencial",
      "jur.processos",
      "jur.documentos",
      "jur.financeiro",
      "jur.sij",
    ]) {
      await insertModule(tx, { productId: product.id, key, name: key });
    }
    const version = await publishOfferVersion(tx, {
      productId: product.id,
      versionNumber: 1,
      limitsApproved: true,
      snapshot: erpSnapshot(),
      now: new Date(),
    });
    versionId = version.id;
    return product.id;
  });
  adminId = await createTestMasterAdmin(prisma, `${RUN}-admin`);
  userIds.push(adminId);
  await prisma.$transaction((tx) =>
    releaseSignupVersion(tx, {
      productKey: KEY,
      offerVersionId: versionId,
      actorUserId: adminId,
      reason: "Liberação de teste da 078",
      confirmCommercial: true,
    }),
  );
  await prisma.saasTrialPolicy.create({
    data: {
      productId,
      enabled: true,
      durationDays: 7,
      actorUserId: adminId,
      reason: "teste da 078",
    },
  });
  for (const k of ENV_KEYS) delete process.env[k];
  process.env.TRIAL_CLAIM_HMAC_SECRET = "s".repeat(40);
  await prisma.saasTrialClaimBackfill.deleteMany({});
  await prisma.saasTrialClaimBackfill.create({
    data: { keyVersion: 1, candidates: 0 },
  });
});

afterAll(async () => {
  for (const k of ENV_KEYS) {
    if (savedEnv[k] === undefined) delete process.env[k];
    else process.env[k] = savedEnv[k];
  }
  await prisma.saasTrialClaimBackfill.deleteMany({});
  await purge();
  await prisma.saasSignupDraft.deleteMany({
    where: { userId: { in: userIds } },
  });
  await prisma.user.deleteMany({ where: { id: { in: userIds } } });
});

describe("teste grátis com convênio", () => {
  it("30 dias com o convênio e 7 sem; desconto nasce pendente; OAB só como HMAC", async () => {
    const c = await convenio();
    const [com, sem] = [await pessoa(), await pessoa()];
    const oab = oabNova();
    await testar(com.id, { code: c.code, identity: identidade(oab) });
    await testar(sem.id);
    const org = (await orgDe(com.id))!;
    expect(await diasDe(org)).toBe(30);
    expect(await diasDe((await orgDe(sem.id))!)).toBe(7);

    const row = await prisma.saasPartnerAgreementRedemption.findFirstOrThrow({
      where: { organizationId: org },
    });
    expect(row).toMatchObject({ status: "pending", oabUf: "RS" });
    const events = await prisma.saasGrantEvent.findMany({
      where: { organizationId: org },
    });
    expect(events.map((e) => e.kind)).toContain("agreement_joined");
    expect(JSON.stringify({ row, events })).not.toContain(oab);

    // Repetir a conclusão não cria outra adesão nem outra concessão.
    await testar(com.id, { code: c.code, identity: identidade(oab) });
    expect(
      await prisma.saasPartnerAgreementRedemption.count({
        where: { organizationId: org },
      }),
    ).toBe(1);
  });

  it("recusa não cria nada e a pessoa corrige ou segue com o teste padrão", async () => {
    const c = await convenio();
    const user = await pessoa();
    for (const [agreement, reason] of [
      [{ code: "NAOEXISTE", identity: identidade("123") }, "NOT_FOUND"],
      [{ code: c.code, identity: identidade("123", "SC") }, "UF_NOT_ACCEPTED"],
      [{ code: c.code, identity: identidade("abc") }, "OAB_INVALID"],
    ] as const) {
      await expect(testar(user.id, agreement)).rejects.toMatchObject({
        reason,
      });
      expect(await orgDe(user.id)).toBeNull();
    }
    await testar(user.id);
    expect(await diasDe((await orgDe(user.id))!)).toBe(7);
  });

  it("OAB repetida é recusada, mesmo escrita de outro jeito", async () => {
    const c = await convenio();
    const [a, b] = [await pessoa(), await pessoa()];
    const oab = oabNova();
    await testar(a.id, { code: c.code, identity: identidade(oab) });
    await expect(
      testar(b.id, {
        code: c.code,
        identity: identidade(`0${oab.slice(0, 3)}.${oab.slice(3)}`),
      }),
    ).rejects.toMatchObject({ reason: "ALREADY_USED" });
    expect(await orgDe(b.id)).toBeNull();
  });

  it("última vaga disputada por dois pedidos: só um adere", async () => {
    const c = await convenio({ usageLimit: 1 });
    const people = [await pessoa(), await pessoa()];
    const results = await Promise.allSettled(
      people.map((p) =>
        testar(p.id, { code: c.code, identity: identidade(oabNova()) }),
      ),
    );
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const refused = results.find((r) => r.status === "rejected");
    expect((refused as PromiseRejectedResult).reason).toMatchObject({
      reason: "LIMIT_REACHED",
    });
  });

  it("convênio pausado, sem dias grátis ou acima do teto da versão: recusa sem criar", async () => {
    const paused = await convenio();
    await updateAgreement(prisma, adminId, paused.id, { status: "PAUSED" });
    const onlyDiscount = await convenio({
      rules: [discount(24), { type: "oab", ufs: ["RS"] }],
    });
    const user = await pessoa();
    const identity = identidade(oabNova());
    await expect(
      testar(user.id, { code: paused.code, identity }),
    ).rejects.toMatchObject({ reason: "PAUSED" });
    await expect(
      testar(user.id, { code: onlyDiscount.code, identity }),
    ).rejects.toMatchObject({ reason: "NO_TRIAL" });

    // Teto: o convênio aceita até 90; a versão de teste permite TETO dias.
    const teto = ERP_OFFER_DRAFT_V1.promotion!.durationDays;
    const list = await listAgreements(prisma);
    expect(list.trial).toEqual({ enabled: true, maxDays: teto });
    const { provisionFreeOrganization } =
      await import("@backend/lib/saas-catalog/repository");
    const { TRIAL_CLAIMS_UNTRACKED_FOR_TESTS } =
      await import("@backend/lib/saas-signup/trial-claim-store");
    await expect(
      prisma.$transaction((tx) =>
        provisionFreeOrganization(tx, {
          idempotencyKey: `${RUN}-teto`,
          name: "teto",
          productKey: KEY,
          offerVersionId: versionId,
          now: new Date(),
          trialClaims: TRIAL_CLAIMS_UNTRACKED_FOR_TESTS,
          agreementTrialDays: teto + 1,
        }),
      ),
    ).rejects.toMatchObject({ code: "PROMOTION_WINDOW" });
    expect(await orgDe(user.id)).toBeNull();
  });
});

describe("desconto na assinatura", () => {
  it("código de convênio sem adesão pede os dados; em análise recusa; aprovado aplica sozinho", async () => {
    const c = await convenio();
    const { user, organizationId } = await comprador();
    const cotar = (cupom: string | null) =>
      getQuote(
        user.id,
        { productKey: KEY, packageCode: "plus", billingCycle: "monthly" },
        { now: new Date(), mode: "simulated" },
        cupom,
      );
    await expect(cotar(c.code)).rejects.toMatchObject({
      code: "AGREEMENT_DATA_REQUIRED",
    });
    await expect(
      assinar(organizationId, { couponCode: c.code }),
    ).rejects.toMatchObject({ code: "AGREEMENT_DATA_REQUIRED" });

    const oab = oabNova();
    const join = () =>
      joinAgreementAtCheckout(prisma, {
        userId: user.id,
        code: c.code,
        identity: identidade(oab),
        productKey: KEY,
        ip: null,
        now: new Date(),
      });
    expect(await join()).toMatchObject({ state: "pending" });
    expect(await join()).toMatchObject({ state: "pending" }); // duplo clique
    await expect(cotar(c.code)).rejects.toMatchObject({
      code: "COUPON_INVALID",
    });
    expect(await cotar(null)).toMatchObject({
      adjustments: { discountCents: 0, totalCents: PLUS },
      agreement: { state: "pending" },
    });

    // Aprovar exige o número certo.
    const [row] = (await listRedemptions(prisma, { status: "pending" })).filter(
      (r) => r.agreementCode === c.code,
    );
    expect(JSON.stringify(row)).not.toContain(oab);
    expect(await checkRedemption(prisma, row!.id, { oab: "1" })).toMatchObject({
      matches: false,
    });
    await expect(
      approveRedemption(prisma, adminId, row!.id, { oab: "1" }),
    ).rejects.toThrow(/não conferem/);
    await approveRedemption(prisma, adminId, row!.id, { oab });
    expect(avisos()).toContainEqual([row!.id, "approved"]);

    expect(await cotar(null)).toMatchObject({
      adjustments: { totalCents: PLUS_OFF, couponCode: c.code },
      agreement: { state: "active" },
    });
    const sub = await assinar(organizationId, { couponCode: c.code });
    expect(sub.charge.amountCents).toBe(PLUS_OFF);
    expect(JSON.stringify(sub.charge.lines)).toContain(`Convênio ${c.code}`);
  });

  it("24 meses: 24 mensais com desconto e a 25ª cheia", async () => {
    const { organizationId } = await aderido([
      discount(24),
      { type: "oab", ufs: ["RS"] },
    ]);
    const sub = await assinar(organizationId);
    const amounts = [sub.charge.amountCents];
    for (let i = 0; i < 24; i += 1) {
      amounts.push((await renovar(sub.id)).amountCents);
    }
    expect(amounts.slice(0, 24)).toEqual(Array(24).fill(PLUS_OFF));
    expect(amounts[24]).toBe(PLUS);
  }, 120_000);

  it("24 meses no anual: 2 cobranças; vitalício continua depois de 24 mensais", async () => {
    const anual = await aderido([discount(24), { type: "oab", ufs: ["RS"] }]);
    const sub = await assinar(anual.organizationId, { cycle: "yearly" });
    const full = 210000;
    expect(sub.charge.amountCents).toBe(full * 0.75);
    expect((await renovar(sub.id)).amountCents).toBe(full * 0.75);
    expect((await renovar(sub.id)).amountCents).toBe(full);

    const vida = await aderido([discount(null), { type: "oab", ufs: ["RS"] }]);
    const s2 = await assinar(vida.organizationId);
    await prisma.saasCouponRedemption.updateMany({
      where: { subscriptionId: s2.id },
      data: { cyclesUsed: 60 },
    });
    expect((await renovar(s2.id)).amountCents).toBe(PLUS_OFF);
  }, 60_000);

  it("desativar para na próxima cobrança, reativar volta e o período parado não conta", async () => {
    const a = await aderido([discount(2), { type: "oab", ufs: ["RS"] }]);
    const sub = await assinar(a.organizationId); // mês 1
    const set = (active: boolean) =>
      setRedemptionBenefit(prisma, adminId, a.redemptionId, {
        active,
        reason: "motivo de teste",
      });
    await set(false);
    expect((await renovar(sub.id)).amountCents).toBe(PLUS);
    await set(true);
    await set(true); // duplo clique
    expect((await renovar(sub.id)).amountCents).toBe(PLUS_OFF); // mês 2
    expect((await renovar(sub.id)).amountCents).toBe(PLUS);
    const kinds = (
      await prisma.saasGrantEvent.findMany({
        where: { organizationId: a.organizationId },
      })
    ).map((e) => e.kind);
    expect(kinds.filter((k) => k === "agreement_benefit_off")).toHaveLength(1);
    expect(kinds.filter((k) => k === "agreement_benefit_on")).toHaveLength(1);
  });

  it("aprovação depois de assinar vale na cobrança seguinte", async () => {
    const a = await aderido(
      [discount(24), { type: "oab", ufs: ["RS"] }],
      "discount_after_approval",
    );
    const sub = await assinar(a.organizationId);
    expect(sub.charge.amountCents).toBe(PLUS);
    await approveRedemption(prisma, adminId, a.redemptionId, { oab: a.oab });
    expect((await renovar(sub.id)).amountCents).toBe(PLUS_OFF);
  });

  it("outro cupom tem prioridade, não soma, e o convênio entra quando ele acaba", async () => {
    const a = await aderido([discount(24), { type: "oab", ufs: ["RS"] }]);
    const cupom = await createCoupon(prisma, adminId, {
      code: `${RUN}X`.toUpperCase(),
      description: null,
      discountType: "PERCENT",
      discountValue: 10,
      packages: [],
      products: [],
      durationCycles: 1,
      validFrom: null,
      validUntil: null,
      usageLimit: null,
      status: "ACTIVE",
      remarketingReason: null,
    });
    extraCouponIds.push(cupom.id);
    const sub = await assinar(a.organizationId, { couponCode: cupom.code });
    expect(sub.charge.amountCents).toBe(PLUS * 0.9);
    expect((await renovar(sub.id)).amountCents).toBe(PLUS_OFF);
  });

  it("editar o convênio não muda quem já aderiu; encerrar corta e avisa", async () => {
    const a = await aderido([discount(24), { type: "oab", ufs: ["RS"] }]);
    const sub = await assinar(a.organizationId);
    await updateAgreement(prisma, adminId, a.convenio.id, {
      rules: [
        {
          type: "discount",
          discountType: "PERCENT",
          value: 5,
          months: 1,
        },
      ],
      status: "PAUSED",
    });
    expect((await renovar(sub.id)).amountCents).toBe(PLUS_OFF);
    mail.send.mockClear();
    await updateAgreement(prisma, adminId, a.convenio.id, { status: "ENDED" });
    expect((await renovar(sub.id)).amountCents).toBe(PLUS);
    expect(avisos()).toContainEqual([a.redemptionId, "benefit_off"]);
    await expect(
      updateAgreement(prisma, adminId, a.convenio.id, { status: "ACTIVE" }),
    ).rejects.toThrow(/encerrado/);
  });

  it("limite de planos: fora dele o código é recusado, sem ignorar em silêncio", async () => {
    const a = await aderido([
      discount(24),
      { type: "oab", ufs: ["RS"] },
      { type: "plans", packages: [], cycles: ["yearly"] },
    ]);
    const base = {
      organizationId: a.organizationId,
      productKey: KEY,
      packageCode: "plus",
      baseCents: PLUS,
      now: new Date(),
    };
    await expect(
      previewChargeAdjustments(prisma, {
        ...base,
        billingCycle: "monthly",
        couponCode: a.convenio.code,
      }),
    ).rejects.toMatchObject({ code: "COUPON_INVALID" });
    await expect(
      assinar(a.organizationId, { couponCode: a.convenio.code }),
    ).rejects.toMatchObject({ code: "COUPON_INVALID" });
    expect(
      await previewChargeAdjustments(prisma, {
        ...base,
        billingCycle: "yearly",
      }),
    ).toMatchObject({ discountCents: 4725, fromAgreement: true });
  });
});

/** Pede a adesão pelo checkout. */
const aderir = (userId: string, code: string) =>
  joinAgreementAtCheckout(prisma, {
    userId,
    code,
    identity: identidade(oabNova()),
    productKey: KEY,
    ip: null,
    now: new Date(),
  });
const SO_DESCONTO: AgreementRule[] = [
  discount(24),
  { type: "oab", ufs: ["RS"] },
];

describe("gestão (Feature-079)", () => {
  it("em negociação ninguém adere nem descobre a oferta; ativar libera e não volta", async () => {
    const c = await convenio({
      status: "NEGOTIATION",
      approvalMode: "auto",
      rules: SO_DESCONTO,
    });
    const { user } = await comprador();
    expect(c.displayStatus).toBe("NEGOTIATION");
    expect(
      await loadAgreementOffer(prisma, c.code, KEY, new Date()),
    ).toBeNull();
    await expect(aderir(user.id, c.code)).rejects.toMatchObject({
      reason: "NOT_FOUND",
    });
    await expect(
      updateAgreement(prisma, adminId, c.id, { status: "PAUSED" }),
    ).rejects.toThrow(/Ative/);
    await updateAgreement(prisma, adminId, c.id, { status: "ACTIVE" });
    expect(await aderir(user.id, c.code)).toMatchObject({ state: "active" });
    await expect(
      updateAgreement(prisma, adminId, c.id, { status: "NEGOTIATION" }),
    ).rejects.toThrow(/não volta/);
  });

  it("vencido recusa gente nova e mantém o desconto de quem aderiu", async () => {
    const a = await aderido(SO_DESCONTO);
    const sub = await assinar(a.organizationId);
    const venceu = await updateAgreement(prisma, adminId, a.convenio.id, {
      validUntil: new Date(Date.now() - DAY).toISOString(),
    });
    expect(venceu).toMatchObject({
      status: "ACTIVE",
      displayStatus: "EXPIRED",
    });
    const outro = await comprador();
    await expect(aderir(outro.user.id, a.convenio.code)).rejects.toMatchObject({
      reason: "EXPIRED",
    });
    expect((await renovar(sub.id)).amountCents).toBe(PLUS_OFF);
  });

  it("só clientes novos: quem já pagou é recusado, quem nunca pagou entra", async () => {
    const c = await convenio({
      approvalMode: "auto",
      rules: [...SO_DESCONTO, { type: "audience", who: "new" }],
    });
    const novo = await comprador();
    expect(await aderir(novo.user.id, c.code)).toMatchObject({
      state: "active",
    });
    const antigo = await comprador();
    const sub = await assinar(antigo.organizationId);
    await pagar(sub.id, sub.charge.id, new Date());
    await expect(aderir(antigo.user.id, c.code)).rejects.toMatchObject({
      reason: "NEW_ONLY",
    });
  });

  it("dados do parceiro: parcial preserva o resto e o histórico só diz o nome do campo", async () => {
    const c = await convenio({
      profile: {
        category: "association",
        cnpj: "11.222.333/0001-81",
        contactEmail: "contato@parceiro.example",
      },
    });
    expect(c.profile).toMatchObject({
      category: "association",
      cnpj: "11222333000181",
    });
    await updateAgreement(prisma, adminId, c.id, {
      profile: { contactName: "Responsável Fictício" },
    });
    const d = await getAgreement(prisma, c.id);
    expect(d.item.profile).toMatchObject({
      contactName: "Responsável Fictício",
      contactEmail: "contato@parceiro.example",
    });
    expect(d.history.map((h) => [h.action, h.fields])).toEqual([
      ["updated", ["contactName"]],
      ["created", []],
    ]);
    const raw = JSON.stringify(
      await prisma.commercialFlowEvent.findMany({
        where: { metadata: { path: ["agreementId"], equals: c.id } },
      }),
    );
    expect(raw).not.toMatch(/Fictício|parceiro\.example|11222333/);
  });

  it("indicadores do banco: em teste, pagante com desconto e período", async () => {
    const c = await convenio({ approvalMode: "auto" });
    const teste = await pessoa();
    await testar(teste.id, { code: c.code, identity: identidade(oabNova()) });
    const { user, organizationId } = await comprador();
    await aderir(user.id, c.code);
    const sub = await assinar(organizationId);
    const antes = await agreementResults(prisma, { convenio: c.id });
    // Cobrança aberta não é receita, desconto nem conversão.
    expect(antes.totals).toMatchObject({
      paying: 0,
      converted: 0,
      mrrCents: 0,
      discountCents: 0,
    });
    await pagar(sub.id, sub.charge.id, new Date());
    const r = await agreementResults(prisma, { convenio: c.id });
    expect(r.totals).toMatchObject({
      signups: 1,
      checkoutJoins: 1,
      onTrial: 1,
      paying: 1,
      converted: 1,
      canceled: 0,
      mrrCents: PLUS_OFF,
      discountCents: PLUS - PLUS_OFF,
      conversion: 0.5,
    });
    const depois = new Date(Date.now() + 60 * DAY);
    const janela = await agreementResults(
      prisma,
      { convenio: c.id, dias: "30" },
      depois,
    );
    expect(janela.totals).toMatchObject({ signups: 0, paying: 0 });
    expect(
      (await agreementResults(prisma, { convenio: c.id, situacao: "ENDED" }))
        .rows,
    ).toEqual([]);
  });

  it("a prévia informa quantas cobranças têm desconto e o valor depois", async () => {
    const a = await aderido(SO_DESCONTO);
    const preview = (billingCycle: string, baseCents: number) =>
      previewChargeAdjustments(prisma, {
        organizationId: a.organizationId,
        productKey: KEY,
        packageCode: "plus",
        billingCycle,
        baseCents,
        addonCents: 1000,
        now: new Date(),
      });
    expect(await preview("monthly", PLUS)).toMatchObject({
      discountCharges: 24,
      afterDiscountCents: PLUS + 1000,
    });
    expect(await preview("yearly", 210000)).toMatchObject({
      discountCharges: 2,
      afterDiscountCents: 211000,
    });
    const vida = await aderido([discount(null), { type: "oab", ufs: ["RS"] }]);
    expect(
      await previewChargeAdjustments(prisma, {
        organizationId: vida.organizationId,
        productKey: KEY,
        packageCode: "plus",
        billingCycle: "monthly",
        baseCents: PLUS,
        now: new Date(),
      }),
    ).toMatchObject({ discountCharges: null, afterDiscountCents: PLUS });
  });
});

describe("painel", () => {
  it("rejeitar libera a OAB e corta o desconto; adesão rejeitada não volta", async () => {
    const a = await aderido([discount(24), { type: "oab", ufs: ["RS"] }]);
    await rejectRedemption(prisma, adminId, a.redemptionId, "não é inscrito");
    await expect(
      approveRedemption(prisma, adminId, a.redemptionId, { oab: a.oab }),
    ).rejects.toThrow(/aderir de novo/);
    const outro = await comprador();
    expect(
      await joinAgreementAtCheckout(prisma, {
        userId: outro.user.id,
        code: a.convenio.code,
        identity: identidade(a.oab),
        productKey: KEY,
        ip: null,
        now: new Date(),
      }),
    ).toMatchObject({ state: "active" });
  });

  it("cupom do convênio só muda pela aba Convênios; código não se repete", async () => {
    const c = await convenio();
    const coupon = (await listCoupons(prisma)).find((x) => x.code === c.code)!;
    expect(coupon.agreement).toBe(true);
    await expect(
      updateCoupon(prisma, adminId, coupon.id, { status: "PAUSED" }),
    ).rejects.toThrow(/convênio/);
    await expect(
      createAgreement(
        prisma,
        adminId,
        agreementCreateSchema.parse({
          code: c.code,
          partnerName: "Outro",
          rules: REGRAS_OAB,
        }),
      ),
    ).rejects.toMatchObject({ status: 409 });
  });
});
