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
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { prisma } from "@backend/lib/prisma";
import { requireTestDatabaseUrl } from "../../../../test/guard-database";
import {
  bindOrganizationProduct,
  grantInitialPromotion,
  insertModule,
  insertOrganization,
  insertProduct,
  publishOfferVersion,
} from "../saas-catalog/repository";
import type { CatalogModule } from "../saas-catalog/types";
import {
  provisionIdempotencyKey,
  SIGNUP_PRODUCT_KEY,
} from "../saas-signup/key";
import { enableLedgerCleanup } from "./ledger-test-support";
import { resetSaasBillingProviderForTests } from "./provider/registry";
import { SaasBillingError } from "./types";
import { quoteHash, QUOTE_TTL_MS, SUBSCRIPTION_TERMS_VERSION } from "./quote";
import {
  describeBillingError,
  getQuote,
  getStatus,
  simulatePayment,
  subscribe,
} from "./self-service";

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
    for (const key of ["erp.processos", "erp.premium_only"]) {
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

  it("e-mail não verificado não consulta; sem 2FA consulta mas não contrata nem simula", async () => {
    const unverified = await holder("sem-email", { emailVerified: false });
    await expect(
      getQuote(unverified.userId, request(), ctx),
    ).rejects.toMatchObject({ code: "EMAIL_NOT_VERIFIED", status: 403 });
    await expect(statusOf(unverified.userId)).rejects.toMatchObject({
      code: "EMAIL_NOT_VERIFIED",
    });

    const noTwoFactor = await holder("sem-2fa", { twoFactor: false });
    const { body } = await proposal(noTwoFactor.userId);
    await expect(sub(noTwoFactor.userId, body)).rejects.toMatchObject({
      code: "TWO_FACTOR_REQUIRED",
      status: 403,
    });
    await expect(
      simulatePayment(
        noTwoFactor.userId,
        { subscriptionId: "sub-inexistente", result: "approved" },
        ctx,
      ),
    ).rejects.toMatchObject({ code: "TWO_FACTOR_REQUIRED" });
    expect(
      await prisma.saasSubscription.count({
        where: { organizationId: noTwoFactor.organizationId },
      }),
    ).toBe(0);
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

describe("respostas de erro", () => {
  it("não vazam detalhe interno", () => {
    expect(describeBillingError(new Error("segredo interno"))).toBeNull();
    expect(
      describeBillingError(new SaasBillingError("AMOUNT_INVALID", "x")),
    ).toBeNull();
  });
});
