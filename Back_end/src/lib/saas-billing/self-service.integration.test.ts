/**
 * APIs do titular em modo simulado (Feature-015.4) em Postgres descartável.
 *
 * Rode com o banco `_test`/`_ci` já exportado, serial:
 *   node scripts/run-with-test-env.mjs npx vitest run Back_end/src/lib/saas-billing/self-service.integration.test.ts --maxWorkers=1
 *
 * Só provedor falso, em memória: nenhuma rede, credencial ou débito. O tempo é
 * injetado. Não toca Invoice/Payment/Tenant nem o banco de desenvolvimento.
 */

import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
// Nenhum e-mail real: o remetente é simulado (trava de SMTP).
vi.mock("@backend/lib/email/sender", () => ({
  sendEmail: vi.fn(async () => ({ success: true })),
}));

// O CI não tem origem pública configurada: sem ela o e-mail nem é montado.
vi.mock("@backend/lib/public-origin", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@backend/lib/public-origin")>()),
  authorizedEmailOrigin: () => "https://exemplo.test",
}));

import { sendEmail } from "@backend/lib/email/sender";
import { prisma } from "@backend/lib/prisma";
import { requireTestDatabaseUrl } from "../../../../test/guard-database";
import {
  assignSimulatedPackage,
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
import {
  approvePayment,
  disableTriggersForTest,
  enableLedgerCleanup,
} from "./ledger-test-support";
import {
  cancelPlanChange,
  scheduleAddon,
  scheduleAddonRemoval,
  schedulePlanChange,
} from "./changes";
import {
  getChangeQuote,
  changeQuoteHash,
  requestChange,
} from "./change-service";
import {
  getSaasBillingProvider,
  resetSaasBillingProviderForTests,
} from "./provider/registry";
import { SaasBillingError } from "./types";
import { prorateAddonCents } from "./pricing";
import {
  buildServiceReference,
  settleSaasServiceOrderFromApprovedPayment,
} from "./service-orders";
import {
  cancelSubscriptionAsHolder,
  revokeCancellationAsHolder,
} from "./cancellation";
import type { FakeSaasBillingProvider } from "./provider/fake";
import { loadProductAccess } from "./access";
import {
  getReceiptPdfForHolder,
  getReceiptPdfForMaster,
  listReceiptsForHolder,
  listReceiptsForOrganization,
} from "./receipt-access";
import { ReceiptError } from "./receipt";
import { getCreditBalance, applyCreditEntryInTx } from "../saas-credits/wallet";
import {
  createRule,
  deleteRule,
  listRemarketingCoupons,
  listRules,
  ruleCreateSchema,
  ruleUpdateSchema,
  runRecovery,
  updateRule,
} from "../saas-recovery/repository";
import { customerLoyaltyView, loyaltyResults } from "../saas-loyalty/views";
import { recoveryReport } from "../saas-recovery/report";
import { experienceOverview } from "../saas-experience/overview";
import {
  approveLoyaltyReward,
  expireLoyaltyReward,
  processLoyalty,
} from "../saas-loyalty/rewards";
import {
  createProgram,
  onLoyaltyChargePaid,
  programCreateSchema,
  setProgramStatus,
} from "../saas-loyalty/repository";
import { loadSaasMetrics } from "../saas-metrics/load";
import {
  expireExemptions,
  getExemptionView,
  setExemption,
} from "../saas-catalog/exemption";
import { startPayment } from "./payments";
import { quoteHash, QUOTE_TTL_MS, SUBSCRIPTION_TERMS_VERSION } from "./quote";
import { applySubscriptionEvent, runSubscriptionJob } from "./repository";
import {
  describeBillingError,
  getQuote,
  getStatus,
  refreshCheckout,
  REFRESH_MIN_INTERVAL_MS,
  requestRefundAsHolder,
  simulatePayment,
  startCheckout,
  subscribe,
} from "./self-service";
import { TRIAL_CLAIMS_UNTRACKED_FOR_TESTS } from "@backend/lib/saas-signup/trial-claim-store";

const KEY = "erp_juridico" as const;
const RUN = `f154-${Date.now()}`;
const DAY = 24 * 60 * 60 * 1000;
const NOW0 = new Date("2032-01-10T15:00:00.000Z");
const ctx = { now: NOW0, mode: "simulated" as const };

const mod = (key: string, limits: Record<string, number>): CatalogModule => ({
  key,
  features: ["f"],
  write: true,
  limits,
});

const snapshotWith = (plus: number, premium: number) => ({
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
    modules: [mod("erp.processos", { openCases: 500 })],
  },
  pricing: {
    stage: "internal_test",
    currency: "BRL",
    packages: {
      plus: { monthlyCents: plus, yearlyCents: plus * 10 },
      premium: { monthlyCents: premium },
    },
    // Preços fictícios, só de teste (D26): cota somada e módulo avulso só Premium.
    addons: {
      extra_cases: {
        stack: "add",
        moduleKey: "erp.processos",
        metric: "openCases",
        amount: 50,
        monthlyCents: 500,
        yearlyCents: 5000,
        packages: ["plus", "premium"],
      },
      extra_module: {
        stack: "grant",
        moduleKey: "erp.extra_mod",
        monthlyCents: 700,
        packages: ["premium"],
        module: mod("erp.extra_mod", { items: 3 }),
      },
      // Feature-042.3: o mesmo extra até 3 vezes (+1 OAB cada).
      oab_extra: {
        stack: "add",
        moduleKey: "erp.processos",
        metric: "oabs",
        amount: 1,
        maxUnits: 3,
        immediate: true,
        monthlyCents: 500,
        yearlyCents: 5000,
        packages: ["plus", "premium"],
      },
    },
  },
});

let productId = "";
let v1 = "";
let v2 = "";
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
    await tx.saasReceipt.deleteMany({
      where: { charge: { subscriptionId: { in: subIds } } },
    });
    await tx.saasReconciliationItem.deleteMany({
      where: { subscriptionId: { in: subIds } },
    });
    await tx.saasServiceOrder.deleteMany({ where: { productId: id } });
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
    for (const key of ["erp.processos", "erp.premium_only", "erp.extra_mod"]) {
      await insertModule(tx, { productId: product.id, key, name: key });
    }
    const one = await publishOfferVersion(tx, {
      productId: product.id,
      versionNumber: 1,
      limitsApproved: true,
      snapshot: snapshotWith(1000, 3000),
      now: NOW0,
    });
    const two = await publishOfferVersion(tx, {
      productId: product.id,
      versionNumber: 2,
      limitsApproved: true,
      snapshot: snapshotWith(2000, 6000),
      now: NOW0,
    });
    return { productId: product.id, v1: one.id, v2: two.id };
  });
  productId = created.productId;
  v1 = created.v1;
  v2 = created.v2;
});

afterAll(async () => {
  if (productId) await purge(productId);
  await prisma.user.deleteMany({ where: { id: { in: userIds } } });
  expect(await prisma.tenant.count()).toBe(tenantsBefore);
  expect(await prisma.invoice.count()).toBe(invoicesBefore);
  expect(await prisma.payment.count()).toBe(paymentsBefore);
  resetSaasBillingProviderForTests();
  await prisma.$disconnect();
});

afterEach(() => vi.unstubAllEnvs());

async function user(
  suffix: string,
  options: {
    emailVerified?: boolean;
    twoFactor?: boolean;
    master?: boolean;
    kind?: "HUMAN" | "AI";
    active?: boolean;
  } = {},
) {
  const row = await prisma.user.create({
    data: {
      email: `f15-${suffix}-${Date.now()}-${seq}@example.test`,
      password: "!sem-login",
      name: "Titular",
      emailVerifiedAt: options.emailVerified === false ? null : NOW0,
      twoFactorEnabled: options.twoFactor ?? true,
      isMasterAdmin: options.master ?? false,
      kind: options.kind ?? "HUMAN",
      active: options.active ?? true,
    },
  });
  userIds.push(row.id);
  return row.id;
}

/** Titular com organização vinculada à versão pedida (padrão: v1). */
async function holder(
  suffix: string,
  options: Parameters<typeof user>[1] & { version?: string } = {},
) {
  const userId = await user(suffix, options);
  const org = await prisma.$transaction((tx) =>
    insertOrganization(tx, `${RUN}-${suffix}`),
  );
  organizationIds.push(org.id);
  const version = options.version ?? v1;
  await prisma.$transaction(async (tx) => {
    const scope = (
      await import("../saas-catalog/scope")
    ).AuthorizedOrganizationScope.fromLoadedRow(org);
    await bindOrganizationProduct(tx, {
      scope,
      productKey: KEY,
      offerVersionId: version,
    });
    await grantInitialPromotion(tx, {
      trialClaims: TRIAL_CLAIMS_UNTRACKED_FOR_TESTS,
      scope,
      productKey: KEY,
      startsAt: NOW0,
      endsAt: new Date(NOW0.getTime() + 90 * DAY),
    });
    await tx.saasProvision.create({
      data: {
        idempotencyKey: provisionIdempotencyKey(userId, SIGNUP_PRODUCT_KEY),
        organizationId: org.id,
        productId,
        offerVersionId: version,
      },
    });
  });
  return { userId, organizationId: org.id };
}

const request = (packageCode: "plus" | "premium" = "premium") => ({
  productKey: KEY,
  packageCode,
  billingCycle: "monthly" as const,
});

/** Cotação + corpo de contratação válido. */
async function proposal(
  userId: string,
  packageCode: "plus" | "premium" = "premium",
  now = NOW0,
) {
  const quoted = await getQuote(userId, request(packageCode), {
    ...ctx,
    now,
  });
  return {
    quoted,
    body: {
      ...request(packageCode),
      quote: { hash: quoted.quoteHash, issuedAt: quoted.quote.issuedAt },
      consent: { accepted: true, termsVersion: SUBSCRIPTION_TERMS_VERSION },
    },
  };
}

const sub = (userId: string, body: unknown, key = nextKey("req"), now = NOW0) =>
  subscribe(userId, { body, idempotencyKey: key }, { ...ctx, now });

const statusOf = (userId: string) => getStatus(userId, ctx);

describe("modo desligado e produção", () => {
  it("com SAAS_BILLING_MODE off nenhuma operação existe (404 na borda)", async () => {
    const { userId } = await holder("off");
    const off = { now: NOW0, mode: "off" as const };
    const { body } = await proposal(userId);
    for (const call of [
      () => getQuote(userId, request(), off),
      () => subscribe(userId, { body, idempotencyKey: nextKey("k") }, off),
      () => getStatus(userId, off),
      () =>
        simulatePayment(
          userId,
          { subscriptionId: "sub-inexistente", result: "approved" },
          off,
        ),
    ]) {
      const error = await call().catch((e: unknown) => e);
      expect(describeBillingError(error)).toMatchObject({
        status: 404,
        body: { code: "NOT_FOUND" },
      });
    }
    expect(
      await prisma.saasSubscription.count({
        where: { organizationId: (await holder("off-2")).organizationId },
      }),
    ).toBe(0);
  });

  it("simulated explícito é recusado quando NODE_ENV=production", async () => {
    const { userId } = await holder("prod");
    vi.stubEnv("NODE_ENV", "production");
    for (const call of [
      () => getQuote(userId, request(), ctx),
      () => getStatus(userId, ctx),
      () =>
        simulatePayment(
          userId,
          { subscriptionId: "sub-inexistente", result: "approved" },
          ctx,
        ),
    ]) {
      const error = await call().catch((e: unknown) => e);
      expect(describeBillingError(error)?.status).toBe(404);
    }
  });
});

describe("autenticação e titularidade", () => {
  it("usuário inexistente, sem organização, inativo, IA ou Master não passam", async () => {
    const orphan = await user("sem-org");
    const inactive = await holder("inativo", { active: false });
    const ai = await holder("ia", { kind: "AI" });
    const master = await holder("master", { master: true });
    for (const [id, code] of [
      ["usuario-que-nao-existe", "NOT_HOLDER"],
      [orphan, "NOT_HOLDER"],
      [inactive.userId, "NOT_HOLDER"],
      [ai.userId, "NOT_HOLDER"],
      [master.userId, "ACCOUNT_BLOCKED"],
    ] as const) {
      await expect(getQuote(id, request(), ctx)).rejects.toMatchObject({
        code,
        status: 403,
      });
    }
  });

  it("e-mail não verificado não consulta; sem 2FA a primeira compra contrata (Feature-036), mas não simula", async () => {
    const unverified = await holder("sem-email", { emailVerified: false });
    await expect(
      getQuote(unverified.userId, request(), ctx),
    ).rejects.toMatchObject({ code: "EMAIL_NOT_VERIFIED", status: 403 });
    await expect(statusOf(unverified.userId)).rejects.toMatchObject({
      code: "EMAIL_NOT_VERIFIED",
    });

    // Feature-036 (decisão do dono): o 2FA sai do caminho da PRIMEIRA compra.
    const noTwoFactor = await holder("sem-2fa", { twoFactor: false });
    const { body } = await proposal(noTwoFactor.userId);
    const created = await sub(noTwoFactor.userId, body);
    expect(created.subscription.status).toBe("pending_payment");
    // a simulação de pagamento (só fora de produção) continua exigindo 2FA
    await expect(
      simulatePayment(
        noTwoFactor.userId,
        { subscriptionId: "sub-inexistente", result: "approved" },
        ctx,
      ),
    ).rejects.toMatchObject({ code: "TWO_FACTOR_REQUIRED" });
  });

  it("Feature-036: depois do primeiro pagamento, pagar/trocar a forma e pedir estorno voltam a exigir 2FA", async () => {
    const h = await holder("pos-pago-2fa", { twoFactor: true });
    const { body } = await proposal(h.userId);
    const created = await sub(h.userId, body);
    const id = created.subscription.id;
    await simulatePayment(
      h.userId,
      { subscriptionId: id, result: "approved" },
      ctx,
    );
    const paid = await prisma.saasCharge.findFirstOrThrow({
      where: { subscriptionId: id, status: "paid" },
    });
    await prisma.user.update({
      where: { id: h.userId },
      data: { twoFactorEnabled: false },
    });
    await expect(
      startCheckout(
        h.userId,
        { subscriptionId: id, paymentMethod: "pix" },
        ctx,
      ),
    ).rejects.toMatchObject({ code: "TWO_FACTOR_REQUIRED", status: 403 });
    await expect(
      requestRefundAsHolder(
        h.userId,
        {
          chargeId: paid.id,
          reason: "Teste: estorno sem 2FA deve ser recusado",
          idempotencyKey: `idem-${id}`,
        },
        ctx,
      ),
    ).rejects.toMatchObject({ code: "TWO_FACTOR_REQUIRED" });
  });
});

describe("cotação", () => {
  it("o servidor calcula o preço e não aceita campos do navegador", async () => {
    const { userId } = await holder("cotacao");
    const { quote, quoteHash: hash } = await getQuote(userId, request(), ctx);
    expect(quote).toMatchObject({
      packageCode: "premium",
      billingCycle: "monthly",
      amountCents: 3000,
      currency: "BRL",
      termsVersion: SUBSCRIPTION_TERMS_VERSION,
    });
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.stringify(quote)).not.toContain("organizationId");
    expect(new Date(quote.expiresAt).getTime() - NOW0.getTime()).toBe(
      QUOTE_TTL_MS,
    );

    for (const extra of [
      { amountCents: 1 },
      { organizationId: "outra-org-qualquer" },
      { currency: "USD" },
    ]) {
      await expect(
        getQuote(userId, { ...request(), ...extra }, ctx),
      ).rejects.toThrow();
    }
    // Free não é pacote assinável
    await expect(
      getQuote(userId, { ...request(), packageCode: "free" }, ctx),
    ).rejects.toThrow();
  });

  it("versão sem preço ou não vinculada vira oferta indisponível", async () => {
    const { userId } = await holder("sem-oferta");
    const error = await getQuote(
      userId,
      {
        productKey: "leadforge_flow",
        packageCode: "plus",
        billingCycle: "monthly",
      },
      ctx,
    ).catch((e: unknown) => e);
    expect(describeBillingError(error)).toMatchObject({
      status: 409,
      body: { error: "Esta oferta não está disponível." },
    });
  });

  it("limita as consultas por usuário", async () => {
    const { userId } = await holder("limite");
    for (let i = 0; i < 30; i += 1) await getQuote(userId, request(), ctx);
    await expect(getQuote(userId, request(), ctx)).rejects.toMatchObject({
      code: "RATE_LIMITED",
      status: 429,
    });
  });
});

describe("contratar: cotação, consentimento e idempotência", () => {
  it("cria assinatura pendente com o hash aceito, sem conceder direito nem tocar a agência", async () => {
    const { userId, organizationId } = await holder("contrata");
    const { body, quoted } = await proposal(userId);
    const result = await sub(userId, body);
    expect(result.created).toBe(true);
    expect(result.subscription).toMatchObject({
      productKey: KEY,
      packageCode: "premium",
      status: "pending_payment",
      currentPeriodStart: null,
      openCharge: { amountCents: 3000, currency: "BRL", status: "open" },
    });
    expect(JSON.stringify(result)).not.toMatch(
      /holderUserId|idempotencyKey|consentQuoteHash/,
    );

    const row = await prisma.saasSubscription.findUniqueOrThrow({
      where: { id: result.subscription.id },
    });
    expect(row).toMatchObject({
      organizationId,
      holderUserId: userId,
      consentQuoteHash: quoted.quoteHash,
    });
    const event = await prisma.saasBillingEvent.findFirstOrThrow({
      where: { subscriptionId: row.id, type: "subscription_requested" },
    });
    expect(event.safeFields).toMatchObject({
      termsVersion: SUBSCRIPTION_TERMS_VERSION,
      quoteIssuedAt: quoted.quote.issuedAt,
    });

    const status = await statusOf(userId);
    expect(status.subscriptions).toHaveLength(1);
    expect(status.rights).toMatchObject({
      paidPackageApplies: false,
      generatesInvoice: false,
    });
    expect(await prisma.invoice.count()).toBe(invoicesBefore);
    expect(await prisma.payment.count()).toBe(paymentsBefore);
  });

  it("recusa cotação adulterada, de outra organização, de outra versão, vencida ou do futuro", async () => {
    const mine = await holder("adulterada");
    const other = await holder("outra-org");
    const { body, quoted } = await proposal(mine.userId);

    const flip = quoted.quoteHash.replace(/^./, (c) => (c === "a" ? "b" : "a"));
    await expect(
      sub(mine.userId, { ...body, quote: { ...body.quote, hash: flip } }),
    ).rejects.toMatchObject({ code: "QUOTE_MISMATCH" });

    // hash recalculado com valor ou versão diferentes dos do servidor
    const full = {
      organizationId: mine.organizationId,
      productKey: KEY,
      productId,
      offerVersionId: v1,
      packageCode: "premium" as const,
      billingCycle: "monthly" as const,
      amountCents: 3000,
      currency: "BRL" as const,
      termsVersion: SUBSCRIPTION_TERMS_VERSION,
      issuedAt: quoted.quote.issuedAt,
      expiresAt: quoted.quote.expiresAt,
    };
    for (const forged of [
      { ...full, amountCents: 1 },
      { ...full, offerVersionId: v2 },
      { ...full, organizationId: other.organizationId },
    ]) {
      await expect(
        sub(mine.userId, {
          ...body,
          quote: { ...body.quote, hash: quoteHash(forged) },
        }),
      ).rejects.toMatchObject({ code: "QUOTE_MISMATCH" });
    }

    // cotação de outra organização apresentada por este titular
    const theirs = await proposal(other.userId);
    await expect(sub(mine.userId, theirs.body)).rejects.toMatchObject({
      code: "QUOTE_MISMATCH",
    });

    // vencida e do futuro
    await expect(
      sub(
        mine.userId,
        body,
        nextKey("late"),
        new Date(NOW0.getTime() + QUOTE_TTL_MS + 1000),
      ),
    ).rejects.toMatchObject({ code: "QUOTE_EXPIRED" });
    await expect(
      sub(
        mine.userId,
        body,
        nextKey("early"),
        new Date(NOW0.getTime() - 5 * 60_000),
      ),
    ).rejects.toMatchObject({ code: "QUOTE_EXPIRED" });

    expect(
      await prisma.saasSubscription.count({
        where: {
          organizationId: { in: [mine.organizationId, other.organizationId] },
        },
      }),
    ).toBe(0);
  });

  it("mudança de preço entre cotação e contratação invalida o aceite", async () => {
    // Organização na versão 2: a cotação da versão 1 (outro valor) não vale.
    const { userId, organizationId } = await holder("preco", { version: v2 });
    const { body, quoted } = await proposal(userId);
    expect(quoted.quote.amountCents).toBe(6000);
    const staleQuote = quoteHash({
      organizationId,
      productKey: KEY,
      productId,
      offerVersionId: v1,
      packageCode: "premium",
      billingCycle: "monthly",
      amountCents: 3000,
      currency: "BRL",
      termsVersion: SUBSCRIPTION_TERMS_VERSION,
      issuedAt: quoted.quote.issuedAt,
      expiresAt: quoted.quote.expiresAt,
    });
    await expect(
      sub(userId, { ...body, quote: { ...body.quote, hash: staleQuote } }),
    ).rejects.toMatchObject({ code: "QUOTE_MISMATCH" });
    const ok = await sub(userId, body);
    expect(ok.subscription.openCharge?.amountCents).toBe(6000);
  });

  it("exige aceite explícito dos termos vigentes e recusa campos que o navegador não manda", async () => {
    const { userId } = await holder("consent");
    const { body } = await proposal(userId);
    await expect(
      sub(userId, {
        ...body,
        consent: { accepted: false, termsVersion: SUBSCRIPTION_TERMS_VERSION },
      }),
    ).rejects.toThrow();
    const { consent: _omitted, ...withoutConsent } = body;
    void _omitted;
    await expect(sub(userId, withoutConsent)).rejects.toThrow();
    await expect(
      sub(userId, {
        ...body,
        consent: { accepted: true, termsVersion: "termos-antigos" },
      }),
    ).rejects.toMatchObject({ code: "TERMS_NOT_ACCEPTED" });
    for (const extra of [
      { organizationId: "outra-org" },
      { amountCents: 1 },
      { currency: "BRL" },
      { discountCents: 100 },
    ]) {
      await expect(sub(userId, { ...body, ...extra })).rejects.toThrow();
    }
    // chave de idempotência ausente ou fraca
    for (const key of [undefined, "", "curta", "tem espaço e símbolos!!!!!"]) {
      await expect(
        subscribe(userId, { body, idempotencyKey: key }, ctx),
      ).rejects.toThrow();
    }
    expect(await statusOf(userId).then((s) => s.subscriptions.length)).toBe(0);
  });

  it("repetir o pedido com a mesma chave devolve a mesma assinatura; outra chave em andamento é recusada", async () => {
    const { userId, organizationId } = await holder("repete");
    const { body } = await proposal(userId);
    const key = nextKey("dup");
    const first = await sub(userId, body, key);
    const again = await sub(userId, body, key);
    expect(again.created).toBe(false);
    expect(again.subscription.id).toBe(first.subscription.id);

    const other = await proposal(userId);
    const refused = await sub(userId, other.body, nextKey("new")).catch(
      (e: unknown) => e,
    );
    expect(refused).toMatchObject({ code: "ALREADY_SUBSCRIBED" });
    expect(describeBillingError(refused)).toMatchObject({
      status: 409,
      body: { code: "ALREADY_SUBSCRIBED" },
    });
    expect(
      await prisma.saasSubscription.count({ where: { organizationId } }),
    ).toBe(1);
    expect(await prisma.saasCharge.count({ where: { organizationId } })).toBe(
      1,
    );
  });

  it("a mesma chave com outro pacote é conflito de idempotência", async () => {
    const { userId } = await holder("conflito");
    const key = nextKey("conf");
    await sub(userId, (await proposal(userId, "premium")).body, key);
    await expect(
      sub(userId, (await proposal(userId, "plus")).body, key),
    ).rejects.toMatchObject({ code: "IDEMPOTENCY_CONFLICT" });
  });

  it("duas contratações simultâneas geram uma única assinatura e uma única cobrança", async () => {
    const { userId, organizationId } = await holder("corrida");
    const a = (await proposal(userId, "premium")).body;
    const b = (await proposal(userId, "plus")).body;
    const results = await Promise.allSettled([
      sub(userId, a, nextKey("race-a")),
      sub(userId, b, nextKey("race-b")),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const rejected = results.find((r) => r.status === "rejected");
    expect((rejected as PromiseRejectedResult).reason).toMatchObject({
      code: "ALREADY_SUBSCRIBED",
    });
    expect(
      await prisma.saasSubscription.count({ where: { organizationId } }),
    ).toBe(1);
    expect(await prisma.saasCharge.count({ where: { organizationId } })).toBe(
      1,
    );
  });

  it("o mesmo pedido em paralelo com a mesma chave não duplica", async () => {
    const { userId, organizationId } = await holder("corrida-igual");
    const { body } = await proposal(userId);
    const key = nextKey("same");
    const results = await Promise.all([
      sub(userId, body, key),
      sub(userId, body, key),
    ]);
    expect(new Set(results.map((r) => r.subscription.id)).size).toBe(1);
    expect(results.filter((r) => r.created)).toHaveLength(1);
    expect(
      await prisma.saasSubscription.count({ where: { organizationId } }),
    ).toBe(1);
  });
});

describe("isolamento entre organizações (IDOR)", () => {
  it("um titular não vê nem simula a assinatura de outro", async () => {
    const owner = await holder("idor-dono");
    const intruder = await holder("idor-intruso");
    const { body } = await proposal(owner.userId);
    const created = await sub(owner.userId, body);

    const seen = await statusOf(intruder.userId);
    expect(seen.subscriptions).toEqual([]);
    expect(JSON.stringify(seen)).not.toContain(created.subscription.id);

    await expect(
      simulatePayment(
        intruder.userId,
        { subscriptionId: created.subscription.id, result: "approved" },
        ctx,
      ),
    ).rejects.toMatchObject({ code: "SUBSCRIPTION_NOT_FOUND" });
    expect(
      (
        await prisma.saasSubscription.findUniqueOrThrow({
          where: { id: created.subscription.id },
        })
      ).status,
    ).toBe("pending_payment");
    expect(
      await prisma.saasPaymentAttempt.count({
        where: { subscriptionId: created.subscription.id },
      }),
    ).toBe(0);
  });
});

describe("simulação de pagamento com o provedor falso", () => {
  it("pendente e rejeitado não concedem nada; só a confirmação válida ativa e atualiza os direitos", async () => {
    const { userId } = await holder("simula");
    const { body } = await proposal(userId);
    const created = await sub(userId, body);
    const id = created.subscription.id;
    const simulate = (result: "approved" | "pending" | "rejected") =>
      simulatePayment(userId, { subscriptionId: id, result }, ctx);

    const pending = await simulate("pending");
    expect(pending.outcome).toBe("pending");
    expect(pending.subscription.status).toBe("pending_payment");
    expect(pending.rights).toMatchObject({ paidPackageApplies: false });

    const rejected = await simulate("rejected");
    expect(rejected.subscription.status).toBe("pending_payment");
    expect(rejected.rights).toMatchObject({ paidPackageApplies: false });

    const approved = await simulate("approved");
    expect(approved.subscription).toMatchObject({
      status: "active",
      packageCode: "premium",
    });
    expect(approved.subscription.currentPeriodEnd).not.toBeNull();
    expect(approved.rights).toMatchObject({
      paidPackageApplies: true,
      generatesInvoice: false,
    });

    // repetir não paga duas vezes
    const repeated = await simulate("approved");
    expect(repeated.outcome).toBe("no_open_charge");
    expect(
      await prisma.saasBillingEvent.count({
        where: { subscriptionId: id, type: "payment_confirmed" },
      }),
    ).toBe(1);
    expect(
      await prisma.saasCharge.count({
        where: { subscriptionId: id, status: "paid" },
      }),
    ).toBe(1);
    // a agência não é tocada
    expect(await prisma.invoice.count()).toBe(invoicesBefore);
    expect(await prisma.payment.count()).toBe(paymentsBefore);
  });

  it("corpo inválido da simulação é recusado", async () => {
    const { userId } = await holder("simula-invalida");
    for (const bad of [
      { subscriptionId: "abcdefgh12", result: "refunded" },
      { subscriptionId: "x", result: "approved" },
      { subscriptionId: "abcdefgh12", result: "approved", amountCents: 1 },
      null,
    ]) {
      await expect(simulatePayment(userId, bad, ctx)).rejects.toThrow();
    }
  });
});

describe("consulta do pagamento pendente: cache curto (Bug-030)", () => {
  it("a mesma tentativa conferida há menos de 5 s não volta ao provedor", async () => {
    const { userId } = await holder("refresh-cache");
    const { body } = await proposal(userId);
    const created = await sub(userId, body);
    const id = created.subscription.id;
    await simulatePayment(
      userId,
      { subscriptionId: id, result: "pending" },
      ctx,
    );
    const attempt = await prisma.saasPaymentAttempt.findFirstOrThrow({
      where: { subscriptionId: id, status: { in: ["initiated", "pending"] } },
      orderBy: { createdAt: "desc" },
    });
    const provider = getSaasBillingProvider("simulated")!;
    const read = vi.spyOn(provider, "getCharge");
    const create = vi.spyOn(provider, "createCharge");
    try {
      await prisma.saasPaymentAttempt.update({
        where: { id: attempt.id },
        data: { lastCheckedAt: new Date(NOW0.getTime() - 1_000) },
      });
      await refreshCheckout(userId, { subscriptionId: id }, ctx);
      expect(read).not.toHaveBeenCalled();
      expect(create).not.toHaveBeenCalled();

      await prisma.saasPaymentAttempt.update({
        where: { id: attempt.id },
        data: {
          lastCheckedAt: new Date(
            NOW0.getTime() - REFRESH_MIN_INTERVAL_MS - 1_000,
          ),
        },
      });
      await refreshCheckout(userId, { subscriptionId: id }, ctx);
      expect(read.mock.calls.length + create.mock.calls.length).toBe(1);
    } finally {
      read.mockRestore();
      create.mockRestore();
    }
  });
});

describe("respostas de erro", () => {
  it("não vazam detalhe interno", () => {
    expect(describeBillingError(new Error("segredo interno"))).toBeNull();
    expect(
      describeBillingError(new SaasBillingError("AMOUNT_INVALID", "x")),
    ).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// Feature-015.5: mudança de plano (D21) e complementos (D26)
// ---------------------------------------------------------------------------

const NOW_RENEW = new Date("2032-02-05T12:00:00.000Z");
const NOW_RENEW_2 = new Date("2032-03-05T12:00:00.000Z");
// D32: o direito do período novo só vale a partir do `periodStart` (fim do
// primeiro período = 2032-02-10T03:00Z), mesmo que o pagamento seja antes.
const AFTER_START = new Date("2032-02-10T04:00:00.000Z");
const AFTER_START_2 = new Date("2032-03-10T04:00:00.000Z");
const PERIOD_2_END = "2032-03-10T03:00:00.000Z";

const jobAt = (subscriptionId: string, now: Date) =>
  runSubscriptionJob(prisma, {
    now,
    mode: "simulated",
    onlySubscriptionIds: [subscriptionId],
  });

const rightsOf = (organizationId: string, now: Date) =>
  loadEffectiveRights(
    prisma,
    AuthorizedOrganizationScope.fromLoadedRow({ id: organizationId }),
    KEY,
    { now },
  );

async function simulate(
  userId: string,
  subscriptionId: string,
  result: "approved" | "pending" | "rejected",
  now: Date,
) {
  return simulatePayment(userId, { subscriptionId, result }, { ...ctx, now });
}

/** Titular com assinatura paga e ativa (período 1: 10/01 a 10/02). */
async function activeHolder(
  suffix: string,
  packageCode: "plus" | "premium" = "plus",
  options: Parameters<typeof holder>[1] = {},
) {
  const h = await holder(suffix, options);
  const { body } = await proposal(h.userId, packageCode);
  const created = await sub(h.userId, body);
  const subscriptionId = created.subscription.id;
  if (options.twoFactor !== false) {
    await simulate(h.userId, subscriptionId, "approved", NOW0);
  }
  return { ...h, subscriptionId };
}

async function changeQuoteFor(
  userId: string,
  subscriptionId: string,
  action: "plan_change" | "addon_add",
  target: string,
  now = NOW0,
) {
  return getChangeQuote(
    userId,
    { subscriptionId, action, target },
    { ...ctx, now },
  );
}

/** Corpo válido para mudar de plano ou contratar complemento. */
async function commercialChange(
  userId: string,
  subscriptionId: string,
  action: "plan_change" | "addon_add",
  target: string,
  now = NOW0,
) {
  const quoted = await changeQuoteFor(
    userId,
    subscriptionId,
    action,
    target,
    now,
  );
  const proof = {
    quote: { hash: quoted.quoteHash, issuedAt: quoted.quote.issuedAt },
    consent: { accepted: true, termsVersion: SUBSCRIPTION_TERMS_VERSION },
  };
  return {
    quoted,
    body:
      action === "plan_change"
        ? { action, subscriptionId, toPackage: target, ...proof }
        : { action, subscriptionId, addonKey: target, ...proof },
  };
}

const change = (
  userId: string,
  body: unknown,
  key = nextKey("chg"),
  now = NOW0,
) => requestChange(userId, { body, idempotencyKey: key }, { ...ctx, now });

/** Renovação: o job cria a cobrança do próximo período e o titular a paga. */
async function renew(userId: string, subscriptionId: string, now: Date) {
  await jobAt(subscriptionId, now);
  return simulate(userId, subscriptionId, "approved", now);
}

const subRow = (id: string) =>
  prisma.saasSubscription.findUniqueOrThrow({ where: { id } });

describe("mudança de plano (D21): só no próximo período", () => {
  it("upgrade agendado vale na renovação paga e não toca cobrança nem direito do período vigente", async () => {
    const h = await activeHolder("up", "plus");
    const periodBefore = await subRow(h.subscriptionId);
    const quoted = await changeQuoteFor(
      h.userId,
      h.subscriptionId,
      "plan_change",
      "premium",
    );
    expect(quoted.quote).toMatchObject({
      fromPackage: "plus",
      lineAmountCents: 3000,
      nextRenewalCents: 3000,
      effectivePeriodStart: periodBefore.currentPeriodEnd?.toISOString(),
    });

    const { body } = await commercialChange(
      h.userId,
      h.subscriptionId,
      "plan_change",
      "premium",
    );
    const requested = await change(h.userId, body);
    expect(requested).toMatchObject({ created: true, action: "plan_change" });

    // período vigente intacto: pacote, cobrança paga e direitos
    const scheduled = await subRow(h.subscriptionId);
    expect(scheduled).toMatchObject({
      packageCode: "plus",
      pendingPackageCode: "premium",
    });
    expect(scheduled.currentPeriodEnd).toEqual(periodBefore.currentPeriodEnd);
    const firstCharge = await prisma.saasCharge.findFirstOrThrow({
      where: { subscriptionId: h.subscriptionId },
    });
    expect(firstCharge).toMatchObject({
      amountCents: 1000,
      status: "paid",
      packageCode: "plus",
    });
    expect(
      moduleByKey(await rightsOf(h.organizationId, NOW0), "erp.premium_only"),
    ).toBeUndefined();

    // histórico auditável e consulta da mudança pendente
    const ledger = await prisma.saasSubscriptionChange.findFirstOrThrow({
      where: { subscriptionId: h.subscriptionId },
    });
    expect(ledger).toMatchObject({
      kind: "plan_change",
      status: "scheduled",
      fromPackage: "plus",
      toPackage: "premium",
      requestedByUserId: h.userId,
      offerVersionId: v1,
      consentQuoteHash: body.quote.hash,
    });
    expect(ledger.effectivePeriodStart).toEqual(periodBefore.currentPeriodEnd);
    const status = await getStatus(h.userId, ctx);
    expect(status.subscriptions[0].pendingChange).toEqual({
      toPackage: "premium",
      effectivePeriodStart: periodBefore.currentPeriodEnd?.toISOString(),
    });
    expect(status.subscriptions[0].changes[0]).toMatchObject({
      kind: "plan_change",
      status: "scheduled",
    });
    expect(JSON.stringify(status)).not.toMatch(
      /requestedByUserId|consentQuoteHash|idempotencyKey/,
    );

    // a cobrança do próximo período nasce com o destino e o preço do servidor
    await jobAt(h.subscriptionId, NOW_RENEW);
    const renewal = await prisma.saasCharge.findFirstOrThrow({
      where: { subscriptionId: h.subscriptionId, status: "open" },
    });
    expect(renewal).toMatchObject({
      packageCode: "premium",
      amountCents: 3000,
    });
    // sem pagamento confirmado o direito do destino não existe
    expect(await subRow(h.subscriptionId)).toMatchObject({
      packageCode: "plus",
    });
    expect(
      moduleByKey(
        await rightsOf(h.organizationId, NOW_RENEW),
        "erp.premium_only",
      ),
    ).toBeUndefined();

    const paid = await simulate(
      h.userId,
      h.subscriptionId,
      "approved",
      NOW_RENEW,
    );
    expect(paid.subscription).toMatchObject({
      packageCode: "premium",
      pendingChange: null,
      status: "active",
    });
    // D32: pago antes do fim do período, o Premium ainda NÃO vale
    expect(
      moduleByKey(
        await rightsOf(h.organizationId, NOW_RENEW),
        "erp.premium_only",
      ),
    ).toBeUndefined();
    expect(
      moduleByKey(
        await rightsOf(h.organizationId, AFTER_START),
        "erp.premium_only",
      )?.access,
    ).toBe("operate");
    expect(
      await prisma.saasSubscriptionChange.findUniqueOrThrow({
        where: { id: ledger.id },
      }),
    ).toMatchObject({ status: "applied", resolvedChargeId: renewal.id });
    // a cobrança anterior continua com o preço congelado
    expect(
      (
        await prisma.saasCharge.findUniqueOrThrow({
          where: { id: firstCharge.id },
        })
      ).amountCents,
    ).toBe(1000);
    expect(
      await prisma.saasGrantEvent.count({
        where: {
          organizationId: h.organizationId,
          kind: "subscription_package_changed",
        },
      }),
    ).toBe(1);
  });

  it("downgrade agendado e confirmado preserva dados e histórico (D2)", async () => {
    const h = await activeHolder("down", "premium");
    const { body } = await commercialChange(
      h.userId,
      h.subscriptionId,
      "plan_change",
      "plus",
    );
    await change(h.userId, body);
    expect(await subRow(h.subscriptionId)).toMatchObject({
      packageCode: "premium",
      pendingPackageCode: "plus",
    });
    // até pagar, o Premium segue operando
    expect(
      moduleByKey(await rightsOf(h.organizationId, NOW0), "erp.premium_only")
        ?.access,
    ).toBe("operate");

    await renew(h.userId, h.subscriptionId, NOW_RENEW);
    expect(await subRow(h.subscriptionId)).toMatchObject({
      packageCode: "plus",
      pendingPackageCode: null,
    });
    // D32: pago antes do fim do período, o Premium segue valendo até o fim dele
    expect(
      moduleByKey(
        await rightsOf(h.organizationId, NOW_RENEW),
        "erp.premium_only",
      )?.access,
    ).toBe("operate");
    const after = await rightsOf(h.organizationId, AFTER_START);
    // nada é apagado: o que só o Premium tinha fica em leitura e exportação
    expect(moduleByKey(after, "erp.premium_only")?.access).toBe("read_export");
    expect(moduleByKey(after, "erp.processos")?.limits.openCases).toBe(100);
    const charges = await prisma.saasCharge.findMany({
      where: { subscriptionId: h.subscriptionId },
      orderBy: { periodStart: "asc" },
    });
    expect(
      charges.map((c) => [c.packageCode, c.amountCents, c.status]),
    ).toEqual([
      ["premium", 3000, "paid"],
      ["plus", 1000, "paid"],
    ]);
    expect(
      (
        await prisma.saasSubscriptionChange.findFirstOrThrow({
          where: { subscriptionId: h.subscriptionId, kind: "plan_change" },
        })
      ).status,
    ).toBe("applied");
  });

  it("pagamento pendente, recusado ou em atraso não libera o plano novo e a régua segue", async () => {
    const h = await activeHolder("falha", "plus");
    const { body } = await commercialChange(
      h.userId,
      h.subscriptionId,
      "plan_change",
      "premium",
    );
    await change(h.userId, body);
    await jobAt(h.subscriptionId, NOW_RENEW);

    for (const result of ["pending", "rejected"] as const) {
      const out = await simulate(h.userId, h.subscriptionId, result, NOW_RENEW);
      expect(out.subscription).toMatchObject({
        packageCode: "plus",
        pendingChange: { toPackage: "premium" },
      });
    }
    expect(
      moduleByKey(
        await rightsOf(h.organizationId, NOW_RENEW),
        "erp.premium_only",
      ),
    ).toBeUndefined();

    // o período acaba sem pagamento: régua existente, sem direito novo
    await jobAt(h.subscriptionId, new Date("2032-02-11T12:00:00Z"));
    expect(await subRow(h.subscriptionId)).toMatchObject({
      status: "past_due",
      packageCode: "plus",
      pendingPackageCode: "premium",
    });
    expect(
      moduleByKey(
        await rightsOf(h.organizationId, new Date("2032-02-11T12:00:00Z")),
        "erp.premium_only",
      ),
    ).toBeUndefined();
    await jobAt(h.subscriptionId, new Date("2032-02-17T12:00:00Z"));
    expect((await subRow(h.subscriptionId)).status).toBe("suspended");
    expect(
      moduleByKey(
        await rightsOf(h.organizationId, new Date("2032-02-17T12:00:00Z")),
        "erp.premium_only",
      ),
    ).toBeUndefined();
  });

  it("desfazer o agendamento mantém o plano e fica no histórico; novo agendamento é permitido", async () => {
    const h = await activeHolder("cancela", "premium");
    const first = await commercialChange(
      h.userId,
      h.subscriptionId,
      "plan_change",
      "plus",
    );
    await change(h.userId, first.body);
    await change(h.userId, {
      action: "plan_change_cancel",
      subscriptionId: h.subscriptionId,
    });
    expect(await subRow(h.subscriptionId)).toMatchObject({
      packageCode: "premium",
      pendingPackageCode: null,
    });
    const history = await prisma.saasSubscriptionChange.findMany({
      where: { subscriptionId: h.subscriptionId },
      orderBy: { createdAt: "asc" },
    });
    expect(history.map((c) => [c.kind, c.status])).toEqual([
      ["plan_change", "cancelled"],
      ["plan_change_cancel", "applied"],
    ]);
    // não há o que desfazer de novo
    await expect(
      change(h.userId, {
        action: "plan_change_cancel",
        subscriptionId: h.subscriptionId,
      }),
    ).rejects.toMatchObject({ code: "NO_CHANGE" });
    const again = await commercialChange(
      h.userId,
      h.subscriptionId,
      "plan_change",
      "plus",
    );
    await expect(change(h.userId, again.body)).resolves.toMatchObject({
      created: true,
    });
  });

  it("repetir o pedido com a mesma chave não duplica; a mesma chave com outra cotação é conflito", async () => {
    const h = await activeHolder("idem", "plus");
    const { body } = await commercialChange(
      h.userId,
      h.subscriptionId,
      "plan_change",
      "premium",
    );
    const key = nextKey("same");
    const first = await change(h.userId, body, key);
    const again = await change(h.userId, body, key);
    expect(again).toMatchObject({ created: false, changeId: first.changeId });
    expect(
      await prisma.saasSubscriptionChange.count({
        where: { subscriptionId: h.subscriptionId },
      }),
    ).toBe(1);
    const later = new Date(NOW0.getTime() + 1000);
    const other = await commercialChange(
      h.userId,
      h.subscriptionId,
      "plan_change",
      "premium",
      later,
    );
    await expect(
      change(h.userId, other.body, key, later),
    ).rejects.toMatchObject({
      code: "IDEMPOTENCY_CONFLICT",
    });
    // mesmo plano que o vigente: nada a mudar
    await expect(
      changeQuoteFor(h.userId, h.subscriptionId, "plan_change", "plus"),
    ).rejects.toMatchObject({ code: "NO_CHANGE" });
  });

  it("duas solicitações simultâneas geram um único agendamento", async () => {
    const h = await activeHolder("corrida-plano", "plus");
    const a = await commercialChange(
      h.userId,
      h.subscriptionId,
      "plan_change",
      "premium",
    );
    const b = await commercialChange(
      h.userId,
      h.subscriptionId,
      "plan_change",
      "premium",
    );
    const results = await Promise.allSettled([
      change(h.userId, a.body, nextKey("pa")),
      change(h.userId, b.body, nextKey("pb")),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(
      (results.find((r) => r.status === "rejected") as PromiseRejectedResult)
        .reason,
    ).toMatchObject({
      code: "CHANGE_ALREADY_SCHEDULED",
    });
    expect(
      await prisma.saasSubscriptionChange.count({
        where: {
          subscriptionId: h.subscriptionId,
          kind: "plan_change",
          status: "scheduled",
        },
      }),
    ).toBe(1);
    expect(
      await prisma.saasSubscription.count({
        where: { organizationId: h.organizationId },
      }),
    ).toBe(1);
  });

  it("depois que a cobrança do próximo período existe, a mudança fica travada", async () => {
    const h = await activeHolder("travada", "plus");
    await jobAt(h.subscriptionId, NOW_RENEW);
    await expect(
      changeQuoteFor(
        h.userId,
        h.subscriptionId,
        "plan_change",
        "premium",
        NOW_RENEW,
      ),
    ).rejects.toMatchObject({ code: "CHANGE_LOCKED" });
    await expect(
      changeQuoteFor(
        h.userId,
        h.subscriptionId,
        "addon_add",
        "extra_cases",
        NOW_RENEW,
      ),
    ).rejects.toMatchObject({ code: "CHANGE_LOCKED" });
    // pago o período, o seguinte volta a aceitar pedidos
    await simulate(h.userId, h.subscriptionId, "approved", NOW_RENEW);
    const { body } = await commercialChange(
      h.userId,
      h.subscriptionId,
      "plan_change",
      "premium",
      NOW_RENEW,
    );
    await expect(
      change(h.userId, body, nextKey("ok"), NOW_RENEW),
    ).resolves.toMatchObject({
      created: true,
      effectivePeriodStart: PERIOD_2_END,
    });
  });
});

describe("complementos (D26)", () => {
  it("incompatível ou desconhecido é recusado; sem assinatura paga não há complemento", async () => {
    const plus = await activeHolder("addon-compat", "plus");
    await expect(
      changeQuoteFor(
        plus.userId,
        plus.subscriptionId,
        "addon_add",
        "extra_module",
      ),
    ).rejects.toMatchObject({ code: "ADDON_INCOMPATIBLE" });
    await expect(
      changeQuoteFor(
        plus.userId,
        plus.subscriptionId,
        "addon_add",
        "nao_existe",
      ),
    ).rejects.toMatchObject({ code: "ADDON_UNKNOWN" });

    // organização sem assinatura (apenas Free) e assinatura ainda pendente
    const free = await holder("addon-free");
    await expect(
      changeQuoteFor(
        free.userId,
        "sub-que-nao-existe",
        "addon_add",
        "extra_cases",
      ),
    ).rejects.toMatchObject({ code: "SUBSCRIPTION_NOT_FOUND" });
    const pending = await holder("addon-pendente");
    const created = await sub(
      pending.userId,
      (await proposal(pending.userId, "plus")).body,
    );
    await expect(
      changeQuoteFor(
        pending.userId,
        created.subscription.id,
        "addon_add",
        "extra_cases",
      ),
    ).rejects.toMatchObject({ code: "CHANGE_NOT_ALLOWED" });
    // e o banco recusa por baixo do pano
    await expect(
      prisma.saasSubscriptionAddon.create({
        data: {
          subscriptionId: created.subscription.id,
          organizationId: pending.organizationId,
          productId,
          offerVersionId: v1,
          addonKey: "extra_cases",
          effectiveFromPeriodStart: new Date("2032-02-10T03:00:00Z"),
          changeId: "x",
        },
      }),
    ).rejects.toThrow(/saas_addon_needs_paid_subscription/);
  });

  it("complemento não pago não dá direito; pago entra com a renovação e acompanha o período", async () => {
    const h = await activeHolder("addon-ciclo", "plus");
    const { body, quoted } = await commercialChange(
      h.userId,
      h.subscriptionId,
      "addon_add",
      "extra_cases",
    );
    expect(quoted.quote).toMatchObject({
      lineAmountCents: 500,
      nextRenewalCents: 1500,
    });
    await expect(change(h.userId, body)).resolves.toMatchObject({
      created: true,
    });

    // agendado: sem direito e sem cobrança no período vigente
    const row = await prisma.saasSubscriptionAddon.findFirstOrThrow({
      where: { subscriptionId: h.subscriptionId },
    });
    expect(row).toMatchObject({ addonKey: "extra_cases", status: "scheduled" });
    expect(
      moduleByKey(await rightsOf(h.organizationId, NOW0), "erp.processos")
        ?.limits.openCases,
    ).toBe(100);
    expect(
      await prisma.saasCharge.count({
        where: { subscriptionId: h.subscriptionId },
      }),
    ).toBe(1);

    // cobrança do próximo período traz a linha; ainda sem pagamento, sem direito
    await jobAt(h.subscriptionId, NOW_RENEW);
    const renewal = await prisma.saasCharge.findFirstOrThrow({
      where: { subscriptionId: h.subscriptionId, status: "open" },
    });
    expect(renewal.amountCents).toBe(1500);
    expect(
      (renewal.lines as { code: string; amountCents: number }[]).map((l) => [
        l.code,
        l.amountCents,
      ]),
    ).toEqual([
      ["plus.monthly", 1000],
      ["addon.extra_cases.monthly", 500],
    ]);
    await simulate(h.userId, h.subscriptionId, "rejected", NOW_RENEW);
    expect(
      (
        await prisma.saasSubscriptionAddon.findUniqueOrThrow({
          where: { id: row.id },
        })
      ).status,
    ).toBe("scheduled");
    expect(
      moduleByKey(await rightsOf(h.organizationId, NOW_RENEW), "erp.processos")
        ?.limits.openCases,
    ).toBe(100);

    // pago: o complemento vale e o limite soma
    await simulate(h.userId, h.subscriptionId, "approved", NOW_RENEW);
    expect(
      await prisma.saasSubscriptionAddon.findUniqueOrThrow({
        where: { id: row.id },
      }),
    ).toMatchObject({ status: "active" });
    // D32: pago antes do fim do período, o complemento só soma a partir dele
    expect(
      moduleByKey(await rightsOf(h.organizationId, NOW_RENEW), "erp.processos")
        ?.limits.openCases,
    ).toBe(100);
    expect(
      moduleByKey(
        await rightsOf(h.organizationId, AFTER_START),
        "erp.processos",
      )?.limits.openCases,
    ).toBe(150);
    expect(
      await prisma.saasSubscriptionChange.findUniqueOrThrow({
        where: { id: row.changeId },
      }),
    ).toMatchObject({ status: "applied" });

    // duplicar o mesmo complemento é recusado — desde o Bug-037, já na
    // cotação (antes ela saía e só a contratação recusava)
    await expect(
      changeQuoteFor(
        h.userId,
        h.subscriptionId,
        "addon_add",
        "extra_cases",
        NOW_RENEW,
      ),
    ).rejects.toMatchObject({ code: "ADDON_ALREADY_CONTRACTED" });

    // remoção: segue valendo até o fim do período pago, sai da próxima cobrança
    await change(
      h.userId,
      {
        action: "addon_remove",
        subscriptionId: h.subscriptionId,
        addonKey: "extra_cases",
      },
      nextKey("rm"),
      NOW_RENEW,
    );
    expect(
      (
        await prisma.saasSubscriptionAddon.findUniqueOrThrow({
          where: { id: row.id },
        })
      ).status,
    ).toBe("removal_scheduled");
    expect(
      moduleByKey(
        await rightsOf(h.organizationId, AFTER_START),
        "erp.processos",
      )?.limits.openCases,
    ).toBe(150);
    await jobAt(h.subscriptionId, NOW_RENEW_2);
    const third = await prisma.saasCharge.findFirstOrThrow({
      where: { subscriptionId: h.subscriptionId, status: "open" },
    });
    expect(third.amountCents).toBe(1000);
    await simulate(h.userId, h.subscriptionId, "approved", NOW_RENEW_2);
    const ended = await prisma.saasSubscriptionAddon.findUniqueOrThrow({
      where: { id: row.id },
    });
    expect(ended.status).toBe("ended");
    expect(ended.endsAt).not.toBeNull();
    // D32: o período já pago segue com o complemento até o fim dele
    expect(
      moduleByKey(
        await rightsOf(h.organizationId, NOW_RENEW_2),
        "erp.processos",
      )?.limits.openCases,
    ).toBe(150);
    expect(
      moduleByKey(
        await rightsOf(h.organizationId, AFTER_START_2),
        "erp.processos",
      )?.limits.openCases,
    ).toBe(100);
    // histórico preservado: contratação e remoção
    const history = await prisma.saasSubscriptionChange.findMany({
      where: { subscriptionId: h.subscriptionId, addonKey: "extra_cases" },
      orderBy: { createdAt: "asc" },
    });
    expect(history.map((c) => [c.kind, c.status])).toEqual([
      ["addon_add", "applied"],
      ["addon_remove", "applied"],
    ]);
  });

  it("cancelar antes da cobrança desfaz o agendamento; duas contratações simultâneas geram uma", async () => {
    const h = await activeHolder("addon-cancela", "plus");
    const first = await commercialChange(
      h.userId,
      h.subscriptionId,
      "addon_add",
      "extra_cases",
    );
    await change(h.userId, first.body);
    await change(h.userId, {
      action: "addon_remove",
      subscriptionId: h.subscriptionId,
      addonKey: "extra_cases",
    });
    expect(
      (
        await prisma.saasSubscriptionAddon.findFirstOrThrow({
          where: { subscriptionId: h.subscriptionId },
        })
      ).status,
    ).toBe("cancelled");
    await expect(
      change(h.userId, {
        action: "addon_remove",
        subscriptionId: h.subscriptionId,
        addonKey: "extra_cases",
      }),
    ).rejects.toMatchObject({ code: "ADDON_NOT_CONTRACTED" });

    const a = await commercialChange(
      h.userId,
      h.subscriptionId,
      "addon_add",
      "extra_cases",
    );
    const b = await commercialChange(
      h.userId,
      h.subscriptionId,
      "addon_add",
      "extra_cases",
    );
    const results = await Promise.allSettled([
      change(h.userId, a.body, nextKey("aa")),
      change(h.userId, b.body, nextKey("ab")),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(
      (results.find((r) => r.status === "rejected") as PromiseRejectedResult)
        .reason,
    ).toMatchObject({
      code: "ADDON_ALREADY_CONTRACTED",
    });
    expect(
      await prisma.saasSubscriptionAddon.count({
        where: {
          subscriptionId: h.subscriptionId,
          status: { in: ["scheduled", "active", "removal_scheduled"] },
        },
      }),
    ).toBe(1);
  });

  it("Bug-037: 2º clique com a cotação de antes recebe 'já contratado', não 'cotação não confere'", async () => {
    // O desfecho da corrida que fazia o teste acima falhar 1 em 5, sem sorte:
    // as duas cotações saem antes; a 1ª contratação grava; só então a 2ª
    // confirma. Antes da correção: QUOTE_MISMATCH (a renovação já mudou).
    const h = await activeHolder("addon-bug037", "plus");
    const a = await commercialChange(
      h.userId,
      h.subscriptionId,
      "addon_add",
      "extra_cases",
    );
    const b = await commercialChange(
      h.userId,
      h.subscriptionId,
      "addon_add",
      "extra_cases",
    );
    await change(h.userId, a.body, nextKey("b37a"));
    await expect(
      change(h.userId, b.body, nextKey("b37b")),
    ).rejects.toMatchObject({ code: "ADDON_ALREADY_CONTRACTED" });
    // e a cotação nova também já diz que está contratado
    await expect(
      commercialChange(h.userId, h.subscriptionId, "addon_add", "extra_cases"),
    ).rejects.toMatchObject({ code: "ADDON_ALREADY_CONTRACTED" });
  });

  it("mudar de plano com complemento incompatível exige remover antes", async () => {
    const h = await activeHolder("addon-troca", "premium");
    const addon = await commercialChange(
      h.userId,
      h.subscriptionId,
      "addon_add",
      "extra_module",
    );
    await change(h.userId, addon.body);
    await expect(
      changeQuoteFor(h.userId, h.subscriptionId, "plan_change", "plus"),
    ).rejects.toMatchObject({ code: "ADDON_INCOMPATIBLE" });
    // a remoção do complemento ainda não pago libera a mudança
    await change(h.userId, {
      action: "addon_remove",
      subscriptionId: h.subscriptionId,
      addonKey: "extra_module",
    });
    const { body } = await commercialChange(
      h.userId,
      h.subscriptionId,
      "plan_change",
      "plus",
    );
    await expect(change(h.userId, body)).resolves.toMatchObject({
      created: true,
    });
    // e com a mudança agendada, o complemento só Premium já não se contrata
    await expect(
      changeQuoteFor(h.userId, h.subscriptionId, "addon_add", "extra_module"),
    ).rejects.toMatchObject({ code: "ADDON_INCOMPATIBLE" });
  });

  it("falha na renovação: o complemento e o plano novo não chegam, e na leitura o complemento para", async () => {
    const h = await activeHolder("addon-falha", "plus");
    const addon = await commercialChange(
      h.userId,
      h.subscriptionId,
      "addon_add",
      "extra_cases",
    );
    await change(h.userId, addon.body);
    await renew(h.userId, h.subscriptionId, NOW_RENEW);
    expect(
      moduleByKey(
        await rightsOf(h.organizationId, AFTER_START),
        "erp.processos",
      )?.limits.openCases,
    ).toBe(150);

    // próximo período sem pagamento: 11/03 atraso, 15/03 leitura
    await jobAt(h.subscriptionId, NOW_RENEW_2);
    const readOnlyAt = new Date("2032-03-15T12:00:00Z");
    await jobAt(h.subscriptionId, readOnlyAt);
    expect((await subRow(h.subscriptionId)).status).toBe("read_only");
    const view = await rightsOf(h.organizationId, readOnlyAt);
    // em leitura não há crescimento: o complemento (+50) para, o pacote fica
    expect(moduleByKey(view, "erp.processos")?.limits.openCases).toBe(100);
    // nada foi apagado
    expect(
      (
        await prisma.saasSubscriptionAddon.findFirstOrThrow({
          where: { subscriptionId: h.subscriptionId },
        })
      ).status,
    ).toBe("active");
    expect(
      await prisma.saasSubscriptionChange.count({
        where: { subscriptionId: h.subscriptionId },
      }),
    ).toBe(1);
  });

  it("assinatura encerrada fecha agendamentos e complementos sem apagar o histórico", async () => {
    const h = await activeHolder("addon-fim", "plus");
    const addon = await commercialChange(
      h.userId,
      h.subscriptionId,
      "addon_add",
      "extra_cases",
    );
    await change(h.userId, addon.body);
    const plan = await commercialChange(
      h.userId,
      h.subscriptionId,
      "plan_change",
      "premium",
    );
    await change(h.userId, plan.body);
    const charge = await prisma.saasCharge.findFirstOrThrow({
      where: { subscriptionId: h.subscriptionId, status: "paid" },
    });
    await prisma.$transaction((tx) =>
      applySubscriptionEvent(tx, {
        subscriptionId: h.subscriptionId,
        event: { type: "REFUND_CONFIRMED", chargeId: charge.id },
        now: NOW0,
        source: "admin",
        dedupKey: nextKey("refund"),
      }),
    );
    expect((await subRow(h.subscriptionId)).status).toBe("refunded");
    const rows = await prisma.saasSubscriptionChange.findMany({
      where: { subscriptionId: h.subscriptionId },
    });
    expect(rows.every((c) => c.status === "cancelled")).toBe(true);
    expect(
      (
        await prisma.saasSubscriptionAddon.findFirstOrThrow({
          where: { subscriptionId: h.subscriptionId },
        })
      ).status,
    ).toBe("cancelled");
  });
});

describe("mudanças: segurança e isolamento", () => {
  it("IDOR, preço adulterado, campos do navegador, 2FA e modo desligado", async () => {
    const owner = await activeHolder("chg-dono", "plus");
    const intruder = await activeHolder("chg-intruso", "plus");
    const { body } = await commercialChange(
      owner.userId,
      owner.subscriptionId,
      "plan_change",
      "premium",
    );

    // assinatura de outra organização some como inexistente (cotação e pedido)
    await expect(
      changeQuoteFor(
        intruder.userId,
        owner.subscriptionId,
        "plan_change",
        "premium",
      ),
    ).rejects.toMatchObject({ code: "SUBSCRIPTION_NOT_FOUND" });
    await expect(change(intruder.userId, body)).rejects.toMatchObject({
      code: "SUBSCRIPTION_NOT_FOUND",
    });
    await expect(
      change(intruder.userId, {
        action: "addon_remove",
        subscriptionId: owner.subscriptionId,
        addonKey: "extra_cases",
      }),
    ).rejects.toMatchObject({ code: "SUBSCRIPTION_NOT_FOUND" });
    await expect(
      change(intruder.userId, {
        action: "plan_change_cancel",
        subscriptionId: owner.subscriptionId,
      }),
    ).rejects.toMatchObject({ code: "SUBSCRIPTION_NOT_FOUND" });

    // cotação de outra organização apresentada pelo titular, hash trocado e valor forjado
    const theirs = await commercialChange(
      intruder.userId,
      intruder.subscriptionId,
      "plan_change",
      "premium",
    );
    await expect(
      change(owner.userId, { ...body, quote: theirs.body.quote }),
    ).rejects.toMatchObject({ code: "QUOTE_MISMATCH" });
    const forged = changeQuoteHash({
      organizationId: owner.organizationId,
      productId,
      offerVersionId: v1,
      subscriptionId: owner.subscriptionId,
      action: "plan_change",
      target: "premium",
      fromPackage: "plus",
      effectivePeriodStart: (
        await subRow(owner.subscriptionId)
      ).currentPeriodEnd!.toISOString(),
      lineAmountCents: 1,
      nextRenewalCents: 1,
      activation: "renewal",
      immediateCents: null,
      currency: "BRL",
      termsVersion: SUBSCRIPTION_TERMS_VERSION,
      issuedAt: body.quote.issuedAt,
      expiresAt: "",
    });
    await expect(
      change(owner.userId, { ...body, quote: { ...body.quote, hash: forged } }),
    ).rejects.toMatchObject({ code: "QUOTE_MISMATCH" });
    await expect(
      change(
        owner.userId,
        body,
        nextKey("late"),
        new Date(NOW0.getTime() + QUOTE_TTL_MS + 1000),
      ),
    ).rejects.toMatchObject({ code: "QUOTE_EXPIRED" });
    await expect(
      change(owner.userId, {
        ...body,
        consent: { accepted: true, termsVersion: "antigos" },
      }),
    ).rejects.toMatchObject({ code: "TERMS_NOT_ACCEPTED" });

    // o navegador não manda preço, desconto, moeda nem organização
    for (const extra of [
      { amountCents: 1 },
      { discountCents: 100 },
      { currency: "BRL" },
      { organizationId: intruder.organizationId },
    ]) {
      await expect(
        change(owner.userId, { ...body, ...extra }),
      ).rejects.toThrow();
    }
    await expect(
      change(owner.userId, {
        ...body,
        consent: { accepted: false, termsVersion: SUBSCRIPTION_TERMS_VERSION },
      }),
    ).rejects.toThrow();
    await expect(
      requestChange(owner.userId, { body, idempotencyKey: "curta" }, ctx),
    ).rejects.toThrow();

    // sem 2FA não muda; com o modo desligado nada existe
    const noTwoFactor = await holder("chg-sem-2fa", { twoFactor: false });
    await expect(change(noTwoFactor.userId, body)).rejects.toMatchObject({
      code: "TWO_FACTOR_REQUIRED",
    });
    await expect(
      requestChange(
        owner.userId,
        { body, idempotencyKey: nextKey("off") },
        { now: NOW0, mode: "off" },
      ),
    ).rejects.toMatchObject({ code: "BILLING_DISABLED" });
    vi.stubEnv("NODE_ENV", "production");
    await expect(
      getChangeQuote(
        owner.userId,
        {
          subscriptionId: owner.subscriptionId,
          action: "plan_change",
          target: "premium",
        },
        ctx,
      ),
    ).rejects.toMatchObject({ code: "BILLING_DISABLED" });
    vi.unstubAllEnvs();

    // nada foi gravado em nome do titular nem tocou a agência
    expect(
      await prisma.saasSubscriptionChange.count({
        where: { subscriptionId: owner.subscriptionId },
      }),
    ).toBe(0);
    expect(
      await prisma.saasSubscription.findUniqueOrThrow({
        where: { id: owner.subscriptionId },
      }),
    ).toMatchObject({ pendingPackageCode: null });
    expect(await prisma.invoice.count()).toBe(invoicesBefore);
    expect(await prisma.payment.count()).toBe(paymentsBefore);
    expect(await prisma.tenant.count()).toBe(tenantsBefore);
  });

  it("o banco recusa por baixo do pano: linha sem contratação, preço, compatibilidade, apagar e reescrever", async () => {
    const h = await activeHolder("chg-banco", "plus");
    const s = await subRow(h.subscriptionId);
    const next = new Date(
      s.currentPeriodEnd!.getTime() + 30 * 24 * 60 * 60 * 1000,
    );
    const lines = (code: string, amount: number) => [
      { code: "plus.monthly", description: "x", amountCents: 1000 },
      { code, description: "x", amountCents: amount },
    ];
    const charge = (code: string, amount: number, extra = {}) =>
      prisma.saasCharge.create({
        data: {
          subscriptionId: h.subscriptionId,
          offerVersionId: v1,
          organizationId: h.organizationId,
          packageCode: "plus",
          billingCycle: "monthly",
          periodStart: s.currentPeriodEnd!,
          periodEnd: next,
          dueAt: s.currentPeriodEnd!,
          amountCents: 1000 + amount,
          lines: lines(code, amount),
          ...extra,
        },
      });
    // linha de complemento não contratado
    await expect(charge("addon.extra_cases.monthly", 500)).rejects.toThrow(
      /saas_charge_addon_not_contracted/,
    );
    const add = await commercialChange(
      h.userId,
      h.subscriptionId,
      "addon_add",
      "extra_cases",
    );
    await change(h.userId, add.body);
    await expect(charge("addon.extra_cases.monthly", 499)).rejects.toThrow(
      /saas_charge_addon_price_mismatch/,
    );
    await expect(charge("addon.extra_cases.yearly", 500)).rejects.toThrow(
      /saas_charge_addon_invalid/,
    );
    await expect(charge("addon.inexistente.monthly", 500)).rejects.toThrow(
      /saas_charge_addon_invalid/,
    );
    // preço do pacote continua sendo o do snapshot, com ou sem complemento
    await expect(
      prisma.saasCharge.create({
        data: {
          subscriptionId: h.subscriptionId,
          offerVersionId: v1,
          organizationId: h.organizationId,
          packageCode: "plus",
          billingCycle: "monthly",
          periodStart: s.currentPeriodEnd!,
          periodEnd: next,
          dueAt: s.currentPeriodEnd!,
          amountCents: 1200,
          lines: lines("addon.extra_cases.monthly", 500).map((l, i) =>
            i === 0 ? { ...l, amountCents: 700 } : l,
          ),
        },
      }),
    ).rejects.toThrow(/saas_charge_price_mismatch/);

    const row = await prisma.saasSubscriptionAddon.findFirstOrThrow({
      where: { subscriptionId: h.subscriptionId },
    });
    await expect(
      prisma.saasSubscriptionAddon.update({
        where: { id: row.id },
        data: { status: "active", startedAt: NOW0 },
      }),
    ).rejects.toThrow(/saas_addon_unpaid/);
    await expect(
      prisma.saasSubscriptionAddon.update({
        where: { id: row.id },
        data: { addonKey: "outro" },
      }),
    ).rejects.toThrow(/saas_addon_frozen/);
    await expect(
      prisma.saasSubscriptionAddon.create({
        data: {
          subscriptionId: h.subscriptionId,
          organizationId: h.organizationId,
          productId,
          offerVersionId: v1,
          addonKey: "extra_cases",
          effectiveFromPeriodStart: s.currentPeriodEnd!,
          changeId: "y",
        },
      }),
    ).rejects.toThrow(
      /Unique constraint|saasSubscriptionAddon_live_key|duplicate/i,
    );
    await expect(
      prisma.$executeRawUnsafe(
        `DELETE FROM "SaasSubscriptionAddon" WHERE "id" = $1`,
        row.id,
      ),
    ).rejects.toThrow(/saas_ledger_immutable/);
    await expect(
      prisma.$executeRawUnsafe(
        `TRUNCATE TABLE "SaasSubscriptionChange" CASCADE`,
      ),
    ).rejects.toThrow(/saas_ledger_immutable/);
    const ledger = await prisma.saasSubscriptionChange.findFirstOrThrow({
      where: { subscriptionId: h.subscriptionId },
    });
    await expect(
      prisma.saasSubscriptionChange.update({
        where: { id: ledger.id },
        data: { addonKey: "outro" },
      }),
    ).rejects.toThrow(/saas_change_frozen/);
    await prisma.saasSubscriptionChange.update({
      where: { id: ledger.id },
      data: { status: "cancelled", resolvedAt: NOW0 },
    });
    await expect(
      prisma.saasSubscriptionChange.update({
        where: { id: ledger.id },
        data: { status: "scheduled", resolvedAt: null },
      }),
    ).rejects.toThrow(/saas_change_resolved_is_final/);
    // pacote agendado igual ao vigente é recusado pela restrição
    await expect(
      prisma.saasSubscription.update({
        where: { id: h.subscriptionId },
        data: { pendingPackageCode: "plus" },
      }),
    ).rejects.toThrow(/pending_differs|check/i);
  });
});

// ---------------------------------------------------------------------------
// Correções da auditoria 015.5 (A1–A5): cada teste reproduz o achado
// ---------------------------------------------------------------------------

const counts = async (subscriptionId: string) => ({
  changes: await prisma.saasSubscriptionChange.count({
    where: { subscriptionId },
  }),
  events: await prisma.saasBillingEvent.count({ where: { subscriptionId } }),
  addons: await prisma.saasSubscriptionAddon.count({
    where: { subscriptionId },
  }),
});

const customerEvent = (
  subscriptionId: string,
  type: "CANCEL_REQUESTED" | "CANCEL_REVOKED",
  now: Date,
) =>
  prisma.$transaction((tx) =>
    applySubscriptionEvent(tx, {
      subscriptionId,
      event: { type },
      now,
      source: "customer",
      dedupKey: nextKey(`evt-${type}`),
    }),
  );

describe("A1: plano agendado desfeito com complemento que só cabe no destino", () => {
  it("é recusado sem escrita parcial e libera depois de remover o complemento", async () => {
    const h = await activeHolder("a1", "plus");
    const plan = await commercialChange(
      h.userId,
      h.subscriptionId,
      "plan_change",
      "premium",
    );
    await change(h.userId, plan.body);
    const addon = await commercialChange(
      h.userId,
      h.subscriptionId,
      "addon_add",
      "extra_module",
    );
    await change(h.userId, addon.body);

    const before = await counts(h.subscriptionId);
    await expect(
      change(h.userId, {
        action: "plan_change_cancel",
        subscriptionId: h.subscriptionId,
      }),
    ).rejects.toMatchObject({ code: "ADDON_INCOMPATIBLE" });
    expect(await counts(h.subscriptionId)).toEqual(before);
    expect(await subRow(h.subscriptionId)).toMatchObject({
      pendingPackageCode: "premium",
    });
    expect(
      (
        await prisma.saasSubscriptionChange.findFirstOrThrow({
          where: { subscriptionId: h.subscriptionId, kind: "plan_change" },
        })
      ).status,
    ).toBe("scheduled");

    await change(h.userId, {
      action: "addon_remove",
      subscriptionId: h.subscriptionId,
      addonKey: "extra_module",
    });
    await expect(
      change(h.userId, {
        action: "plan_change_cancel",
        subscriptionId: h.subscriptionId,
      }),
    ).resolves.toMatchObject({ created: true });
    // e a renovação sai normal
    await jobAt(h.subscriptionId, NOW_RENEW);
    expect(
      (
        await prisma.saasCharge.findFirstOrThrow({
          where: { subscriptionId: h.subscriptionId, status: "open" },
        })
      ).amountCents,
    ).toBe(1000);
  });

  it("renovação que não pode ser cobrada vira pendência auditável, uma por período, e não derruba o job", async () => {
    const h = await activeHolder("a1-renova", "plus");
    const plan = await commercialChange(
      h.userId,
      h.subscriptionId,
      "plan_change",
      "premium",
    );
    await change(h.userId, plan.body);
    const addon = await commercialChange(
      h.userId,
      h.subscriptionId,
      "addon_add",
      "extra_module",
    );
    await change(h.userId, addon.body);
    // estado incoerente forçado por SQL direto (o pacote agendado e o registro
    // do agendamento somem juntos; o banco exige que andem juntos)
    await prisma.$transaction(async (tx) => {
      await tx.$executeRawUnsafe(
        `UPDATE "SaasSubscriptionChange" SET "status" = 'cancelled', "resolvedAt" = now() WHERE "subscriptionId" = $1 AND "kind" = 'plan_change'`,
        h.subscriptionId,
      );
      await tx.saasSubscription.update({
        where: { id: h.subscriptionId },
        data: { pendingPackageCode: null },
      });
    });

    for (let round = 0; round < 2; round += 1) {
      const result = await jobAt(h.subscriptionId, NOW_RENEW);
      expect(result.failures).toEqual([]);
      expect(result.renewalCharges).toBe(0);
    }
    const items = await prisma.saasReconciliationItem.findMany({
      where: {
        subscriptionId: h.subscriptionId,
        kind: "renewal_charge_failed",
      },
    });
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({
      status: "open",
      detail: { code: "ADDON_INCOMPATIBLE" },
    });
    expect(
      await prisma.saasCharge.count({
        where: { subscriptionId: h.subscriptionId },
      }),
    ).toBe(1);
  });
});

describe("A2: cancelar a assinatura com plano agendado", () => {
  it("fecha o registro do agendamento, mantém o histórico coerente e não trava o índice", async () => {
    const h = await activeHolder("a2", "plus");
    const plan = await commercialChange(
      h.userId,
      h.subscriptionId,
      "plan_change",
      "premium",
    );
    await change(h.userId, plan.body);

    await customerEvent(h.subscriptionId, "CANCEL_REQUESTED", NOW0);
    expect(await subRow(h.subscriptionId)).toMatchObject({
      status: "cancel_at_period_end",
      pendingPackageCode: null,
    });
    const closed = await prisma.saasSubscriptionChange.findFirstOrThrow({
      where: { subscriptionId: h.subscriptionId, kind: "plan_change" },
    });
    expect(closed.status).toBe("cancelled");
    expect(closed.resolvedAt).not.toBeNull();

    await customerEvent(h.subscriptionId, "CANCEL_REVOKED", NOW0);
    const status = await getStatus(h.userId, ctx);
    expect(status.subscriptions[0].pendingChange).toBeNull();
    expect(status.subscriptions[0].changes.map((c) => c.status)).toEqual([
      "cancelled",
    ]);

    // o índice de um agendamento por assinatura está livre
    const again = await commercialChange(
      h.userId,
      h.subscriptionId,
      "plan_change",
      "premium",
    );
    await expect(
      change(h.userId, again.body, nextKey("again")),
    ).resolves.toMatchObject({ created: true });
  });
});

describe("A3: período vencido ainda não processado pelo job", () => {
  it("recusa na cotação e na execução; nada é gravado", async () => {
    const h = await activeHolder("a3", "plus");
    const late = new Date("2032-02-12T12:00:00.000Z");
    expect((await subRow(h.subscriptionId)).status).toBe("active");

    for (const [action, target] of [
      ["plan_change", "premium"],
      ["addon_add", "extra_cases"],
    ] as const) {
      await expect(
        getChangeQuote(
          h.userId,
          { subscriptionId: h.subscriptionId, action, target },
          { ...ctx, now: late },
        ),
      ).rejects.toMatchObject({ code: "CHANGE_NOT_ALLOWED" });
    }
    const hash = "a".repeat(64);
    const base = {
      subscriptionId: h.subscriptionId,
      organizationId: h.organizationId,
      actorUserId: h.userId,
      requestKey: nextKey("late"),
      now: late,
    };
    for (const run of [
      (tx: Parameters<Parameters<typeof prisma.$transaction>[0]>[0]) =>
        schedulePlanChange(tx, {
          ...base,
          toPackage: "premium",
          consentQuoteHash: hash,
        }),
      (tx: Parameters<Parameters<typeof prisma.$transaction>[0]>[0]) =>
        scheduleAddon(tx, {
          ...base,
          addonKey: "extra_cases",
          consentQuoteHash: hash,
        }),
      (tx: Parameters<Parameters<typeof prisma.$transaction>[0]>[0]) =>
        scheduleAddonRemoval(tx, { ...base, addonKey: "extra_cases" }),
      (tx: Parameters<Parameters<typeof prisma.$transaction>[0]>[0]) =>
        cancelPlanChange(tx, base),
    ]) {
      await expect(prisma.$transaction(run)).rejects.toMatchObject({
        code: "CHANGE_NOT_ALLOWED",
      });
    }
    expect(await counts(h.subscriptionId)).toMatchObject({
      changes: 0,
      addons: 0,
    });
    expect(await subRow(h.subscriptionId)).toMatchObject({
      pendingPackageCode: null,
    });
  });
});

describe("A4: idempotência persistida antes da cotação", () => {
  it("repetir pedido já aplicado, com cotação vencida e período renovado, devolve o original sem escrever", async () => {
    const h = await activeHolder("a4", "plus");
    const { body } = await commercialChange(
      h.userId,
      h.subscriptionId,
      "plan_change",
      "premium",
    );
    const key = nextKey("a4");
    const first = await change(h.userId, body, key);
    await renew(h.userId, h.subscriptionId, NOW_RENEW);
    expect(await subRow(h.subscriptionId)).toMatchObject({
      packageCode: "premium",
    });
    const before = await counts(h.subscriptionId);

    for (const at of [
      NOW0,
      NOW_RENEW,
      new Date(NOW0.getTime() + 3 * QUOTE_TTL_MS),
    ]) {
      await expect(change(h.userId, body, key, at)).resolves.toMatchObject({
        created: false,
        changeId: first.changeId,
        effectivePeriodStart: expect.any(String),
      });
    }
    expect(await counts(h.subscriptionId)).toEqual(before);

    // mesma chave com outra cotação (hash) é conflito, mesmo depois de aplicado
    const forged = { ...body, quote: { ...body.quote, hash: "b".repeat(64) } };
    await expect(change(h.userId, forged, key)).rejects.toMatchObject({
      code: "IDEMPOTENCY_CONFLICT",
    });
    // e outra organização com a mesma chave nunca enxerga o resultado
    const intruder = await activeHolder("a4-intruso", "plus");
    await expect(
      change(
        intruder.userId,
        { ...body, subscriptionId: intruder.subscriptionId },
        key,
      ),
    ).rejects.toThrow();
  });

  it("cancelar complemento ainda agendado fica registrado com a chave e o replay devolve o mesmo resultado", async () => {
    const h = await activeHolder("a4-addon", "plus");
    const add = await commercialChange(
      h.userId,
      h.subscriptionId,
      "addon_add",
      "extra_cases",
    );
    await change(h.userId, add.body);
    const removal = {
      action: "addon_remove" as const,
      subscriptionId: h.subscriptionId,
      addonKey: "extra_cases",
    };
    const key = nextKey("a4rm");
    const first = await change(h.userId, removal, key);
    expect(first.created).toBe(true);
    const before = await counts(h.subscriptionId);
    await expect(change(h.userId, removal, key)).resolves.toMatchObject({
      created: false,
      changeId: first.changeId,
    });
    expect(await counts(h.subscriptionId)).toEqual(before);

    const history = await prisma.saasSubscriptionChange.findMany({
      where: { subscriptionId: h.subscriptionId },
      orderBy: { createdAt: "asc" },
    });
    expect(history.map((c) => [c.kind, c.status])).toEqual([
      ["addon_add", "cancelled"],
      ["addon_remove", "applied"],
    ]);
    expect(history[1].requestedByUserId).toBe(h.userId);
    // chave diferente, sem complemento vivo: não há o que remover
    await expect(
      change(h.userId, removal, nextKey("a4rm2")),
    ).rejects.toMatchObject({ code: "ADDON_NOT_CONTRACTED" });
  });
});

describe("A5: complemento ativo sem linha na cobrança paga", () => {
  async function withActiveAddon(suffix: string) {
    const h = await activeHolder(suffix, "plus");
    const add = await commercialChange(
      h.userId,
      h.subscriptionId,
      "addon_add",
      "extra_cases",
    );
    await change(h.userId, add.body);
    await renew(h.userId, h.subscriptionId, NOW_RENEW);
    const row = await prisma.saasSubscriptionAddon.findFirstOrThrow({
      where: { subscriptionId: h.subscriptionId },
    });
    expect(row.status).toBe("active");
    expect(
      moduleByKey(
        await rightsOf(h.organizationId, AFTER_START),
        "erp.processos",
      )?.limits.openCases,
    ).toBe(150);
    const s = await subRow(h.subscriptionId);
    // cobrança do período 3 criada à mão, sem a linha do complemento
    const third = await prisma.saasCharge.create({
      data: {
        subscriptionId: h.subscriptionId,
        offerVersionId: v1,
        organizationId: h.organizationId,
        packageCode: "plus",
        billingCycle: "monthly",
        periodStart: s.currentPeriodEnd!,
        periodEnd: new Date(s.currentPeriodEnd!.getTime() + 30 * DAY),
        dueAt: s.currentPeriodEnd!,
        amountCents: 1000,
        lines: [{ code: "plus.monthly", description: "x", amountCents: 1000 }],
      },
    });
    await approvePayment(prisma, third.id);
    return { h, row, third };
  }

  it("a aplicação encerra o complemento com trilha e pendência, sem conceder direito indevido", async () => {
    const { h, row, third } = await withActiveAddon("a5-app");
    const result = await prisma.$transaction((tx) =>
      applySubscriptionEvent(tx, {
        subscriptionId: h.subscriptionId,
        event: {
          type: "PAYMENT_CONFIRMED",
          chargeId: third.id,
          confirmedAmountCents: 1000,
          confirmedCurrency: "BRL",
        },
        now: NOW_RENEW_2,
        source: "admin",
        dedupKey: nextKey("a5pay"),
      }),
    );
    expect(result.outcome).toBe("applied");
    const ended = await prisma.saasSubscriptionAddon.findUniqueOrThrow({
      where: { id: row.id },
    });
    expect(ended.status).toBe("ended");
    expect(ended.endsAt).toEqual(third.periodStart);
    expect(
      moduleByKey(
        await rightsOf(h.organizationId, AFTER_START_2),
        "erp.processos",
      )?.limits.openCases,
    ).toBe(100);
    expect(
      await prisma.saasReconciliationItem.count({
        where: {
          subscriptionId: h.subscriptionId,
          kind: "addon_not_covered",
          chargeId: third.id,
        },
      }),
    ).toBe(1);
    expect(
      await prisma.saasBillingEvent.count({
        where: {
          subscriptionId: h.subscriptionId,
          type: "addon_ended_uncovered",
        },
      }),
    ).toBe(1);
  });

  it("o banco recusa pagar a cobrança com complemento ativo descoberto (SQL direto)", async () => {
    const { h, row, third } = await withActiveAddon("a5-sql");
    await expect(
      prisma.saasCharge.update({
        where: { id: third.id },
        data: { status: "paid", paidAt: NOW_RENEW_2 },
      }),
    ).rejects.toThrow(/saas_charge_addon_coverage/);
    expect(
      (await prisma.saasCharge.findUniqueOrThrow({ where: { id: third.id } }))
        .status,
    ).toBe("open");
    expect(
      (
        await prisma.saasSubscriptionAddon.findUniqueOrThrow({
          where: { id: row.id },
        })
      ).status,
    ).toBe("active");
    void h;
  });
});

describe("concorrência: renovação x mudança x estorno, em ordens forçadas", () => {
  const linesOf = async (subscriptionId: string) =>
    (
      await prisma.saasCharge.findMany({
        where: { subscriptionId, status: "open" },
      })
    ).flatMap((c) => (c.lines as { code: string }[]).map((l) => l.code));

  it("mudança antes da renovação entra na cobrança; depois dela fica travada", async () => {
    const early = await activeHolder("conc-antes", "plus");
    const a = await commercialChange(
      early.userId,
      early.subscriptionId,
      "addon_add",
      "extra_cases",
      NOW_RENEW,
    );
    await change(early.userId, a.body, nextKey("c1"), NOW_RENEW);
    // a cotação do plano já reflete o complemento contratado (total previsto)
    const p = await commercialChange(
      early.userId,
      early.subscriptionId,
      "plan_change",
      "premium",
      NOW_RENEW,
    );
    expect(p.quoted.quote.nextRenewalCents).toBe(3500);
    await change(early.userId, p.body, nextKey("c2"), NOW_RENEW);
    await jobAt(early.subscriptionId, NOW_RENEW);
    expect(await linesOf(early.subscriptionId)).toEqual([
      "premium.monthly",
      "addon.extra_cases.monthly",
    ]);

    const late = await activeHolder("conc-depois", "plus");
    const a2 = await commercialChange(
      late.userId,
      late.subscriptionId,
      "addon_add",
      "extra_cases",
      NOW_RENEW,
    );
    const p2 = await commercialChange(
      late.userId,
      late.subscriptionId,
      "plan_change",
      "premium",
      NOW_RENEW,
    );
    await jobAt(late.subscriptionId, NOW_RENEW);
    await expect(
      change(late.userId, a2.body, nextKey("c3"), NOW_RENEW),
    ).rejects.toMatchObject({ code: "CHANGE_LOCKED" });
    await expect(
      change(late.userId, p2.body, nextKey("c4"), NOW_RENEW),
    ).rejects.toMatchObject({ code: "CHANGE_LOCKED" });
    expect(await linesOf(late.subscriptionId)).toEqual(["plus.monthly"]);
    expect(await counts(late.subscriptionId)).toMatchObject({
      changes: 0,
      addons: 0,
    });
  });

  it("job e mudanças em paralelo terminam coerentes, nas duas ordens possíveis", async () => {
    const outcomes = new Set<string>();
    for (let round = 0; round < 6; round += 1) {
      const h = await activeHolder(`conc-par-${round}`, "plus");
      const a = await commercialChange(
        h.userId,
        h.subscriptionId,
        "addon_add",
        "extra_cases",
        NOW_RENEW,
      );
      const p = await commercialChange(
        h.userId,
        h.subscriptionId,
        "plan_change",
        "premium",
        NOW_RENEW,
      );
      // alterna quem larga primeiro
      const jobFirst = round % 2 === 0;
      const run = [
        () => jobAt(h.subscriptionId, NOW_RENEW),
        () => change(h.userId, a.body, nextKey("pa"), NOW_RENEW),
        () => change(h.userId, p.body, nextKey("pp"), NOW_RENEW),
      ];
      if (!jobFirst) run.reverse();
      const results = await Promise.allSettled(run.map((fn) => fn()));
      for (const r of results) {
        if (r.status === "rejected") {
          expect(["CHANGE_LOCKED", "CHANGE_ALREADY_SCHEDULED"]).toContain(
            (r.reason as { code?: string }).code,
          );
        }
      }
      const sub = await subRow(h.subscriptionId);
      const lines = await linesOf(h.subscriptionId);
      const addonLive = await prisma.saasSubscriptionAddon.count({
        where: {
          subscriptionId: h.subscriptionId,
          status: { in: ["scheduled", "active"] },
        },
      });
      const charge = await prisma.saasCharge.findFirstOrThrow({
        where: { subscriptionId: h.subscriptionId, status: "open" },
      });
      // a cobrança bate com o que está contratado e com o pacote efetivo
      expect(lines.some((c) => c.startsWith("addon."))).toBe(addonLive > 0);
      expect(charge.packageCode).toBe(
        sub.pendingPackageCode ?? sub.packageCode,
      );
      expect(charge.amountCents).toBe(
        (charge.packageCode === "premium" ? 3000 : 1000) +
          (addonLive > 0 ? 500 : 0),
      );
      outcomes.add(`${lines.length}:${sub.pendingPackageCode ?? "-"}`);
    }
    expect(outcomes.size).toBeGreaterThan(0);
  });

  it("estorno da cobrança vigente e mudança em paralelo não deixam agendamento solto", async () => {
    for (let round = 0; round < 3; round += 1) {
      const h = await activeHolder(`conc-estorno-${round}`, "plus");
      const p = await commercialChange(
        h.userId,
        h.subscriptionId,
        "plan_change",
        "premium",
      );
      const charge = await prisma.saasCharge.findFirstOrThrow({
        where: { subscriptionId: h.subscriptionId, status: "paid" },
      });
      const refund = () =>
        prisma.$transaction((tx) =>
          applySubscriptionEvent(tx, {
            subscriptionId: h.subscriptionId,
            event: { type: "REFUND_CONFIRMED", chargeId: charge.id },
            now: NOW0,
            source: "admin",
            dedupKey: nextKey("refund"),
          }),
        );
      const run = [refund, () => change(h.userId, p.body, nextKey("rp"))];
      if (round % 2 === 1) run.reverse();
      const results = await Promise.allSettled(run.map((fn) => fn()));
      for (const r of results) {
        if (r.status === "rejected") {
          expect(["CHANGE_NOT_ALLOWED", "SUBSCRIPTION_NOT_FOUND"]).toContain(
            (r.reason as { code?: string }).code,
          );
        }
      }
      expect((await subRow(h.subscriptionId)).status).toBe("refunded");
      expect(
        await prisma.saasSubscriptionChange.count({
          where: { subscriptionId: h.subscriptionId, status: "scheduled" },
        }),
      ).toBe(0);
    }
  });
});

// ---------------------------------------------------------------------------
// Feature-015.6.1: versão na cobrança, histórico entre versões e reforço A6
// ---------------------------------------------------------------------------

/** Simula o estado de uma troca futura de versão (só em banco de teste). */
async function moveBindingTo(organizationId: string, versionId: string) {
  await prisma.$transaction(async (tx) => {
    await disableTriggersForTest(tx);
    await tx.saasOrganizationProduct.updateMany({
      where: { organizationId, productId },
      data: { offerVersionId: versionId },
    });
    await tx.saasPromotionGrant.updateMany({
      where: { organizationId, productId },
      data: { offerVersionId: versionId },
    });
  });
}

describe("cobrança registra a versão que deu o preço", () => {
  it("toda cobrança leva a versão da assinatura, congelada, também na renovação", async () => {
    const h = await activeHolder("ver-cobranca", "plus");
    await renew(h.userId, h.subscriptionId, NOW_RENEW);
    const charges = await prisma.saasCharge.findMany({
      where: { subscriptionId: h.subscriptionId },
    });
    expect(charges).toHaveLength(2);
    expect(charges.every((c) => c.offerVersionId === v1)).toBe(true);

    const s = await subRow(h.subscriptionId);
    const next = new Date(s.currentPeriodEnd!.getTime() + 30 * DAY);
    const data = {
      subscriptionId: h.subscriptionId,
      organizationId: h.organizationId,
      packageCode: "plus" as const,
      billingCycle: "monthly" as const,
      periodStart: s.currentPeriodEnd!,
      periodEnd: next,
      dueAt: s.currentPeriodEnd!,
      amountCents: 1000,
      lines: [{ code: "plus.monthly", description: "x", amountCents: 1000 }],
    };
    // versão diferente da assinatura (ainda não há troca): recusada, mesmo existindo
    await expect(
      prisma.saasCharge.create({ data: { ...data, offerVersionId: v2 } }),
    ).rejects.toThrow(/saas_charge_version_mismatch/);
    await expect(
      prisma.saasCharge.create({
        data: { ...data, offerVersionId: "versao-inexistente" },
      }),
    ).rejects.toThrow(/saas_charge_version_mismatch|foreign key|P2003/i);
    // a versão de uma cobrança não muda depois
    await expect(
      prisma.saasCharge.update({
        where: { id: charges[0].id },
        data: { offerVersionId: v2 },
      }),
    ).rejects.toThrow(/saas_charge_frozen/);
    // com a versão certa e o preço dela, passa
    await expect(
      prisma.saasCharge.create({ data: { ...data, offerVersionId: v1 } }),
    ).resolves.toMatchObject({ offerVersionId: v1 });
  });
});

describe("histórico por organização e produto, direito só da versão vinculada", () => {
  it("promoção não reabre e o D2 continua depois que o vínculo muda de versão", async () => {
    const paid = await activeHolder("ver-historico", "premium");
    const control = await holder("ver-controle");
    const charge = await prisma.saasCharge.findFirstOrThrow({
      where: { subscriptionId: paid.subscriptionId, status: "paid" },
    });
    await prisma.$transaction((tx) =>
      applySubscriptionEvent(tx, {
        subscriptionId: paid.subscriptionId,
        event: { type: "REFUND_CONFIRMED", chargeId: charge.id },
        now: NOW0,
        source: "admin",
        dedupKey: nextKey("hist-refund"),
      }),
    );
    expect((await subRow(paid.subscriptionId)).status).toBe("refunded");
    const at = new Date(NOW0.getTime() + DAY);

    // antes da troca: promoção encerrada pelo pagamento anterior
    const before = await rightsOf(paid.organizationId, at);
    expect(before.promotionApplies).toBe(false);

    await moveBindingTo(paid.organizationId, v2);
    await moveBindingTo(control.organizationId, v2);

    const after = await rightsOf(paid.organizationId, at);
    // D25: o pagamento da versão anterior continua valendo
    expect(after.promotionApplies).toBe(false);
    expect(after.paidPackageApplies).toBe(false);
    // D2: o que só o Premium tinha segue em leitura e exportação
    expect(moduleByKey(after, "erp.premium_only")?.access).toBe("read_export");
    // controle: quem nunca pagou continua com a promoção, na nova versão
    expect((await rightsOf(control.organizationId, at)).promotionApplies).toBe(
      true,
    );
  });

  it("assinatura viva de outra versão não concede direito: falha fechada", async () => {
    const h = await activeHolder("ver-viva", "premium");
    expect((await rightsOf(h.organizationId, NOW0)).paidPackageApplies).toBe(
      true,
    );
    await moveBindingTo(h.organizationId, v2);
    await expect(rightsOf(h.organizationId, NOW0)).rejects.toMatchObject({
      code: "SCOPE_MISMATCH",
    });
  });

  it("sem troca de versão nada muda: assinatura, complemento e promoção iguais", async () => {
    const h = await activeHolder("ver-regressao", "plus");
    const add = await commercialChange(
      h.userId,
      h.subscriptionId,
      "addon_add",
      "extra_cases",
    );
    await change(h.userId, add.body);
    await renew(h.userId, h.subscriptionId, NOW_RENEW);
    const rights = await rightsOf(h.organizationId, AFTER_START);
    expect(rights.paidPackageApplies).toBe(true);
    expect(rights.promotionApplies).toBe(false);
    expect(moduleByKey(rights, "erp.processos")?.limits.openCases).toBe(150);
    expect(rights.generatesInvoice).toBe(false);
  });
});

describe("A6: pacote agendado e registro de mudança andam juntos", () => {
  it("pacote pendente sem registro agendado, e registro sem pacote pendente, são recusados no commit", async () => {
    const h = await activeHolder("a6", "plus");
    await expect(
      prisma.saasSubscription.update({
        where: { id: h.subscriptionId },
        data: { pendingPackageCode: "premium" },
      }),
    ).rejects.toThrow(/saas_pending_without_change/);

    const plan = await commercialChange(
      h.userId,
      h.subscriptionId,
      "plan_change",
      "premium",
    );
    await change(h.userId, plan.body);
    // zerar o pendente deixando o registro aberto
    await expect(
      prisma.saasSubscription.update({
        where: { id: h.subscriptionId },
        data: { pendingPackageCode: null },
      }),
    ).rejects.toThrow(/saas_change_without_pending/);
    // registro agendado de plano sem pendente (outra assinatura sem agendamento)
    const other = await activeHolder("a6-sem-pendente", "plus");
    const s = await subRow(other.subscriptionId);
    await expect(
      prisma.saasSubscriptionChange.create({
        data: {
          subscriptionId: other.subscriptionId,
          organizationId: other.organizationId,
          offerVersionId: v1,
          kind: "plan_change",
          fromPackage: "plus",
          toPackage: "premium",
          requestedByUserId: other.userId,
          requestedAt: NOW0,
          effectivePeriodStart: s.currentPeriodEnd!,
          consentQuoteHash: "a".repeat(64),
          idempotencyKey: nextKey("a6-sql"),
        },
      }),
    ).rejects.toThrow(/saas_change_without_pending/);
    // o estado legítimo segue de pé
    expect(await subRow(h.subscriptionId)).toMatchObject({
      pendingPackageCode: "premium",
    });
  });

  it("complemento só aponta para registro de mudança que existe", async () => {
    const h = await activeHolder("a6-fk", "plus");
    const s = await subRow(h.subscriptionId);
    await expect(
      prisma.saasSubscriptionAddon.create({
        data: {
          subscriptionId: h.subscriptionId,
          organizationId: h.organizationId,
          productId,
          offerVersionId: v1,
          addonKey: "extra_cases",
          effectiveFromPeriodStart: s.currentPeriodEnd!,
          changeId: "registro-que-nao-existe",
        },
      }),
    ).rejects.toThrow(/foreign key|P2003|changeId/i);
  });

  it("fluxos legítimos em paralelo (agendar, desfazer, cancelar a assinatura) não travam nem se contradizem", async () => {
    for (let round = 0; round < 3; round += 1) {
      const h = await activeHolder(`a6-par-${round}`, "plus");
      const plan = await commercialChange(
        h.userId,
        h.subscriptionId,
        "plan_change",
        "premium",
      );
      const results = await Promise.allSettled([
        change(h.userId, plan.body, nextKey("par-a")),
        customerEvent(h.subscriptionId, "CANCEL_REQUESTED", NOW0),
        change(
          h.userId,
          { action: "plan_change_cancel", subscriptionId: h.subscriptionId },
          nextKey("par-b"),
        ),
      ]);
      for (const r of results) {
        if (r.status === "rejected") {
          const code = (r.reason as { code?: string }).code;
          expect([
            "NO_CHANGE",
            "CHANGE_NOT_ALLOWED",
            "CHANGE_ALREADY_SCHEDULED",
          ]).toContain(code);
        }
      }
      const sub = await subRow(h.subscriptionId);
      const scheduled = await prisma.saasSubscriptionChange.count({
        where: {
          subscriptionId: h.subscriptionId,
          kind: "plan_change",
          status: "scheduled",
        },
      });
      expect(scheduled).toBe(sub.pendingPackageCode ? 1 : 0);
    }
  });
});

// ---------------------------------------------------------------------------
// Feature-042.3: unidades do mesmo extra e cobrança imediata proporcional
// ---------------------------------------------------------------------------

describe("042.3: unidades do mesmo extra e cobrança imediata proporcional", () => {
  // Meio do período 1 (10/01 a 10/02): há parte proporcional acima do mínimo.
  const NOW_MID = new Date("2032-01-25T15:00:00.000Z");
  // Perto do fim, antes da renovação: 500 × ~4,7/31 dias < R$ 1,00.
  const NOW_LATE = new Date("2032-02-05T10:00:00.000Z");
  const OAB = "oab_extra";
  const paymentIds: string[] = [];

  afterAll(async () => {
    await prisma.payment.deleteMany({ where: { id: { in: paymentIds } } });
  });

  /** Pagamento aprovado do pedido (checkout avulso) e a baixa. */
  async function payOrder(orderId: string, amountCents: number, now: Date) {
    const row = await prisma.payment.create({
      data: {
        tenantId: "leadforge",
        space: "marketing",
        status: "approved",
        amount: (amountCents / 100).toFixed(2),
        reference: buildServiceReference(orderId),
        externalId: `${RUN}-oab-pay-${paymentIds.length + 1}`,
      },
    });
    paymentIds.push(row.id);
    return {
      paymentId: row.id,
      settled: await settleSaasServiceOrderFromApprovedPayment(
        buildServiceReference(orderId),
        row.id,
        now,
      ),
    };
  }

  async function contract(
    h: { userId: string; subscriptionId: string },
    label: string,
    now: Date,
  ) {
    const { quoted, body } = await commercialChange(
      h.userId,
      h.subscriptionId,
      "addon_add",
      OAB,
      now,
    );
    const key = nextKey(label);
    const result = await change(h.userId, body, key, now);
    return { quoted, result, body, key };
  }

  const unitsOf = (subscriptionId: string) =>
    prisma.saasSubscriptionAddon.findMany({
      where: { subscriptionId, addonKey: OAB },
      orderBy: { unit: "asc" },
    });

  const oabsAt = async (organizationId: string, now: Date) =>
    moduleByKey(await rightsOf(organizationId, now), "erp.processos")?.limits
      .oabs ?? 0;

  it("vale já depois de pagar a parte proporcional; sem pagar, o banco não ativa", async () => {
    const h = await activeHolder("oab-imediata", "plus");
    const s = await subRow(h.subscriptionId);
    const expected = prorateAddonCents({
      unitCents: 500,
      periodStart: s.currentPeriodStart!,
      periodEnd: s.currentPeriodEnd!,
      now: NOW_MID,
    });
    expect(expected).not.toBeNull();
    expect(expected!).toBeGreaterThan(0);
    expect(expected!).toBeLessThan(500);

    const { quoted, result, body, key } = await contract(h, "oab-1", NOW_MID);
    expect(quoted.quote).toMatchObject({
      activation: "immediate",
      immediateCents: expected,
    });
    expect(result.paymentOrderId).toBeTruthy();
    const [unit] = await unitsOf(h.subscriptionId);
    expect(unit).toMatchObject({
      status: "scheduled",
      activation: "immediate",
      unit: 1,
    });
    expect(unit!.effectiveFromPeriodStart.getTime()).toBe(
      s.currentPeriodStart!.getTime(),
    );

    // O banco não deixa a unidade valer sem o pedido pago.
    await expect(
      prisma.saasSubscriptionAddon.update({
        where: { id: unit!.id },
        data: { status: "active", startedAt: NOW_MID },
      }),
    ).rejects.toThrow(/saas_addon_unpaid/);
    expect(await oabsAt(h.organizationId, NOW_MID)).toBe(0);

    // Duplo clique: a mesma chave devolve a mesma unidade e o mesmo pedido.
    const replay = await change(h.userId, body, key, NOW_MID);
    expect(replay).toMatchObject({
      created: false,
      changeId: result.changeId,
      paymentOrderId: result.paymentOrderId,
    });
    expect(await unitsOf(h.subscriptionId)).toHaveLength(1);

    const order = await prisma.saasServiceOrder.findUniqueOrThrow({
      where: { id: result.paymentOrderId! },
    });
    expect(order).toMatchObject({
      amountCents: expected,
      addonId: unit!.id,
      status: "open",
    });
    const paid = await payOrder(order.id, order.amountCents, NOW_MID);
    expect(paid.settled).toBe(true);
    // Webhook repetido: idempotente, nada ativa duas vezes.
    expect(
      await settleSaasServiceOrderFromApprovedPayment(
        buildServiceReference(order.id),
        paid.paymentId,
        NOW_MID,
      ),
    ).toBe(true);
    expect(
      await prisma.saasBillingEvent.count({
        where: { dedupKey: `addon-unit:${unit!.id}:activated` },
      }),
    ).toBe(1);
    const active = await prisma.saasSubscriptionAddon.findUniqueOrThrow({
      where: { id: unit!.id },
    });
    expect(active.status).toBe("active");
    expect(active.startedAt?.getTime()).toBe(NOW_MID.getTime());
    expect(
      await oabsAt(h.organizationId, new Date(NOW_MID.getTime() + 1000)),
    ).toBe(1);
  });

  it("várias unidades até o máximo; a renovação soma as pagas e cancela a não paga", async () => {
    const h = await activeHolder("oab-unidades", "plus");
    const one = await contract(h, "u1", NOW_MID);
    const two = await contract(h, "u2", NOW_MID);
    const three = await contract(h, "u3", NOW_MID);
    expect(
      new Set([
        one.result.paymentOrderId,
        two.result.paymentOrderId,
        three.result.paymentOrderId,
      ]).size,
    ).toBe(3);
    expect((await unitsOf(h.subscriptionId)).map((u) => u.unit)).toEqual([
      1, 2, 3,
    ]);
    // Máximo de 3 na oferta: a quarta é recusada já na cotação (Bug-037; antes
    // a cotação saía e só o pedido recusava).
    await expect(
      commercialChange(h.userId, h.subscriptionId, "addon_add", OAB, NOW_MID),
    ).rejects.toMatchObject({ code: "ADDON_ALREADY_CONTRACTED" });
    expect(await unitsOf(h.subscriptionId)).toHaveLength(3);

    const amountOf = async (orderId: string) =>
      (
        await prisma.saasServiceOrder.findUniqueOrThrow({
          where: { id: orderId },
        })
      ).amountCents;
    await payOrder(
      one.result.paymentOrderId!,
      await amountOf(one.result.paymentOrderId!),
      NOW_MID,
    );
    await payOrder(
      three.result.paymentOrderId!,
      await amountOf(three.result.paymentOrderId!),
      NOW_MID,
    );
    expect(
      await oabsAt(h.organizationId, new Date(NOW_MID.getTime() + 1000)),
    ).toBe(2);

    // Renovação: a unidade 2 não foi paga — é cancelada com o pedido; a
    // cobrança traz as 2 unidades pagas, numa linha com quantidade.
    await jobAt(h.subscriptionId, NOW_RENEW);
    const units = await unitsOf(h.subscriptionId);
    expect(units.map((u) => [u.unit, u.status])).toEqual([
      [1, "active"],
      [2, "cancelled"],
      [3, "active"],
    ]);
    expect(
      (
        await prisma.saasServiceOrder.findUniqueOrThrow({
          where: { id: two.result.paymentOrderId! },
        })
      ).status,
    ).toBe("cancelled");
    const renewal = await prisma.saasCharge.findFirstOrThrow({
      where: { subscriptionId: h.subscriptionId, status: "open" },
    });
    expect(renewal.lines).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: `addon.${OAB}.monthly`,
          amountCents: 1000,
          quantity: 2,
        }),
      ]),
    );

    // Pix da unidade cancelada pago depois: não ativa nada (vira pendência).
    const late = await payOrder(two.result.paymentOrderId!, 1, NOW_RENEW);
    expect(late.settled).toBe(false);
    expect(
      (
        await prisma.saasSubscriptionAddon.findUniqueOrThrow({
          where: { id: units[1]!.id },
        })
      ).status,
    ).toBe("cancelled");

    // Pagar a renovação cobre as 2 unidades ativas; seguem valendo.
    await simulate(h.userId, h.subscriptionId, "approved", NOW_RENEW);
    expect(
      (await unitsOf(h.subscriptionId))
        .filter((u) => u.status === "active")
        .map((u) => u.unit),
    ).toEqual([1, 3]);
    expect(await oabsAt(h.organizationId, AFTER_START)).toBe(2);
  });

  it("perto do fim, sem parte proporcional: a unidade entra só na renovação, com quantidade", async () => {
    const h = await activeHolder("oab-renovacao", "plus");
    const one = await contract(h, "r1", NOW_MID);
    await payOrder(
      one.result.paymentOrderId!,
      (
        await prisma.saasServiceOrder.findUniqueOrThrow({
          where: { id: one.result.paymentOrderId! },
        })
      ).amountCents,
      NOW_MID,
    );

    const two = await contract(h, "r2", NOW_LATE);
    expect(two.quoted.quote).toMatchObject({
      activation: "renewal",
      immediateCents: null,
    });
    expect(two.result.paymentOrderId ?? null).toBeNull();
    const unit2 = (await unitsOf(h.subscriptionId)).find((u) => u.unit === 2)!;
    expect(unit2).toMatchObject({ activation: "renewal", status: "scheduled" });

    await jobAt(h.subscriptionId, NOW_RENEW);
    const renewal = await prisma.saasCharge.findFirstOrThrow({
      where: { subscriptionId: h.subscriptionId, status: "open" },
    });
    expect(renewal.lines).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: `addon.${OAB}.monthly`,
          amountCents: 1000,
          quantity: 2,
        }),
      ]),
    );
    await simulate(h.userId, h.subscriptionId, "approved", NOW_RENEW);
    expect(
      (
        await prisma.saasSubscriptionAddon.findUniqueOrThrow({
          where: { id: unit2.id },
        })
      ).status,
    ).toBe("active");
    expect(await oabsAt(h.organizationId, AFTER_START)).toBe(2);
  });

  it("unidade de renovação com número acima de uma cancelada ainda ativa (contagem, não número)", async () => {
    const h = await activeHolder("oab-buraco", "plus");
    const amountOf = async (orderId: string) =>
      (
        await prisma.saasServiceOrder.findUniqueOrThrow({
          where: { id: orderId },
        })
      ).amountCents;
    const one = await contract(h, "g1", NOW_MID);
    await payOrder(
      one.result.paymentOrderId!,
      await amountOf(one.result.paymentOrderId!),
      NOW_MID,
    );
    await contract(h, "g2", NOW_MID); // imediata, nunca paga
    const three = await contract(h, "g3", NOW_LATE); // só na renovação
    expect(three.quoted.quote.activation).toBe("renewal");
    expect((await unitsOf(h.subscriptionId)).map((u) => u.unit)).toEqual([
      1, 2, 3,
    ]);

    // Renovação: a 2 (não paga) cai; a cobrança traz 1 + 3 = quantidade 2.
    await jobAt(h.subscriptionId, NOW_RENEW);
    const renewal = await prisma.saasCharge.findFirstOrThrow({
      where: { subscriptionId: h.subscriptionId, status: "open" },
    });
    expect(renewal.lines).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: `addon.${OAB}.monthly`,
          quantity: 2,
        }),
      ]),
    );
    await simulate(h.userId, h.subscriptionId, "approved", NOW_RENEW);
    // A unidade 3 (número > quantidade) vale: 1 ativa + 1 ativando ≤ 2 pagas.
    expect(
      (await unitsOf(h.subscriptionId)).map((u) => [u.unit, u.status]),
    ).toEqual([
      [1, "active"],
      [2, "cancelled"],
      [3, "active"],
    ]);
    expect(await oabsAt(h.organizationId, AFTER_START)).toBe(2);
  });

  it("pagamento de unidade que não aguarda mais (cancelada por outro caminho) não marca o pedido como pago", async () => {
    const h = await activeHolder("oab-orfa", "plus");
    const { result } = await contract(h, "o1", NOW_MID);
    const [unit] = await unitsOf(h.subscriptionId);
    // Outro caminho cancela a unidade sem passar pelo pedido.
    await prisma.saasSubscriptionAddon.update({
      where: { id: unit!.id },
      data: { status: "cancelled" },
    });
    const order = await prisma.saasServiceOrder.findUniqueOrThrow({
      where: { id: result.paymentOrderId! },
    });
    const paid = await payOrder(order.id, order.amountCents, NOW_MID);
    expect(paid.settled).toBe(false);
    expect(
      (
        await prisma.saasServiceOrder.findUniqueOrThrow({
          where: { id: order.id },
        })
      ).status,
    ).toBe("open");
    expect(await oabsAt(h.organizationId, NOW_MID)).toBe(0);
  });

  it("o banco recusa unidade acima do máximo e linha com quantidade sem o valor certo", async () => {
    const h = await activeHolder("oab-banco", "plus");
    const { result } = await contract(h, "b1", NOW_MID);
    const s = await subRow(h.subscriptionId);
    await expect(
      prisma.saasSubscriptionAddon.create({
        data: {
          subscriptionId: s.id,
          organizationId: s.organizationId,
          productId: s.productId,
          offerVersionId: s.offerVersionId,
          addonKey: OAB,
          unit: 4,
          effectiveFromPeriodStart: s.currentPeriodEnd!,
          changeId: result.changeId,
        },
      }),
    ).rejects.toThrow(/saas_addon_unit_limit/);

    const first = await prisma.saasCharge.findFirstOrThrow({
      where: { subscriptionId: s.id },
      orderBy: { periodStart: "asc" },
    });
    const base = (first.lines as { code: string; amountCents: number }[])[0]!;
    await expect(
      prisma.saasCharge.create({
        data: {
          subscriptionId: s.id,
          offerVersionId: s.offerVersionId,
          organizationId: s.organizationId,
          packageCode: s.packageCode,
          billingCycle: s.billingCycle,
          periodStart: new Date("2040-01-01T03:00:00.000Z"),
          periodEnd: new Date("2040-02-01T03:00:00.000Z"),
          dueAt: new Date("2040-01-01T03:00:00.000Z"),
          amountCents: base.amountCents + 500,
          lines: [
            base,
            {
              code: `addon.${OAB}.monthly`,
              description: "x",
              amountCents: 500,
              quantity: 2,
            },
          ],
        },
      }),
    ).rejects.toThrow(/saas_charge_addon_price_mismatch/);
  });
});

// ---------------------------------------------------------------------------
// Cancelamento pelo titular (Feature-048.4)
// ---------------------------------------------------------------------------

describe("cancelamento da assinatura pelo titular (048.4)", () => {
  const cancel = (userId: string, now = NOW0, key = nextKey("cancel")) =>
    cancelSubscriptionAsHolder(
      userId,
      { productKey: KEY, idempotencyKey: key },
      { ...ctx, now },
    );
  const revoke = (userId: string, now = NOW0) =>
    revokeCancellationAsHolder(
      userId,
      { productKey: KEY, idempotencyKey: nextKey("revoke") },
      { ...ctx, now },
    );
  const fake = () =>
    getSaasBillingProvider("simulated") as FakeSaasBillingProvider;
  const events = (subscriptionId: string, type: string) =>
    prisma.saasBillingEvent.count({ where: { subscriptionId, type } });

  it("ativa: usa até o fim do período, sem nova cobrança; repetir não duplica", async () => {
    const h = await activeHolder("cn-a", "plus");
    const periodEnd = (await subRow(h.subscriptionId)).currentPeriodEnd!;
    const r1 = await cancel(h.userId, NOW0, "chave-fixa-0001");
    expect(r1).toMatchObject({
      outcome: "cancelled",
      status: "cancel_at_period_end",
      accessUntil: periodEnd.toISOString(),
    });
    // Mesma chave e chave nova: o mesmo resultado, um único evento.
    const r2 = await cancel(h.userId, NOW0, "chave-fixa-0001");
    const r3 = await cancel(h.userId, NOW0);
    expect(r2.outcome).toBe("already_cancelled");
    expect(r3.outcome).toBe("already_cancelled");
    expect(await events(h.subscriptionId, "cancel_requested")).toBe(1);

    // Perto do fim, a renovação NÃO nasce.
    await jobAt(h.subscriptionId, NOW_RENEW);
    expect(
      await prisma.saasCharge.count({
        where: { subscriptionId: h.subscriptionId, status: "open" },
      }),
    ).toBe(0);
    // O direito continua até o fim e a assinatura encerra depois dele.
    expect((await rightsOf(h.organizationId, NOW_RENEW)).packageCode).toBe(
      "plus",
    );
    await jobAt(h.subscriptionId, AFTER_START);
    expect((await subRow(h.subscriptionId)).status).toBe("ended");
  });

  it("renovação já aberta é anulada ao cancelar", async () => {
    const h = await activeHolder("cn-b", "plus");
    await jobAt(h.subscriptionId, NOW_RENEW);
    const open = await prisma.saasCharge.findFirstOrThrow({
      where: { subscriptionId: h.subscriptionId, status: "open" },
    });
    await cancel(h.userId, NOW_RENEW);
    expect(
      (await prisma.saasCharge.findUniqueOrThrow({ where: { id: open.id } }))
        .status,
    ).toBe("void");
    expect((await subRow(h.subscriptionId)).status).toBe(
      "cancel_at_period_end",
    );
  });

  it("desistir antes do fim volta a ativa; depois do fim não volta", async () => {
    const h = await activeHolder("cn-c", "plus");
    await cancel(h.userId);
    const back = await revoke(h.userId);
    expect(back).toMatchObject({ outcome: "revoked", status: "active" });
    expect((await revoke(h.userId)).outcome).toBe("already_active");

    await cancel(h.userId);
    await expect(revoke(h.userId, AFTER_START)).rejects.toMatchObject({
      code: "CHANGE_NOT_ALLOWED",
    });
  });

  it("em atraso: encerra na hora, anula a cobrança aberta e não cobra mais", async () => {
    const h = await activeHolder("cn-d", "plus");
    await jobAt(h.subscriptionId, NOW_RENEW);
    // Passa do fim do período sem pagar: entra em atraso.
    await jobAt(h.subscriptionId, AFTER_START);
    expect((await subRow(h.subscriptionId)).status).toBe("past_due");

    const r = await cancel(h.userId, AFTER_START);
    expect(r).toMatchObject({ outcome: "cancelled", status: "ended" });
    expect(r.accessUntil).toBeNull();
    expect(
      await prisma.saasCharge.count({
        where: { subscriptionId: h.subscriptionId, status: "open" },
      }),
    ).toBe(0);
    const ev = await prisma.saasBillingEvent.findFirstOrThrow({
      where: { subscriptionId: h.subscriptionId, type: "cancel_requested" },
    });
    expect(ev).toMatchObject({ fromStatus: "past_due", toStatus: "ended" });
  });

  it("recorrência no provedor: para ao cancelar; se falhar vira conciliação e repetir resolve", async () => {
    const h = await activeHolder("cn-e", "plus");
    const provider = fake();
    await prisma.saasSubscription.update({
      where: { id: h.subscriptionId },
      data: {
        externalProvider: provider.key,
        externalSubscriptionId: `ext-${h.subscriptionId}`,
      },
    });
    provider.failNext("cancel_subscription");
    const r1 = await cancel(h.userId);
    expect(r1).toMatchObject({
      outcome: "cancelled",
      status: "cancel_at_period_end",
      recurrence: "pending",
    });
    expect(
      await prisma.saasReconciliationItem.count({
        where: { subscriptionId: h.subscriptionId },
      }),
    ).toBe(1);
    // O cliente repete: o pedido continua valendo e a recorrência para.
    const r2 = await cancel(h.userId);
    expect(r2).toMatchObject({
      outcome: "already_cancelled",
      recurrence: "stopped",
    });
    expect(provider.cancelledSubscriptions.has(`ext-${h.subscriptionId}`)).toBe(
      true,
    );
    // Depois de desistir, o cartão passa a renovar por link (sem débito automático).
    const back = await revoke(h.userId);
    expect(back).toMatchObject({ outcome: "revoked", manualRenewal: true });
  });

  it("isolamento: quem não tem assinatura no produto não cancela a de outra organização", async () => {
    const a = await activeHolder("cn-f", "plus");
    const b = await holder("cn-g");
    await expect(cancel(b.userId)).rejects.toMatchObject({
      code: "SUBSCRIPTION_NOT_FOUND",
    });
    expect((await subRow(a.subscriptionId)).status).toBe("active");
  });

  it("corpo inválido (produto desconhecido, chave curta, campo extra) é recusado", async () => {
    const h = await activeHolder("cn-h", "plus");
    for (const body of [
      { productKey: "outro", idempotencyKey: "chave-valida-1" },
      { productKey: KEY, idempotencyKey: "curta" },
      {
        productKey: KEY,
        idempotencyKey: "chave-valida-1",
        subscriptionId: "x",
      },
    ]) {
      await expect(
        cancelSubscriptionAsHolder(h.userId, body, ctx),
      ).rejects.toThrow();
    }
    expect((await subRow(h.subscriptionId)).status).toBe("active");
  });
});

// ---------------------------------------------------------------------------
// Isenção de cobrança (Feature-048.7)
// ---------------------------------------------------------------------------

describe("isenção de cobrança (048.7)", () => {
  // Um ator por organização: o limite por ator é persistente entre execuções.
  const ACTOR = `u-master-${RUN}`;
  const exempt = (
    organizationId: string,
    over: Partial<Parameters<typeof setExemption>[0]["body"]> = {},
    now = NOW0,
  ) =>
    setExemption({
      organizationId,
      actorId: `${ACTOR}-${organizationId}`,
      now,
      mode: "simulated",
      body: {
        productKey: KEY,
        action: "enable",
        packageCode: "plus",
        reason: "cortesia combinada com o cliente",
        ...over,
      },
    });
  const fake = () =>
    getSaasBillingProvider("simulated") as FakeSaasBillingProvider;

  it("sem assinatura: isenta sem prazo, repetir não duplica, desativa e reativa com novo motivo", async () => {
    const h = await holder("ex-a");
    const r1 = await exempt(h.organizationId);
    expect(r1.changed).toBe(true);
    expect(r1.view).toMatchObject({
      exempt: true,
      packageCode: "plus",
      periodEndsAt: null,
      reason: "cortesia combinada com o cliente",
    });
    // O direito vale como pacote concedido (sem cobrança) e a leitura não quebra.
    expect((await rightsOf(h.organizationId, NOW0)).packageCode).toBe("plus");
    expect(await loadProductAccess(prisma, h.organizationId, KEY, NOW0)).toBe(
      "active",
    );

    expect((await exempt(h.organizationId)).changed).toBe(false);
    expect(
      await prisma.saasPackageAssignment.count({
        where: { organizationId: h.organizationId },
      }),
    ).toBe(1);

    const off = await exempt(h.organizationId, {
      action: "disable",
      reason: "fim da cortesia combinada",
    });
    expect(off.changed).toBe(true);
    expect(off.view.exempt).toBe(false);
    expect(
      (await exempt(h.organizationId, { action: "disable" })).changed,
    ).toBe(false);

    const again = await exempt(h.organizationId, {
      reason: "nova cortesia, outro motivo",
    });
    expect(again.view).toMatchObject({
      exempt: true,
      reason: "nova cortesia, outro motivo",
    });
    expect(again.view.history.map((x) => x.standing)).toEqual([
      "active",
      "ended",
      "active",
    ]);
  });

  it("com prazo: vale até a data; trocar de plano deixa só uma isenção em vigor", async () => {
    const h = await holder("ex-b");
    const end = new Date(NOW0.getTime() + 30 * DAY).toISOString();
    const r1 = await exempt(h.organizationId, { periodEndsAt: end });
    expect(r1.view.periodEndsAt).toBe(end);
    const r2 = await exempt(h.organizationId, {
      packageCode: "premium",
      reason: "subimos o plano da cortesia",
    });
    expect(r2.view).toMatchObject({
      exempt: true,
      packageCode: "premium",
      periodEndsAt: null,
    });
    expect((await rightsOf(h.organizationId, NOW0)).packageCode).toBe(
      "premium",
    );
    // Depois do prazo da isenção antiga, nada muda: só a nova está em vigor.
    expect(
      (await rightsOf(h.organizationId, new Date(NOW0.getTime() + 60 * DAY)))
        .packageCode,
    ).toBe("premium");
  });

  it("Bug-042: isenção com prazo vencido não opera e o job a encerra uma vez só", async () => {
    const h = await holder("ex-bug041");
    const end = new Date(NOW0.getTime() + 30 * DAY).toISOString();
    await exempt(h.organizationId, { periodEndsAt: end });
    const before = new Date(NOW0.getTime() + 29 * DAY);
    const after = new Date(NOW0.getTime() + 31 * DAY);

    expect((await rightsOf(h.organizationId, before)).packageCode).toBe("plus");
    // Vencida: o direito segue o relógio, mesmo antes de o job gravar.
    expect((await rightsOf(h.organizationId, after)).packageCode).not.toBe(
      "plus",
    );

    const countEvents = () =>
      prisma.saasGrantEvent.count({
        where: { organizationId: h.organizationId, kind: "package_assigned" },
      });
    const eventsBefore = await countEvents();
    await expireExemptions(after);
    const row = await prisma.saasPackageAssignment.findFirstOrThrow({
      where: { organizationId: h.organizationId },
    });
    expect(row.standing).toBe("ended");
    expect(await countEvents()).toBe(eventsBefore + 1);
    // O histórico mostra que foi o prazo, não uma pessoa.
    const view = await getExemptionView(h.organizationId, KEY, after);
    expect(view.history[0]).toMatchObject({
      standing: "ended",
      actorName: "Sistema",
    });

    // Segunda rodada: nada novo para esta organização.
    await expireExemptions(after);
    expect(await countEvents()).toBe(eventsBefore + 1);
  });

  it("avisa o cliente na central de avisos: concedida, encerrada e vencida, sem o motivo interno", async () => {
    const notesOf = async (organizationId: string) =>
      (
        await prisma.saasClientNotification.findMany({
          where: { organizationId },
          orderBy: { createdAt: "asc" },
        })
      ).map((n) => ({ title: n.title, body: n.body, category: n.category }));

    const a = await holder("ex-aviso-a");
    await exempt(a.organizationId, { reason: "motivo interno sigiloso aqui" });
    // Repetir a mesma isenção não muda nada, então não avisa de novo.
    await exempt(a.organizationId, { reason: "motivo interno sigiloso aqui" });
    await exempt(a.organizationId, {
      action: "disable",
      reason: "fim do motivo sigiloso aqui",
    });
    const noteA = await notesOf(a.organizationId);
    expect(noteA.map((n) => n.title)).toEqual([
      "Seu acesso foi liberado sem cobrança",
      "A isenção de cobrança foi encerrada",
    ]);
    expect(noteA.every((n) => n.category === "FINANCIAL")).toBe(true);
    expect(JSON.stringify(noteA)).not.toContain("sigiloso");
    expect(noteA[0]!.body).toContain("sem data final");

    const b = await holder("ex-aviso-b");
    const end = new Date(NOW0.getTime() + 30 * DAY).toISOString();
    await exempt(b.organizationId, { periodEndsAt: end });
    expect((await notesOf(b.organizationId))[0]!.body).toContain(" até ");
    const after = new Date(NOW0.getTime() + 31 * DAY);
    await expireExemptions(after);
    await expireExemptions(after);
    expect((await notesOf(b.organizationId)).map((n) => n.title)).toEqual([
      "Seu acesso foi liberado sem cobrança",
      "Sua isenção de cobrança terminou",
    ]);
  });

  it("Bug-042: isenção sem prazo nunca é encerrada pelo job", async () => {
    const h = await holder("ex-bug041-perm");
    await exempt(h.organizationId);
    await expireExemptions(new Date(NOW0.getTime() + 3650 * DAY));
    const row = await prisma.saasPackageAssignment.findFirstOrThrow({
      where: { organizationId: h.organizationId },
    });
    expect(row.standing).toBe("active");
    expect(
      (await rightsOf(h.organizationId, new Date(NOW0.getTime() + 3650 * DAY)))
        .packageCode,
    ).toBe("plus");
  });

  it("isentar quem paga: encerra a assinatura na hora e a isenção passa a valer", async () => {
    const h = await activeHolder("ex-c", "plus");
    await jobAt(h.subscriptionId, NOW_RENEW);
    const open = await prisma.saasCharge.count({
      where: { subscriptionId: h.subscriptionId, status: "open" },
    });
    expect(open).toBe(1);

    const r = await exempt(h.organizationId);
    expect(r.view).toMatchObject({ exempt: true, hasPaidSubscription: false });
    expect((await subRow(h.subscriptionId)).status).toBe("ended");
    expect(
      await prisma.saasCharge.count({
        where: { subscriptionId: h.subscriptionId, status: "open" },
      }),
    ).toBe(0);
    const ev = await prisma.saasBillingEvent.findFirstOrThrow({
      where: { subscriptionId: h.subscriptionId, type: "admin_end" },
    });
    expect(ev).toMatchObject({ fromStatus: "active", toStatus: "ended" });
    // A leitura do direito não acusa "assinatura real e pacote ao mesmo tempo".
    expect((await rightsOf(h.organizationId, NOW0)).packageCode).toBe("plus");
  });

  it("isentar quem está em atraso também encerra", async () => {
    const h = await activeHolder("ex-d", "plus");
    await jobAt(h.subscriptionId, AFTER_START);
    expect((await subRow(h.subscriptionId)).status).toBe("past_due");
    await exempt(h.organizationId, {}, AFTER_START);
    expect((await subRow(h.subscriptionId)).status).toBe("ended");
  });

  it("recorrência no provedor: cancela antes; se falhar, nada é gravado e vira conciliação", async () => {
    const h = await activeHolder("ex-e", "plus");
    const provider = fake();
    await prisma.saasSubscription.update({
      where: { id: h.subscriptionId },
      data: {
        externalProvider: provider.key,
        externalSubscriptionId: `ext-ex-${h.subscriptionId}`,
      },
    });
    provider.failNext("cancel_subscription");
    await expect(exempt(h.organizationId)).rejects.toThrow(/Nada foi alterado/);
    expect((await subRow(h.subscriptionId)).status).toBe("active");
    expect(
      await prisma.saasPackageAssignment.count({
        where: { organizationId: h.organizationId },
      }),
    ).toBe(0);
    expect(
      await prisma.saasReconciliationItem.count({
        where: { subscriptionId: h.subscriptionId },
      }),
    ).toBe(1);

    // Tentar de novo, com o provedor de volta, conclui.
    const ok = await exempt(h.organizationId);
    expect(ok.changed).toBe(true);
    expect(
      provider.cancelledSubscriptions.has(`ext-ex-${h.subscriptionId}`),
    ).toBe(true);
    expect((await subRow(h.subscriptionId)).status).toBe("ended");
  });

  it("suspensão administrativa pede revisão manual: recusa e não grava nada", async () => {
    const h = await activeHolder("ex-f", "plus");
    await prisma.$transaction((tx) =>
      applySubscriptionEvent(tx, {
        subscriptionId: h.subscriptionId,
        event: { type: "ADMIN_SUSPEND" },
        now: NOW0,
        source: "admin",
        dedupKey: nextKey("exempt-suspend"),
        actorUserId: ACTOR,
        reason: "suspensão para teste da isenção",
      }),
    );
    await expect(exempt(h.organizationId)).rejects.toThrow(/revisão manual/);
    expect(
      await prisma.saasPackageAssignment.count({
        where: { organizationId: h.organizationId },
      }),
    ).toBe(0);
  });

  it("validação: motivo curto, fim no passado, plano free, campo extra e organização inexistente", async () => {
    const h = await holder("ex-g");
    await expect(
      exempt(h.organizationId, { reason: "curto" }),
    ).rejects.toThrow();
    await expect(
      exempt(h.organizationId, {
        periodEndsAt: new Date(NOW0.getTime() - DAY).toISOString(),
      }),
    ).rejects.toThrow();
    await expect(
      exempt(h.organizationId, { packageCode: "free" as never }),
    ).rejects.toThrow();
    await expect(
      exempt(h.organizationId, { extra: 1 } as never),
    ).rejects.toThrow();
    await expect(exempt("org-que-nao-existe")).rejects.toThrow();
    expect(
      await prisma.saasPackageAssignment.count({
        where: { organizationId: h.organizationId },
      }),
    ).toBe(0);
  });

  // Bug-044: isento não recebe cotação, assinatura, cobrança nem tentativa.
  const countBilling = async (organizationId: string) => ({
    subscriptions: await prisma.saasSubscription.count({
      where: { organizationId },
    }),
    openCharges: await prisma.saasCharge.count({
      where: { organizationId, status: "open" },
    }),
    attempts: await prisma.saasPaymentAttempt.count({
      where: { subscription: { organizationId } },
    }),
  });

  it("Bug-044: isento não cota nem contrata, nem com cotação obtida antes da isenção", async () => {
    const h = await holder("ex-044-a");
    const { body } = await proposal(h.userId, "plus");
    await exempt(h.organizationId);

    const quoteError = await getQuote(h.userId, request("plus"), ctx).catch(
      (e: unknown) => e,
    );
    expect(quoteError).toMatchObject({ code: "EXEMPT" });
    expect(describeBillingError(quoteError)?.status).toBe(409);
    await expect(sub(h.userId, body)).rejects.toMatchObject({
      code: "EXEMPT",
    });
    expect(await countBilling(h.organizationId)).toEqual({
      subscriptions: 0,
      openCharges: 0,
      attempts: 0,
    });
  });

  it("Bug-044: conceder a isenção abandona a contratação pendente e anula a cobrança aberta", async () => {
    const h = await holder("ex-044-b");
    const { body } = await proposal(h.userId, "plus");
    const created = await sub(h.userId, body);
    expect(created.subscription.status).toBe("pending_payment");

    await exempt(h.organizationId);
    expect((await subRow(created.subscription.id)).status).toBe("abandoned");
    expect(await countBilling(h.organizationId)).toMatchObject({
      openCharges: 0,
      attempts: 0,
    });
    await expect(
      startCheckout(
        h.userId,
        { subscriptionId: created.subscription.id, paymentMethod: "pix" },
        ctx,
      ),
    ).rejects.toThrow();
    expect((await countBilling(h.organizationId)).attempts).toBe(0);
  });

  it("Bug-044: cobrança aberta que sobrou de antes da correção não vira tentativa de pagamento", async () => {
    const h = await holder("ex-044-c");
    const { body } = await proposal(h.userId, "plus");
    const created = await sub(h.userId, body);
    // Estado do incidente: isenção gravada sem passar por `setExemption`.
    await prisma.$transaction(async (tx) =>
      assignSimulatedPackage(tx, {
        scope: AuthorizedOrganizationScope.fromLoadedRow(
          await tx.saasOrganization.findUniqueOrThrow({
            where: { id: h.organizationId },
          }),
        ),
        productKey: KEY,
        packageCode: "plus",
        standing: "active",
        periodEndsAt: null,
      }),
    );
    const charge = await prisma.saasCharge.findFirstOrThrow({
      where: { subscriptionId: created.subscription.id, status: "open" },
    });
    await expect(
      startPayment(prisma, {
        subscriptionId: created.subscription.id,
        chargeId: charge.id,
        provider: fake(),
        now: NOW0,
        mode: "simulated",
      }),
    ).rejects.toMatchObject({ code: "EXEMPT" });
    expect((await countBilling(h.organizationId)).attempts).toBe(0);
  });

  it("Bug-044: isenção desativada ou vencida volta a permitir a contratação", async () => {
    const off = await holder("ex-044-d");
    await exempt(off.organizationId);
    await exempt(off.organizationId, {
      action: "disable",
      reason: "fim da cortesia combinada",
    });
    expect(
      (await getQuote(off.userId, request("plus"), ctx)).quote.amountCents,
    ).toBeGreaterThan(0);

    const due = await holder("ex-044-e");
    await exempt(due.organizationId, {
      periodEndsAt: new Date(NOW0.getTime() + 30 * DAY).toISOString(),
    });
    const later = { ...ctx, now: new Date(NOW0.getTime() + 31 * DAY) };
    expect(
      (await getQuote(due.userId, request("plus"), later)).quote.amountCents,
    ).toBeGreaterThan(0);
  });
});

describe("isenção fora das métricas de receita (048.8)", () => {
  it("o isento não entra no MRR nem na receita por organização", async () => {
    const h = await holder("ex-mrr");
    await setExemption({
      organizationId: h.organizationId,
      actorId: `u-mrr-${RUN}-${h.organizationId}`,
      now: NOW0,
      mode: "simulated",
      body: {
        productKey: KEY,
        action: "enable",
        packageCode: "premium",
        reason: "cortesia fora das métricas",
      },
    });
    const metrics = await loadSaasMetrics(prisma, NOW0);
    expect(
      metrics.revenuePerOrganization.some(
        (r) => r.organizationId === h.organizationId,
      ),
    ).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// Fidelidade: marcos elegíveis (Feature-056.1)
// ---------------------------------------------------------------------------

describe("fidelidade: marco elegível pelo pagamento confirmado (056.1)", () => {
  const programName = (label: string) => `${RUN} ${label}`;
  const newProgram = (
    label: string,
    over: Partial<Parameters<typeof createProgram>[1]> = {},
  ) =>
    createProgram(
      prisma,
      programCreateSchema.parse({
        productKey: KEY,
        name: programName(label),
        milestoneType: "PAID_RENEWALS",
        milestoneValue: 1,
        rewardType: "CREDIT_FIXED",
        rewardAmount: 1000,
        graceDays: 7,
        maxPerOrganization: 2,
        ...over,
      }),
      "u-master-loyalty",
    );
  const payRenewal = async (h: { userId: string; subscriptionId: string }) => {
    await jobAt(h.subscriptionId, NOW_RENEW);
    await simulate(h.userId, h.subscriptionId, "approved", NOW_RENEW);
    return prisma.saasCharge.findFirstOrThrow({
      where: { subscriptionId: h.subscriptionId, status: "paid" },
      orderBy: { periodStart: "desc" },
    });
  };
  const rewardsOf = (organizationId: string) =>
    prisma.saasLoyaltyReward.findMany({
      where: { organizationId },
      orderBy: { milestoneNumber: "asc" },
    });

  // Cada caso começa sem programa ativo: os de casos anteriores não premiam este.
  beforeEach(async () => {
    await prisma.saasLoyaltyProgram.updateMany({
      where: { status: "ACTIVE" },
      data: { status: "PAUSED" },
    });
  });

  afterAll(async () => {
    const programs = await prisma.saasLoyaltyProgram.findMany({
      where: { name: { startsWith: RUN } },
      select: { id: true },
    });
    const ids = programs.map((p) => p.id);
    await prisma.saasLoyaltyEnrollment.deleteMany({
      where: { programId: { in: ids } },
    });
    await prisma.saasLoyaltyReward.deleteMany({
      where: { programId: { in: ids } },
    });
    await prisma.saasLoyaltyProgram.deleteMany({ where: { id: { in: ids } } });
  });

  it("a renovação paga fecha o marco: fica ELIGIBLE com a carência correndo; a 1ª cobrança não conta", async () => {
    const h = await activeHolder("lo-a", "plus");
    const { id } = await newProgram("renov-1");
    // Antes de qualquer renovação paga não há marco (a 1ª cobrança não é renovação).
    expect(await rewardsOf(h.organizationId)).toHaveLength(0);

    const renewal = await payRenewal(h);
    const [r] = await rewardsOf(h.organizationId);
    expect(r).toMatchObject({
      programId: id,
      milestoneNumber: 1,
      chargeId: renewal.id,
      status: "ELIGIBLE",
      productKey: KEY,
    });
    expect(r!.graceEndsAt.getTime() - r!.eligibleAt.getTime()).toBe(7 * DAY);
    // Nada virou dinheiro ainda.
    expect(r!.ledgerEntryId).toBeNull();
    expect(r!.amountCents).toBeNull();
  });

  it("repetir o gancho (replay) não duplica o marco", async () => {
    const h = await activeHolder("lo-b", "plus");
    await newProgram("replay");
    const renewal = await payRenewal(h);
    for (let i = 0; i < 3; i += 1) {
      await prisma.$transaction((tx) =>
        onLoyaltyChargePaid(tx, {
          organizationId: h.organizationId,
          chargeId: renewal.id,
          now: NOW_RENEW,
        }),
      );
    }
    expect(await rewardsOf(h.organizationId)).toHaveLength(1);
  });

  it("cobrança em aberto (sem pagamento confirmado) não gera marco", async () => {
    const h = await activeHolder("lo-c", "plus");
    await newProgram("sem-pagamento");
    await jobAt(h.subscriptionId, NOW_RENEW);
    const open = await prisma.saasCharge.findFirstOrThrow({
      where: { subscriptionId: h.subscriptionId, status: "open" },
    });
    const r = await prisma.$transaction((tx) =>
      onLoyaltyChargePaid(tx, {
        organizationId: h.organizationId,
        chargeId: open.id,
        now: NOW_RENEW,
      }),
    );
    expect(r.eligible).toBe(0);
    expect(await rewardsOf(h.organizationId)).toHaveLength(0);
  });

  it("programa pausado, de outro plano ou de outro produto não gera marco", async () => {
    const h = await activeHolder("lo-d", "plus");
    const paused = await newProgram("pausado");
    await setProgramStatus(prisma, paused.id, "PAUSED");
    await newProgram("so-premium", { packages: ["premium"] });
    await newProgram("outro-produto", { productKey: "leadforge_flow" });
    await payRenewal(h);
    expect(await rewardsOf(h.organizationId)).toHaveLength(0);
  });

  it("encerrar o programa cancela o marco que ainda espera a carência; reabrir é recusado", async () => {
    const h = await activeHolder("lo-e", "plus");
    const p = await newProgram("encerra");
    await payRenewal(h);
    expect((await rewardsOf(h.organizationId))[0]!.status).toBe("ELIGIBLE");
    expect((await setProgramStatus(prisma, p.id, "ENDED")).changed).toBe(true);
    expect((await rewardsOf(h.organizationId))[0]!.status).toBe("CANCELED");
    expect((await setProgramStatus(prisma, p.id, "ENDED")).changed).toBe(false);
    await expect(setProgramStatus(prisma, p.id, "ACTIVE")).rejects.toThrow();
  });

  it("validação do programa: assentos só no Flow, desconto até 50%, campo extra recusado", () => {
    const base = {
      productKey: KEY,
      name: "Programa",
      milestoneType: "PAID_RENEWALS",
      milestoneValue: 3,
      rewardType: "CREDIT_FIXED",
      rewardAmount: 500,
    };
    expect(programCreateSchema.safeParse(base).success).toBe(true);
    expect(
      programCreateSchema.safeParse({
        ...base,
        rewardType: "SEATS",
        rewardMonths: 12,
      }).success,
    ).toBe(false);
    expect(
      programCreateSchema.safeParse({
        ...base,
        productKey: "leadforge_flow",
        rewardType: "SEATS",
      }).success,
    ).toBe(false);
    expect(
      programCreateSchema.safeParse({
        ...base,
        rewardType: "CREDIT_PERCENT",
        rewardAmount: 5001,
      }).success,
    ).toBe(false);
    expect(
      programCreateSchema.safeParse({ ...base, indicacao: true }).success,
    ).toBe(false);
    expect(
      programCreateSchema.safeParse({ ...base, milestoneType: "REFERRALS" })
        .success,
    ).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// Fidelidade: aprovação, crédito, estorno e validade (Feature-056.2)
// ---------------------------------------------------------------------------

describe("fidelidade: dinheiro (056.2)", () => {
  const DAYS = (n: number) => new Date(NOW_RENEW.getTime() + n * DAY);
  const mk = (
    label: string,
    over: Partial<Parameters<typeof createProgram>[1]> = {},
  ) =>
    createProgram(
      prisma,
      programCreateSchema.parse({
        productKey: KEY,
        name: `${RUN} din-${label}`,
        milestoneType: "PAID_RENEWALS",
        milestoneValue: 1,
        rewardType: "CREDIT_FIXED",
        rewardAmount: 1000,
        graceDays: 7,
        maxPerOrganization: 2,
        ...over,
      }),
      "u-master-loyalty",
    );
  /** Titular com a 1ª cobrança paga e a renovação paga: marco ELIGIBLE. */
  const eligible = async (suffix: string) => {
    const h = await activeHolder(suffix, "plus");
    await jobAt(h.subscriptionId, NOW_RENEW);
    await simulate(h.userId, h.subscriptionId, "approved", NOW_RENEW);
    const reward = await prisma.saasLoyaltyReward.findFirstOrThrow({
      where: { organizationId: h.organizationId },
    });
    const charge = await prisma.saasCharge.findUniqueOrThrow({
      where: { id: reward.chargeId },
    });
    return { h, reward, charge };
  };
  const balance = (organizationId: string) =>
    getCreditBalance(prisma, organizationId, KEY);
  const ledger = (organizationId: string, kind: string) =>
    prisma.saasCreditLedgerEntry.findMany({
      where: { wallet: { organizationId }, kind },
    });
  const refund = (subscriptionId: string, chargeId: string) =>
    prisma.$transaction((tx) =>
      applySubscriptionEvent(tx, {
        subscriptionId,
        event: { type: "REFUND_CONFIRMED", chargeId },
        now: DAYS(2),
        source: "admin",
        dedupKey: nextKey("loy-refund"),
      }),
    );

  beforeEach(async () => {
    await prisma.saasLoyaltyProgram.updateMany({
      where: { status: "ACTIVE" },
      data: { status: "PAUSED" },
    });
  });

  afterAll(async () => {
    const programs = await prisma.saasLoyaltyProgram.findMany({
      where: { name: { startsWith: RUN } },
      select: { id: true },
    });
    const ids = programs.map((p) => p.id);
    await prisma.saasLoyaltyEnrollment.deleteMany({
      where: { programId: { in: ids } },
    });
    await prisma.saasLoyaltyReward.deleteMany({
      where: { programId: { in: ids } },
    });
    await prisma.saasLoyaltyProgram.deleteMany({ where: { id: { in: ids } } });
  });

  it("antes da carência nada acontece; depois, o crédito entra uma vez e o cliente é avisado", async () => {
    await mk("aprova");
    const { h, reward } = await eligible("lp-a");
    expect(await approveLoyaltyReward(prisma, reward.id, DAYS(3))).toBe(
      "skipped",
    );
    expect(await balance(h.organizationId)).toBe(0);

    expect(await approveLoyaltyReward(prisma, reward.id, DAYS(8))).toBe(
      "approved",
    );
    expect(await balance(h.organizationId)).toBe(1000);
    const after = await prisma.saasLoyaltyReward.findUniqueOrThrow({
      where: { id: reward.id },
    });
    expect(after).toMatchObject({ status: "APPROVED", amountCents: 1000 });
    expect(after.ledgerEntryId).not.toBeNull();
    // Repetir não emite de novo.
    expect(await approveLoyaltyReward(prisma, reward.id, DAYS(9))).toBe(
      "skipped",
    );
    expect(await ledger(h.organizationId, "loyalty_reward")).toHaveLength(1);
    expect(await balance(h.organizationId)).toBe(1000);
    // Aviso interno, na categoria Financeiro, uma vez.
    const notes = await prisma.saasClientNotification.findMany({
      where: {
        organizationId: h.organizationId,
        dedupKey: `loyalty:${reward.id}`,
      },
    });
    expect(notes).toHaveLength(1);
    expect(notes[0]).toMatchObject({ category: "FINANCIAL", productKey: KEY });
  });

  it("quatro aprovações ao mesmo tempo emitem UM crédito", async () => {
    await mk("concorrencia");
    const { h, reward } = await eligible("lp-b");
    const results = await Promise.all(
      Array.from({ length: 4 }, () =>
        approveLoyaltyReward(prisma, reward.id, DAYS(8)),
      ),
    );
    expect(results.filter((r) => r === "approved")).toHaveLength(1);
    expect(await ledger(h.organizationId, "loyalty_reward")).toHaveLength(1);
    expect(await balance(h.organizationId)).toBe(1000);
  });

  it("estorno ANTES da aprovação cancela o marco e nada é emitido", async () => {
    await mk("estorno-antes");
    const { h, reward, charge } = await eligible("lp-c");
    await refund(h.subscriptionId, charge.id);
    expect(
      (
        await prisma.saasLoyaltyReward.findUniqueOrThrow({
          where: { id: reward.id },
        })
      ).status,
    ).toBe("CANCELED");
    expect(await approveLoyaltyReward(prisma, reward.id, DAYS(8))).toBe(
      "skipped",
    );
    expect(await balance(h.organizationId)).toBe(0);
    expect(await ledger(h.organizationId, "loyalty_reward")).toHaveLength(0);
  });

  it("estorno DEPOIS da aprovação devolve o crédito até o saldo; o que já foi usado não volta", async () => {
    await mk("estorno-depois");
    const { h, reward, charge } = await eligible("lp-d");
    await approveLoyaltyReward(prisma, reward.id, DAYS(8));
    // O cliente já usou R$ 4,00 do crédito numa cobrança.
    await prisma.$transaction((tx) =>
      applyCreditEntryInTx(tx, {
        organizationId: h.organizationId,
        productKey: KEY,
        kind: "charge_applied",
        amountCents: -400,
        idempotencyKey: nextKey("loy-use"),
      }),
    );
    await refund(h.subscriptionId, charge.id);
    expect(
      (
        await prisma.saasLoyaltyReward.findUniqueOrThrow({
          where: { id: reward.id },
        })
      ).status,
    ).toBe("REVERSED");
    const rev = await ledger(h.organizationId, "loyalty_reversal");
    expect(rev).toHaveLength(1);
    expect(rev[0]!.amountCents).toBe(-600);
    expect(rev[0]!.reason).toMatch(/400 centavos já usados/);
    expect(await balance(h.organizationId)).toBe(0); // nunca negativo
  });

  it("desconto percentual: calculado no servidor sobre a cobrança do marco", async () => {
    await mk("percent", { rewardType: "CREDIT_PERCENT", rewardAmount: 1000 });
    const { h, reward, charge } = await eligible("lp-e");
    await approveLoyaltyReward(prisma, reward.id, DAYS(8));
    expect(await balance(h.organizationId)).toBe(
      Math.round(charge.amountCents * 0.1),
    );
  });

  it("validade: o crédito não usado expira (FIFO), uma vez, e o saldo nunca fica negativo", async () => {
    await mk("validade", { expiresAfterDays: 10 });
    const { h, reward } = await eligible("lp-f");
    await approveLoyaltyReward(prisma, reward.id, DAYS(8));
    await prisma.$transaction((tx) =>
      applyCreditEntryInTx(tx, {
        organizationId: h.organizationId,
        productKey: KEY,
        kind: "charge_applied",
        amountCents: -400,
        idempotencyKey: nextKey("loy-use2"),
      }),
    );
    // Ainda dentro da validade: nada expira.
    expect(await expireLoyaltyReward(prisma, reward.id, DAYS(15))).toBe(
      "skipped",
    );
    expect(await expireLoyaltyReward(prisma, reward.id, DAYS(19))).toBe(
      "expired",
    );
    const exp = await ledger(h.organizationId, "loyalty_expired");
    expect(exp).toHaveLength(1);
    expect(exp[0]!.amountCents).toBe(-600);
    expect(await balance(h.organizationId)).toBe(0);
    expect(await expireLoyaltyReward(prisma, reward.id, DAYS(20))).toBe(
      "skipped",
    );
    expect(await ledger(h.organizationId, "loyalty_expired")).toHaveLength(1);
  });

  it("o job aprova o que venceu a carência e expira o que passou da validade", async () => {
    await mk("job", { expiresAfterDays: 5 });
    const { h, reward } = await eligible("lp-g");
    const early = await processLoyalty(prisma, DAYS(2));
    expect(early.approved).toBe(0);
    const ok = await processLoyalty(prisma, DAYS(8));
    expect(ok.approved).toBeGreaterThanOrEqual(1);
    expect(await balance(h.organizationId)).toBe(1000);
    const later = await processLoyalty(prisma, DAYS(20));
    expect(later.expired).toBeGreaterThanOrEqual(1);
    expect(await balance(h.organizationId)).toBe(0);
    expect(
      (
        await prisma.saasLoyaltyReward.findUniqueOrThrow({
          where: { id: reward.id },
        })
      ).status,
    ).toBe("EXPIRED");
  });

  it("programa encerrado antes da aprovação não paga", async () => {
    const p = await mk("encerrado-antes");
    const { h, reward } = await eligible("lp-h");
    await prisma.saasLoyaltyProgram.update({
      where: { id: p.id },
      data: { status: "ENDED" },
    });
    expect(await approveLoyaltyReward(prisma, reward.id, DAYS(8))).toBe(
      "canceled",
    );
    expect(await balance(h.organizationId)).toBe(0);
  });

  it("isolamento: o crédito entra só na carteira da organização do marco", async () => {
    await mk("isolamento");
    const a = await eligible("lp-i");
    const b = await holder("lp-j");
    await approveLoyaltyReward(prisma, a.reward.id, DAYS(8));
    expect(await balance(a.h.organizationId)).toBe(1000);
    expect(await balance(b.organizationId)).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// Fidelidade: leituras do cliente e resultados do Master (Feature-056.3)
// ---------------------------------------------------------------------------

describe("fidelidade: leituras (056.3)", () => {
  beforeEach(async () => {
    await prisma.saasLoyaltyProgram.updateMany({
      where: { status: "ACTIVE" },
      data: { status: "PAUSED" },
    });
  });

  afterAll(async () => {
    const programs = await prisma.saasLoyaltyProgram.findMany({
      where: { name: { startsWith: RUN } },
      select: { id: true },
    });
    const ids = programs.map((p) => p.id);
    await prisma.saasLoyaltyEnrollment.deleteMany({
      where: { programId: { in: ids } },
    });
    await prisma.saasLoyaltyReward.deleteMany({
      where: { programId: { in: ids } },
    });
    await prisma.saasLoyaltyProgram.deleteMany({ where: { id: { in: ids } } });
  });

  it("o cliente vê só o PRÓPRIO progresso, histórico e saldo (A × B)", async () => {
    const program = await createProgram(
      prisma,
      programCreateSchema.parse({
        productKey: KEY,
        name: `${RUN} leitura`,
        milestoneType: "PAID_RENEWALS",
        milestoneValue: 2,
        rewardType: "CREDIT_FIXED",
        rewardAmount: 700,
        graceDays: 0,
        maxPerOrganization: 3,
      }),
      "u-master-loyalty",
    );
    const a = await activeHolder("lv-a", "plus");
    const b = await activeHolder("lv-b", "plus");
    await jobAt(a.subscriptionId, NOW_RENEW);
    await simulate(a.userId, a.subscriptionId, "approved", NOW_RENEW);

    const viewA = await customerLoyaltyView(prisma, a.organizationId, KEY);
    const mine = viewA.programs.find((p) => p.id === program.id);
    // Uma renovação paga de duas: faltam 1 para o primeiro marco.
    expect(mine).toMatchObject({
      progress: 1,
      remaining: 1,
      milestoneValue: 2,
    });
    expect(viewA.history).toHaveLength(0);

    const viewB = await customerLoyaltyView(prisma, b.organizationId, KEY);
    expect(viewB.programs.find((p) => p.id === program.id)).toMatchObject({
      progress: 0,
      remaining: 2,
    });
    expect(viewB.history).toHaveLength(0);
    expect(viewB.balanceCents).toBe(0);
  });

  it("o marco aparece no histórico do dono e não no de outra organização", async () => {
    await createProgram(
      prisma,
      programCreateSchema.parse({
        productKey: KEY,
        name: `${RUN} historico`,
        milestoneType: "PAID_RENEWALS",
        milestoneValue: 1,
        rewardType: "CREDIT_FIXED",
        rewardAmount: 700,
        graceDays: 0,
        maxPerOrganization: 2,
      }),
      "u-master-loyalty",
    );
    const a = await activeHolder("lv-c", "plus");
    const b = await activeHolder("lv-d", "plus");
    await jobAt(a.subscriptionId, NOW_RENEW);
    await simulate(a.userId, a.subscriptionId, "approved", NOW_RENEW);
    const reward = await prisma.saasLoyaltyReward.findFirstOrThrow({
      where: { organizationId: a.organizationId },
    });
    await approveLoyaltyReward(
      prisma,
      reward.id,
      new Date(NOW_RENEW.getTime() + DAY),
    );

    const viewA = await customerLoyaltyView(prisma, a.organizationId, KEY);
    expect(viewA.history[0]).toMatchObject({
      status: "APPROVED",
      amountCents: 700,
      milestoneNumber: 1,
    });
    expect(viewA.balanceCents).toBe(700);
    const viewB = await customerLoyaltyView(prisma, b.organizationId, KEY);
    expect(viewB.history).toHaveLength(0);
    expect(viewB.balanceCents).toBe(0);
  });

  it("resultados do Master: contagem por estado e valor emitido/devolvido", async () => {
    const { id } = await createProgram(
      prisma,
      programCreateSchema.parse({
        productKey: KEY,
        name: `${RUN} resultados`,
        milestoneType: "PAID_RENEWALS",
        milestoneValue: 1,
        rewardType: "CREDIT_FIXED",
        rewardAmount: 900,
        graceDays: 0,
        maxPerOrganization: 2,
      }),
      "u-master-loyalty",
    );
    const h = await activeHolder("lv-e", "plus");
    await jobAt(h.subscriptionId, NOW_RENEW);
    await simulate(h.userId, h.subscriptionId, "approved", NOW_RENEW);
    const reward = await prisma.saasLoyaltyReward.findFirstOrThrow({
      where: { organizationId: h.organizationId },
    });
    const before = await loyaltyResults(prisma);
    expect(before.programs.find((p) => p.programId === id)).toMatchObject({
      eligible: 1,
      approved: 0,
      issuedCents: 0,
    });
    await approveLoyaltyReward(
      prisma,
      reward.id,
      new Date(NOW_RENEW.getTime() + DAY),
    );
    const after = await loyaltyResults(prisma);
    expect(after.programs.find((p) => p.programId === id)).toMatchObject({
      eligible: 0,
      approved: 1,
      issuedCents: 900,
      returnedCents: 0,
    });
  });
});

// ---------------------------------------------------------------------------
// Recuperação de clientes (Feature-057.1/057.2)
// ---------------------------------------------------------------------------

describe("recuperação: regras, detecção e job (057)", () => {
  const PREFIX = "TESTE-REC";
  const COUPON = `REC${Date.now().toString(36).toUpperCase()}`.slice(0, 20);
  const rule = (
    reason: "PAYMENT_PENDING" | "CANCELED" | "TRIAL_ENDED",
    over: Partial<Parameters<typeof createRule>[1]> = {},
  ) =>
    createRule(
      prisma,
      ruleCreateSchema.parse({
        productKey: KEY,
        reason,
        delayDays: 0,
        maxAttempts: 2,
        intervalDays: 3,
        title: `${PREFIX} ${reason}`,
        body: "Regularize para continuar usando.",
        ...over,
      }),
      "u-master-recovery",
    );
  const clean = async () => {
    await prisma.saasRecoveryAttempt.deleteMany({
      where: { rule: { title: { startsWith: PREFIX } } },
    });
    await prisma.saasRecoveryRule.deleteMany({
      where: { title: { startsWith: PREFIX } },
    });
    await prisma.saasCoupon.deleteMany({ where: { code: COUPON } });
  };
  beforeEach(async () => {
    await clean();
    // Outras regras ativas do banco de teste não podem interferir.
    await prisma.saasRecoveryRule.updateMany({
      where: { active: true },
      data: { active: false },
    });
  });
  afterAll(clean);

  const attemptsOf = (organizationId: string) =>
    prisma.saasRecoveryAttempt.findMany({
      where: { organizationId },
      orderBy: { attemptNumber: "asc" },
    });
  /** Titular com o pagamento da renovação vencido (assinatura em atraso). */
  const lateHolder = async (suffix: string) => {
    const h = await activeHolder(suffix, "plus");
    await jobAt(h.subscriptionId, NOW_RENEW);
    await jobAt(h.subscriptionId, AFTER_START);
    expect((await subRow(h.subscriptionId)).status).toBe("past_due");
    return h;
  };
  const at = (n: number) => new Date(AFTER_START.getTime() + n * DAY);

  it("pagamento pendente: avisa na central, respeita o intervalo e o máximo, e repetir não duplica", async () => {
    await rule("PAYMENT_PENDING");
    const h = await lateHolder("rc-a");
    const first = await runRecovery(prisma, at(0));
    expect(first.sent).toBeGreaterThanOrEqual(1);
    expect(await attemptsOf(h.organizationId)).toHaveLength(1);
    const note = await prisma.saasClientNotification.findFirstOrThrow({
      where: { organizationId: h.organizationId, source: "system" },
    });
    expect(note).toMatchObject({
      category: "FINANCIAL",
      title: `${PREFIX} PAYMENT_PENDING`,
      productKey: KEY,
    });
    // Mesmo dia, de novo: nada. Antes do intervalo (3 dias): nada.
    await runRecovery(prisma, at(0));
    await runRecovery(prisma, at(2));
    expect(await attemptsOf(h.organizationId)).toHaveLength(1);
    // Depois do intervalo: 2ª tentativa. Passou do máximo: nada mais.
    await runRecovery(prisma, at(4));
    expect(await attemptsOf(h.organizationId)).toHaveLength(2);
    await runRecovery(prisma, at(12));
    expect(await attemptsOf(h.organizationId)).toHaveLength(2);
    expect(
      await prisma.saasClientNotification.count({
        where: { organizationId: h.organizationId },
      }),
    ).toBe(2);
  });

  it("quem paga depois das mensagens vira RECOVERED e as mensagens param", async () => {
    await rule("PAYMENT_PENDING");
    const h = await lateHolder("rc-b");
    await runRecovery(prisma, at(0));
    expect((await attemptsOf(h.organizationId))[0]!.status).toBe("SENT");

    await simulate(h.userId, h.subscriptionId, "approved", AFTER_START);
    expect((await subRow(h.subscriptionId)).status).toBe("active");
    const run = await runRecovery(prisma, at(1));
    expect(run.recovered).toBeGreaterThanOrEqual(1);
    const [a] = await attemptsOf(h.organizationId);
    expect(a).toMatchObject({ status: "RECOVERED" });
    expect(a!.recoveredAt).toBeInstanceOf(Date);
    // Depois de regularizar, não há mais mensagem.
    await runRecovery(prisma, at(10));
    expect(await attemptsOf(h.organizationId)).toHaveLength(1);
  });

  it("cancelamento pedido gera a mensagem; desistir do cancelamento recupera; nada atrapalha o cancelar", async () => {
    await rule("CANCELED");
    const h = await activeHolder("rc-c", "plus");
    await cancelSubscriptionAsHolder(
      h.userId,
      { productKey: KEY, idempotencyKey: nextKey("rc-cancel") },
      { ...ctx, now: NOW0 },
    );
    expect((await subRow(h.subscriptionId)).status).toBe(
      "cancel_at_period_end",
    );
    await runRecovery(prisma, new Date(NOW0.getTime() + DAY));
    expect(await attemptsOf(h.organizationId)).toHaveLength(1);
    // A mensagem não muda o estado do cancelamento.
    expect((await subRow(h.subscriptionId)).status).toBe(
      "cancel_at_period_end",
    );

    await revokeCancellationAsHolder(
      h.userId,
      { productKey: KEY, idempotencyKey: nextKey("rc-revoke") },
      { ...ctx, now: new Date(NOW0.getTime() + 2 * DAY) },
    );
    await runRecovery(prisma, new Date(NOW0.getTime() + 3 * DAY));
    expect((await attemptsOf(h.organizationId))[0]!.status).toBe("RECOVERED");
  });

  it("cupom: precisa existir, estar ativo e valer para o produto; entra na mensagem só o código", async () => {
    await expect(
      rule("PAYMENT_PENDING", { couponCode: "NAOEXISTE" }),
    ).rejects.toThrow(/cupom/);
    await prisma.saasCoupon.create({
      data: {
        code: COUPON,
        discountType: "PERCENT",
        discountValue: 10,
        products: [KEY],
        remarketingReason: "PAYMENT_PENDING",
      },
    });
    await rule("PAYMENT_PENDING", { couponCode: COUPON });
    const h = await lateHolder("rc-d");
    await runRecovery(prisma, at(0));
    const note = await prisma.saasClientNotification.findFirstOrThrow({
      where: { organizationId: h.organizationId },
    });
    expect(note.body).toContain(`Use o cupom ${COUPON} ao contratar.`);
    // Cupom de outro produto é recusado.
    await prisma.saasCoupon.update({
      where: {
        id: (
          await prisma.saasCoupon.findFirstOrThrow({ where: { code: COUPON } })
        ).id,
      },
      data: { products: ["leadforge_flow"] },
    });
    await expect(
      createRule(
        prisma,
        ruleCreateSchema.parse({
          productKey: KEY,
          reason: "CANCELED",
          title: `${PREFIX} outra`,
          body: "x",
          couponCode: COUPON,
        }),
        "u",
      ),
    ).rejects.toThrow(/outro produto/);
  });

  it("regra pausada não age; uma regra por produto e motivo; só canais permitidos", async () => {
    const { id } = await rule("PAYMENT_PENDING");
    await expect(rule("PAYMENT_PENDING")).rejects.toThrow(/já existe/);
    await updateRule(prisma, id, { active: false });
    const h = await lateHolder("rc-e");
    await runRecovery(prisma, at(0));
    expect(await attemptsOf(h.organizationId)).toHaveLength(0);
    // Nenhum campo de canal externo existe no schema.
    expect(
      ruleCreateSchema.safeParse({
        productKey: KEY,
        reason: "CANCELED",
        title: "t",
        body: "b",
        channel: "EMAIL",
      }).success,
    ).toBe(false);
  });
});

describe("recuperação: indicadores e visão geral (057.3)", () => {
  const PREFIX = "TESTE-REC";
  const clean = async () => {
    await prisma.saasRecoveryAttempt.deleteMany({
      where: { rule: { title: { startsWith: PREFIX } } },
    });
    await prisma.saasRecoveryRule.deleteMany({
      where: { title: { startsWith: PREFIX } },
    });
  };
  beforeEach(async () => {
    await clean();
    await prisma.saasRecoveryRule.updateMany({
      where: { active: true },
      data: { active: false },
    });
  });
  afterAll(clean);
  const at = (n: number) => new Date(AFTER_START.getTime() + n * DAY);

  it("receita recuperada: o que foi pago desde a 1ª mensagem, uma vez por organização", async () => {
    await createRule(
      prisma,
      ruleCreateSchema.parse({
        productKey: KEY,
        reason: "PAYMENT_PENDING",
        title: `${PREFIX} receita`,
        body: "Regularize.",
        maxAttempts: 1,
      }),
      "u",
    );
    const before = await recoveryReport(prisma);
    const h = await activeHolder("rp-a", "plus");
    await jobAt(h.subscriptionId, NOW_RENEW);
    await jobAt(h.subscriptionId, AFTER_START);
    await runRecovery(prisma, at(0));
    await simulate(h.userId, h.subscriptionId, "approved", AFTER_START);
    await runRecovery(prisma, at(1));
    const paid = await prisma.saasCharge.findFirstOrThrow({
      where: { subscriptionId: h.subscriptionId, status: "paid" },
      orderBy: { periodStart: "desc" },
    });

    const after = await recoveryReport(prisma);
    expect(after.recoveredOrganizations - before.recoveredOrganizations).toBe(
      1,
    );
    expect(after.recoveredRevenueCents - before.recoveredRevenueCents).toBe(
      paid.amountCents,
    );
    const row = after.byReason.find((r) => r.reason === "PAYMENT_PENDING")!;
    expect(row.recovered).toBeGreaterThanOrEqual(1);
    expect(row.sent).toBeGreaterThanOrEqual(row.recovered);
    // O relatório não traz texto de cliente nem identificação.
    expect(JSON.stringify(after)).not.toMatch(/organizationId|@/);
  });

  it("visão geral: um bloco por frente e nenhum texto de cliente", async () => {
    const o = await experienceOverview(prisma);
    for (const key of [
      "nps",
      "onboarding",
      "waitlist",
      "loyalty",
      "recovery",
    ] as const) {
      expect(o[key]).not.toBeUndefined();
    }
    expect(o.recovery).toMatchObject({
      sent: expect.any(Number),
      recoveredOrganizations: expect.any(Number),
      recoveredRevenueCents: expect.any(Number),
    });
    expect(o.waitlist).toMatchObject({ subscribed: expect.any(Number) });
    expect(JSON.stringify(o)).not.toMatch(/@|organizationId/);
  });
});

describe("recuperação: excluir regra", () => {
  const PREFIX = "TESTE-REC";
  const clean = async () => {
    await prisma.saasRecoveryAttempt.deleteMany({
      where: { rule: { title: { startsWith: PREFIX } } },
    });
    await prisma.saasRecoveryRule.deleteMany({
      where: { title: { startsWith: PREFIX } },
    });
  };
  beforeEach(clean);
  afterAll(clean);
  const input = (title: string) =>
    ruleCreateSchema.parse({
      productKey: KEY,
      reason: "INACTIVE",
      title: `${PREFIX} ${title}`,
      body: "Texto.",
    });

  it("some da lista, não envia mais e permite recriar o mesmo motivo", async () => {
    const a = await createRule(prisma, input("a"), "u");
    await deleteRule(prisma, a.id);
    expect((await listRules(prisma)).some((r) => r.id === a.id)).toBe(false);
    const row = await prisma.saasRecoveryRule.findUniqueOrThrow({
      where: { id: a.id },
    });
    expect(row.deletedAt).not.toBeNull();
    expect(row.active).toBe(false);

    // Excluir de novo: já não existe.
    await expect(deleteRule(prisma, a.id)).rejects.toThrow(/inexistente/);

    // Recriar o mesmo produto/motivo reaproveita a linha, sem violar a unicidade.
    const b = await createRule(prisma, input("b"), "u");
    expect(b.id).toBe(a.id);
    const again = (await listRules(prisma)).find((r) => r.id === b.id);
    expect(again?.title).toBe(`${PREFIX} b`);
  });

  it("o histórico de mensagens da regra excluída é preservado", async () => {
    const a = await createRule(prisma, input("c"), "u");
    await prisma.saasRecoveryAttempt.create({
      data: {
        ruleId: a.id,
        organizationId: "org-hist-rec",
        productKey: KEY,
        reason: "INACTIVE",
        episodeKey: "ep1",
        attemptNumber: 1,
        status: "SENT",
        sentAt: new Date(),
        dedupKey: `${PREFIX}-hist-${a.id}`,
      },
    });
    await deleteRule(prisma, a.id);
    expect(
      await prisma.saasRecoveryAttempt.count({ where: { ruleId: a.id } }),
    ).toBe(1);
  });
});

describe("fidelidade: vínculo e quebra de sequência (058.1)", () => {
  const newProgram = (
    label: string,
    over: Partial<Parameters<typeof createProgram>[1]> = {},
  ) =>
    createProgram(
      prisma,
      programCreateSchema.parse({
        productKey: KEY,
        name: `${RUN} v-${label}`,
        milestoneType: "PAID_RENEWALS",
        milestoneValue: 1,
        rewardType: "CREDIT_FIXED",
        rewardAmount: 1000,
        graceDays: 7,
        maxPerOrganization: 2,
        ...over,
      }),
      "u-master-loyalty",
    );
  const hook = (organizationId: string, chargeId: string, now: Date) =>
    prisma.$transaction((tx) =>
      onLoyaltyChargePaid(tx, { organizationId, chargeId, now }),
    );
  const initialCharge = (subscriptionId: string) =>
    prisma.saasCharge.findFirstOrThrow({
      where: { subscriptionId, status: "paid" },
      orderBy: { periodStart: "asc" },
    });
  const enrollmentsOf = (organizationId: string) =>
    prisma.saasLoyaltyEnrollment.findMany({ where: { organizationId } });
  const rewardsOf = (organizationId: string) =>
    prisma.saasLoyaltyReward.findMany({ where: { organizationId } });

  beforeEach(async () => {
    await prisma.saasLoyaltyProgram.updateMany({
      where: { status: "ACTIVE" },
      data: { status: "PAUSED" },
    });
  });
  afterAll(async () => {
    const programs = await prisma.saasLoyaltyProgram.findMany({
      where: { name: { startsWith: RUN } },
      select: { id: true },
    });
    const ids = programs.map((p) => p.id);
    await prisma.saasLoyaltyEnrollment.deleteMany({
      where: { programId: { in: ids } },
    });
    await prisma.saasLoyaltyReward.deleteMany({
      where: { programId: { in: ids } },
    });
    await prisma.saasLoyaltyProgram.deleteMany({ where: { id: { in: ids } } });
  });

  it("programa ativo vincula quem paga: um vínculo com código, replay não duplica", async () => {
    const h = await activeHolder("lv-a", "plus");
    const { id } = await newProgram("ativo");
    const first = await initialCharge(h.subscriptionId);
    for (let i = 0; i < 3; i += 1)
      await hook(h.organizationId, first.id, NOW_RENEW);
    const rows = await enrollmentsOf(h.organizationId);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ programId: id, productKey: KEY });
    expect(rows[0]!.code).toMatch(/^FID-[0-9A-F]{10}$/);
  });

  it("pausado: quem já era vinculado continua; quem chega depois não entra nem ganha", async () => {
    const old = await activeHolder("lv-b1", "plus");
    const recent = await activeHolder("lv-b2", "plus");
    const { id } = await newProgram("pausa");
    await hook(
      old.organizationId,
      (await initialCharge(old.subscriptionId)).id,
      NOW_RENEW,
    );
    await prisma.saasLoyaltyProgram.update({
      where: { id },
      data: { status: "PAUSED" },
    });

    for (const h of [old, recent]) {
      await jobAt(h.subscriptionId, NOW_RENEW);
      await simulate(h.userId, h.subscriptionId, "approved", NOW_RENEW);
    }
    expect(await enrollmentsOf(old.organizationId)).toHaveLength(1);
    expect(await rewardsOf(old.organizationId)).toHaveLength(1);
    expect(await enrollmentsOf(recent.organizationId)).toHaveLength(0);
    expect(await rewardsOf(recent.organizationId)).toHaveLength(0);
  });

  it("pagamento em atraso quebra a sequência e o cliente é avisado uma vez", async () => {
    const h = await activeHolder("lv-c", "plus");
    const { id } = await newProgram("quebra", {
      milestoneType: "CONSECUTIVE_MONTHS",
      milestoneValue: 12,
    });
    const first = await initialCharge(h.subscriptionId);
    await hook(h.organizationId, first.id, NOW_RENEW);

    await jobAt(h.subscriptionId, NOW_RENEW);
    await jobAt(h.subscriptionId, AFTER_START);
    await simulate(h.userId, h.subscriptionId, "approved", AFTER_START);

    const [e] = await enrollmentsOf(h.organizationId);
    expect(e!.brokenAt).not.toBeNull();
    expect(e!.breakNotifiedAt).toBeNull();

    const notices = () =>
      prisma.saasClientNotification.findMany({
        where: {
          organizationId: h.organizationId,
          dedupKey: { startsWith: "loyalty-break:" },
        },
      });
    expect(await notices()).toHaveLength(0);
    await processLoyalty(prisma, AFTER_START);
    await processLoyalty(prisma, AFTER_START);
    expect(await notices()).toHaveLength(1);
    const after = await prisma.saasLoyaltyEnrollment.findUniqueOrThrow({
      where: { id: e!.id },
    });
    expect(after.breakNotifiedAt).not.toBeNull();
    expect(after.programId).toBe(id);
  });

  it("programa encerrado não vincula nem avisa", async () => {
    const h = await activeHolder("lv-d", "plus");
    const { id } = await newProgram("encerrado");
    await setProgramStatus(prisma, id, "ENDED");
    await hook(
      h.organizationId,
      (await initialCharge(h.subscriptionId)).id,
      NOW_RENEW,
    );
    expect(await enrollmentsOf(h.organizationId)).toHaveLength(0);
  });
});

describe("cancelamento: e-mail de confirmação ao titular (058.3)", () => {
  const send = sendEmail as unknown as ReturnType<typeof vi.fn>;
  const cancel = (userId: string, key: string) =>
    cancelSubscriptionAsHolder(
      userId,
      { productKey: KEY, idempotencyKey: key },
      { ...ctx, now: NOW0 },
    );
  const emailOf = async (userId: string) =>
    (await prisma.user.findUniqueOrThrow({ where: { id: userId } })).email;

  beforeEach(() => {
    send.mockClear();
    send.mockImplementation(async () => ({ success: true }));
  });

  it("confirma o cancelamento só ao titular e uma vez por pedido", async () => {
    const h = await activeHolder("cm-a", "plus");
    const key = nextKey("cm-cancel");
    await cancel(h.userId, key);
    const calls = send.mock.calls.map(
      (c) => c[0] as { to: string; subject: string },
    );
    expect(calls).toHaveLength(1);
    expect(calls[0]!.to).toBe(await emailOf(h.userId));
    expect(calls[0]!.subject).toMatch(/cancelamento/i);

    // Repetir o mesmo pedido não reenvia (idempotente).
    await cancel(h.userId, key);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("desfazer o cancelamento também avisa", async () => {
    const h = await activeHolder("cm-b", "plus");
    await cancel(h.userId, nextKey("cm-c2"));
    send.mockClear();
    await revokeCancellationAsHolder(
      h.userId,
      { productKey: KEY, idempotencyKey: nextKey("cm-r") },
      { ...ctx, now: NOW0 },
    );
    expect(send).toHaveBeenCalledTimes(1);
    expect((send.mock.calls[0]![0] as { subject: string }).subject).toMatch(
      /desfeito/i,
    );
  });

  it("falha de SMTP não derruba o cancelamento e fica registrada", async () => {
    const h = await activeHolder("cm-c", "plus");
    send.mockImplementation(async () => ({ success: false }));
    const result = await cancel(h.userId, nextKey("cm-f"));
    expect(result.outcome).toBe("cancelled");
    const failed = await prisma.saasBillingEvent.count({
      where: { subscriptionId: h.subscriptionId, type: "email_failed" },
    });
    expect(failed).toBe(1);
  });
});

describe("recuperação: remarketing e e-mail (058.4)", () => {
  const PREFIX = "TESTE-REC";
  const COUPON = `RMK${Date.now().toString(36).toUpperCase()}`.slice(0, 20);
  const send = sendEmail as unknown as ReturnType<typeof vi.fn>;
  const clean = async () => {
    await prisma.saasRecoveryAttempt.deleteMany({
      where: { rule: { title: { startsWith: PREFIX } } },
    });
    await prisma.saasRecoveryRule.deleteMany({
      where: { title: { startsWith: PREFIX } },
    });
    await prisma.saasCoupon.deleteMany({ where: { code: COUPON } });
  };
  beforeEach(async () => {
    await clean();
    await prisma.saasRecoveryRule.updateMany({
      where: { active: true },
      data: { active: false },
    });
    send.mockClear();
    send.mockImplementation(async () => ({ success: true }));
  });
  afterAll(clean);
  /** Titular com o pagamento da renovação vencido (assinatura em atraso). */
  const lateHolder = async (suffix: string) => {
    const h = await activeHolder(suffix, "plus");
    await jobAt(h.subscriptionId, NOW_RENEW);
    await jobAt(h.subscriptionId, AFTER_START);
    expect((await subRow(h.subscriptionId)).status).toBe("past_due");
    return h;
  };
  const at = (n: number) => new Date(AFTER_START.getTime() + n * DAY);
  const newRule = (over: Record<string, unknown> = {}) =>
    createRule(
      prisma,
      ruleCreateSchema.parse({
        productKey: KEY,
        reason: "PAYMENT_PENDING",
        title: `${PREFIX} rmk`,
        body: "Regularize para continuar.",
        ...over,
      }),
      "u-rmk",
    );
  const coupon = (reason: string | null) =>
    prisma.saasCoupon.create({
      data: {
        code: COUPON,
        discountType: "PERCENT",
        discountValue: 15,
        products: [KEY],
        remarketingReason: reason,
      },
    });

  it("cupom comum ou de outro motivo não serve a uma regra de remarketing", async () => {
    await coupon(null);
    await expect(newRule({ couponCode: COUPON })).rejects.toThrow(
      /remarketing/,
    );
    await prisma.saasCoupon.updateMany({
      where: { code: COUPON },
      data: { remarketingReason: "CANCELED" },
    });
    await expect(newRule({ couponCode: COUPON })).rejects.toThrow(
      /remarketing/,
    );
    await prisma.saasCoupon.updateMany({
      where: { code: COUPON },
      data: { remarketingReason: "PAYMENT_PENDING" },
    });
    await expect(newRule({ couponCode: COUPON })).resolves.toHaveProperty("id");
    // A lista de cupons de remarketing traz só o do motivo certo.
    const list = await listRemarketingCoupons(prisma);
    expect(list).toContainEqual(
      expect.objectContaining({ code: COUPON, reason: "PAYMENT_PENDING" }),
    );
  });

  it("canal com e-mail avisa o titular por e-mail; o canal interno não", async () => {
    await coupon("PAYMENT_PENDING");
    const { id } = await newRule({
      channel: "INTERNAL_EMAIL",
      couponCode: COUPON,
    });
    const h = await lateHolder("rm-a");
    await runRecovery(prisma, at(0));
    const mails = send.mock.calls.map(
      (c) => c[0] as { to: string; text: string },
    );
    const holder = await prisma.user.findUniqueOrThrow({
      where: { id: h.userId },
    });
    expect(mails.filter((m) => m.to === holder.email)).toHaveLength(1);
    expect(mails.find((m) => m.to === holder.email)!.text).toContain(COUPON);

    // Repetir o job não reenvia (a tentativa já existe).
    send.mockClear();
    await runRecovery(prisma, at(0));
    expect(send).not.toHaveBeenCalled();

    // Voltando ao canal interno, ninguém recebe e-mail.
    await updateRule(prisma, id, { channel: "INTERNAL" });
    const row = await prisma.saasRecoveryRule.findUniqueOrThrow({
      where: { id },
    });
    expect(row.channel).toBe("INTERNAL");
  });

  it("editar a regra sem informar o canal não muda o canal", async () => {
    const { id } = await newRule({ channel: "INTERNAL_EMAIL" });
    await updateRule(prisma, id, ruleUpdateSchema.parse({ active: false }));
    const row = await prisma.saasRecoveryRule.findUniqueOrThrow({
      where: { id },
    });
    expect(row.channel).toBe("INTERNAL_EMAIL");
  });
});

describe("recibos: acesso do titular e do Master (060.3)", () => {
  /** Titular com assinatura paga (provedor falso): devolve a cobrança paga. */
  async function paidHolder(suffix: string) {
    const h = await holder(suffix);
    const { body } = await proposal(h.userId);
    const created = await sub(h.userId, body);
    await simulatePayment(
      h.userId,
      { subscriptionId: created.subscription.id, result: "approved" },
      ctx,
    );
    const charge = await prisma.saasCharge.findFirstOrThrow({
      where: { subscriptionId: created.subscription.id, status: "paid" },
    });
    return {
      ...h,
      subscriptionId: created.subscription.id,
      chargeId: charge.id,
    };
  }

  it("o titular lista e baixa o PRÓPRIO recibo; o número aparece depois da emissão", async () => {
    const owner = await paidHolder("rec-dono");
    const before = await listReceiptsForHolder(owner.userId, KEY);
    expect(before).toHaveLength(1);
    expect(before[0]).toMatchObject({
      chargeId: owner.chargeId,
      status: { kind: "paid" },
      receiptNumber: null,
    });

    const file = await getReceiptPdfForHolder(owner.userId, owner.chargeId);
    expect(file.fileName).toMatch(/^REC-\d{4}-\d{6}\.pdf$/);
    expect(Buffer.from(file.bytes.slice(0, 5)).toString()).toBe("%PDF-");

    const after = await listReceiptsForHolder(owner.userId, KEY);
    expect(after[0]!.receiptNumber).toBe(file.fileName.replace(".pdf", ""));
    // Baixar de novo não emite outro recibo.
    await getReceiptPdfForHolder(owner.userId, owner.chargeId);
    expect(
      await prisma.saasReceipt.count({ where: { chargeId: owner.chargeId } }),
    ).toBe(1);
  });

  it("IDOR: outro titular não baixa, não lista e não faz emitir o recibo alheio", async () => {
    const owner = await paidHolder("rec-idor-dono");
    const intruder = await holder("rec-idor-intruso");

    await expect(
      getReceiptPdfForHolder(intruder.userId, owner.chargeId),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(await listReceiptsForHolder(intruder.userId, KEY)).toEqual([]);
    expect(
      await prisma.saasReceipt.count({ where: { chargeId: owner.chargeId } }),
    ).toBe(0);
    // Id que não existe responde igual: não confirma nada.
    await expect(
      getReceiptPdfForHolder(intruder.userId, "cobranca-que-nao-existe"),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("o Master só baixa a cobrança da organização informada", async () => {
    const owner = await paidHolder("rec-master-dono");
    const other = await holder("rec-master-outra");

    const file = await getReceiptPdfForMaster(
      owner.organizationId,
      owner.chargeId,
    );
    expect(Buffer.from(file.bytes.slice(0, 5)).toString()).toBe("%PDF-");
    await expect(
      getReceiptPdfForMaster(other.organizationId, owner.chargeId),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(
      (await listReceiptsForOrganization(owner.organizationId, KEY)).map(
        (r) => r.chargeId,
      ),
    ).toEqual([owner.chargeId]);
    expect(
      await listReceiptsForOrganization(other.organizationId, KEY),
    ).toEqual([]);
  });

  it("cobrança ainda não paga: sem recibo (409)", async () => {
    const h = await holder("rec-aberta");
    const { body } = await proposal(h.userId);
    const created = await sub(h.userId, body);
    const open = await prisma.saasCharge.findFirstOrThrow({
      where: { subscriptionId: created.subscription.id },
    });
    await expect(
      getReceiptPdfForHolder(h.userId, open.id),
    ).rejects.toMatchObject({ code: "NOT_PAID" });
    expect(
      await prisma.saasReceipt.count({ where: { chargeId: open.id } }),
    ).toBe(0);
    expect(
      describeBillingError(new ReceiptError("NOT_PAID", "x")),
    ).toMatchObject({ status: 409 });
    expect(
      describeBillingError(new ReceiptError("NOT_FOUND", "x")),
    ).toMatchObject({ status: 404 });
  });
});
