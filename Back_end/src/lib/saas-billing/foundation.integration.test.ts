/**
 * Fundação das assinaturas SaaS (Feature-015.1) em Postgres descartável.
 *
 * Rode com o banco `_test`/`_ci` já exportado, em arquivo único e serial:
 *   node scripts/run-with-test-env.mjs npx vitest run Back_end/src/lib/saas-billing/foundation.integration.test.ts --maxWorkers=1
 *
 * Só verifica as regras do banco e do preço. Não chama gateway, não cria
 * Invoice/Payment/Tenant e não usa o banco de desenvolvimento.
 */

import { createHash } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@backend/lib/prisma";
import { approvePayment, enableLedgerCleanup } from "./ledger-test-support";
import { requireTestDatabaseUrl } from "../../../../test/guard-database";
import { parseOfferSnapshot } from "../saas-catalog/publication";
import {
  bindOrganizationProduct,
  insertModule,
  insertOrganization,
  insertProduct,
  loadEffectiveRights,
  publishOfferVersion,
} from "../saas-catalog/repository";
import { moduleByKey } from "../saas-catalog/resolve";
import { AuthorizedOrganizationScope } from "../saas-catalog/scope";
import type { CatalogModule } from "../saas-catalog/types";
import { assertChargeConsistent, priceCharge } from "./pricing";

const NOW = new Date("2032-01-01T00:00:00.000Z");
const MONTH = new Date("2032-02-01T00:00:00.000Z");
const MONTH2 = new Date("2032-03-01T00:00:00.000Z");
const RUN = `f151-${Date.now()}`;
const KEY = "erp_juridico" as const;

const processos = (openCases: number): CatalogModule => ({
  key: "erp.processos",
  features: ["process"],
  write: true,
  limits: { openCases },
});

const pricing = {
  stage: "internal_test",
  currency: "BRL",
  packages: {
    plus: { monthlyCents: 1000, yearlyCents: 10000 },
    premium: { monthlyCents: 3000 },
  },
};

function snapshot(withPricing: boolean, extra: object = {}) {
  return {
    packages: {
      free: [processos(10)],
      plus: [processos(100)],
      premium: [processos(1000)],
    },
    promotion: null,
    ...(withPricing ? { pricing } : {}),
    ...extra,
  };
}

let productId = "";
let pricedVersion = "";
let unpricedVersion = "";
let plusOnlyVersion = "";
let tenantsBefore = 0;
let invoicesBefore = 0;
let paymentsBefore = 0;
let clientsBefore = 0;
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
    await tx.saasBillingEvent.deleteMany({
      where: { dedupKey: { startsWith: RUN } },
    });
    await tx.saasCharge.deleteMany({
      where: { subscriptionId: { in: subIds } },
    });
    await tx.saasSubscription.deleteMany({ where: { productId: id } });
    await tx.saasGrantEvent.deleteMany({ where: { productId: id } });
    await tx.saasPackageAssignment.deleteMany({ where: { productId: id } });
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
  clientsBefore = await prisma.client.count();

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
      name: "Processos",
    });
    const priced = await publishOfferVersion(tx, {
      productId: product.id,
      versionNumber: 1,
      limitsApproved: true,
      snapshot: snapshot(true),
      now: NOW,
    });
    const unpriced = await publishOfferVersion(tx, {
      productId: product.id,
      versionNumber: 2,
      limitsApproved: true,
      snapshot: snapshot(false),
      now: NOW,
    });
    const plusOnly = await publishOfferVersion(tx, {
      productId: product.id,
      versionNumber: 3,
      limitsApproved: true,
      snapshot: snapshot(true, {
        pricing: { ...pricing, packages: { plus: { monthlyCents: 500 } } },
      }),
      now: NOW,
    });
    return {
      productId: product.id,
      priced: priced.id,
      unpriced: unpriced.id,
      plusOnly: plusOnly.id,
    };
  });
  productId = created.productId;
  pricedVersion = created.priced;
  unpricedVersion = created.unpriced;
  plusOnlyVersion = created.plusOnly;
});

afterAll(async () => {
  if (productId) await purge(productId);
  expect(await prisma.tenant.count()).toBe(tenantsBefore);
  expect(await prisma.invoice.count()).toBe(invoicesBefore);
  expect(await prisma.payment.count()).toBe(paymentsBefore);
  expect(await prisma.client.count()).toBe(clientsBefore);
  await prisma.$disconnect();
});

async function organization(suffix: string, version: string | null) {
  const row = await prisma.$transaction((tx) =>
    insertOrganization(tx, `${RUN}-${suffix}`),
  );
  organizationIds.push(row.id);
  const scope = AuthorizedOrganizationScope.fromLoadedRow(row);
  if (version) {
    await prisma.$transaction((tx) =>
      bindOrganizationProduct(tx, {
        scope,
        productKey: KEY,
        offerVersionId: version,
      }),
    );
  }
  return { id: row.id, scope };
}

const quoteHash = (seed: string) =>
  createHash("sha256").update(seed).digest("hex");

function subscriptionData(
  organizationId: string,
  overrides: Record<string, unknown> = {},
) {
  const key = `${RUN}-${Math.random().toString(36).slice(2)}`;
  return {
    organizationId,
    productId,
    offerVersionId: pricedVersion,
    holderUserId: "user-titular-1",
    packageCode: "plus" as const,
    billingCycle: "monthly" as const,
    consentQuoteHash: quoteHash(key),
    consentAt: NOW,
    idempotencyKey: key,
    ...overrides,
  };
}

async function newSubscription(
  organizationId: string,
  overrides: Record<string, unknown> = {},
) {
  return prisma.saasSubscription.create({
    data: subscriptionData(organizationId, overrides),
  });
}

function chargeData(
  subscriptionId: string,
  organizationId: string,
  overrides: Record<string, unknown> = {},
) {
  const priced = priceCharge(
    parseOfferSnapshot(snapshot(true)),
    "plus",
    "monthly",
  );
  assertChargeConsistent(priced);
  return {
    subscriptionId,
    offerVersionId: pricedVersion,
    organizationId,
    packageCode: "plus" as const,
    billingCycle: "monthly" as const,
    periodStart: MONTH,
    periodEnd: MONTH2,
    dueAt: MONTH,
    amountCents: priced.amountCents,
    currency: priced.currency,
    lines: priced.lines,
    ...overrides,
  };
}

describe("estruturas financeiras da assinatura", () => {
  it("cria assinatura, cobrança e evento válidos, em centavos e BRL", async () => {
    const org = await organization("ok", pricedVersion);
    const sub = await newSubscription(org.id);
    expect(sub.status).toBe("pending_payment");
    expect(sub.currentPeriodStart).toBeNull();

    const charge = await prisma.saasCharge.create({
      data: chargeData(sub.id, org.id),
    });
    expect(charge.amountCents).toBe(1000);
    expect(charge.currency).toBe("BRL");
    expect(charge.status).toBe("open");
    expect(charge.paidAt).toBeNull();

    const event = await prisma.saasBillingEvent.create({
      data: {
        subscriptionId: sub.id,
        chargeId: charge.id,
        source: "customer",
        dedupKey: `${RUN}-ev-ok`,
        type: "subscription_requested",
        toStatus: "pending_payment",
        payloadDigest: quoteHash("payload"),
        safeFields: { packageCode: "plus" },
      },
    });
    expect(event.dedupKey).toBe(`${RUN}-ev-ok`);
  });

  it("aceita preço anual da mesma versão e recusa ciclo sem preço", async () => {
    const org = await organization("anual", pricedVersion);
    await expect(
      newSubscription(org.id, { billingCycle: "yearly" }),
    ).resolves.toMatchObject({ billingCycle: "yearly" });

    const other = await organization("sem-anual", pricedVersion);
    await expect(
      newSubscription(other.id, {
        packageCode: "premium",
        billingCycle: "yearly",
      }),
    ).rejects.toThrow(/saas_subscription_version_unpriced/);
  });
});

describe("unicidade e idempotência", () => {
  it("uma assinatura viva por organização e produto; terminal libera outra", async () => {
    const org = await organization("unica", pricedVersion);
    const first = await newSubscription(org.id);
    await expect(newSubscription(org.id)).rejects.toMatchObject({
      code: "P2002",
    });

    await prisma.saasSubscription.update({
      where: { id: first.id },
      data: { status: "abandoned" },
    });
    await expect(newSubscription(org.id)).resolves.toMatchObject({
      status: "pending_payment",
    });
  });

  it("repetir a mesma chave de idempotência da assinatura é recusado", async () => {
    const org = await organization("idem", pricedVersion);
    const other = await organization("idem2", pricedVersion);
    const sub = await newSubscription(org.id);
    await expect(
      newSubscription(other.id, { idempotencyKey: sub.idempotencyKey }),
    ).rejects.toMatchObject({ code: "P2002" });
  });

  it("um período só tem uma cobrança, e só uma cobrança fica aberta", async () => {
    const org = await organization("periodo", pricedVersion);
    const sub = await newSubscription(org.id);
    const first = await prisma.saasCharge.create({
      data: chargeData(sub.id, org.id),
    });

    await expect(
      prisma.saasCharge.create({ data: chargeData(sub.id, org.id) }),
    ).rejects.toMatchObject({ code: "P2002" });

    // outro período com a primeira ainda aberta: índice parcial recusa
    await expect(
      prisma.saasCharge.create({
        data: chargeData(sub.id, org.id, {
          periodStart: MONTH2,
          periodEnd: new Date("2032-04-01T00:00:00.000Z"),
          dueAt: MONTH2,
        }),
      }),
    ).rejects.toMatchObject({ code: "P2002" });

    await prisma.saasCharge.update({
      where: { id: first.id },
      data: { status: "void" },
    });
    await expect(
      prisma.saasCharge.create({
        data: chargeData(sub.id, org.id, {
          periodStart: MONTH2,
          periodEnd: new Date("2032-04-01T00:00:00.000Z"),
          dueAt: MONTH2,
        }),
      }),
    ).resolves.toMatchObject({ status: "open" });
  });

  it("duas cobranças simultâneas do mesmo período geram uma só", async () => {
    const org = await organization("corrida", pricedVersion);
    const sub = await newSubscription(org.id);
    const results = await Promise.allSettled([
      prisma.saasCharge.create({ data: chargeData(sub.id, org.id) }),
      prisma.saasCharge.create({ data: chargeData(sub.id, org.id) }),
      prisma.saasCharge.create({ data: chargeData(sub.id, org.id) }),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(
      await prisma.saasCharge.count({ where: { subscriptionId: sub.id } }),
    ).toBe(1);
  });

  it("o mesmo evento não entra duas vezes e o diário não muda nem se apaga", async () => {
    const org = await organization("evento", pricedVersion);
    const sub = await newSubscription(org.id);
    const data = {
      subscriptionId: sub.id,
      source: "provider_webhook" as const,
      dedupKey: `${RUN}-ev-dup`,
      type: "payment_confirmed",
    };
    const row = await prisma.saasBillingEvent.create({ data });
    await expect(
      prisma.saasBillingEvent.create({ data }),
    ).rejects.toMatchObject({ code: "P2002" });
    await expect(
      prisma.saasBillingEvent.update({
        where: { id: row.id },
        data: { type: "outra_coisa" },
      }),
    ).rejects.toThrow(/saas_(ledger_)?immutable/);
    await expect(
      prisma.saasBillingEvent.delete({ where: { id: row.id } }),
    ).rejects.toThrow(/saas_(ledger_)?immutable/);
  });

  it("recusa chave de evento vazia, digest fora de sha256 e charge sem assinatura", async () => {
    const org = await organization("evento-invalido", pricedVersion);
    const sub = await newSubscription(org.id);
    const base = {
      subscriptionId: sub.id,
      source: "job" as const,
      type: "x",
    };
    await expect(
      prisma.saasBillingEvent.create({ data: { ...base, dedupKey: "" } }),
    ).rejects.toThrow(/dedup_key_len|check/i);
    await expect(
      prisma.saasBillingEvent.create({
        data: { ...base, dedupKey: `${RUN}-dg`, payloadDigest: "abc" },
      }),
    ).rejects.toThrow(/digest_sha256|check/i);
    await expect(
      prisma.saasBillingEvent.create({
        data: {
          source: "job",
          type: "x",
          dedupKey: `${RUN}-orf`,
          chargeId: "qualquer",
        },
      }),
    ).rejects.toThrow(/charge_needs_subscription|check/i);
  });
});

describe("cobrança nunca para o Free e nunca com valor inválido", () => {
  it("o Basic sem preço na versão não é assinável (app e banco)", async () => {
    const org = await organization("free", pricedVersion);
    await expect(
      newSubscription(org.id, { packageCode: "free" }),
    ).rejects.toThrow();
    await expect(
      prisma.$executeRaw`INSERT INTO "SaasSubscription"
        ("id","organizationId","productId","offerVersionId","holderUserId","packageCode","billingCycle","consentQuoteHash","consentAt","idempotencyKey","updatedAt")
        VALUES (${`${RUN}-raw`}, ${org.id}, ${productId}, ${pricedVersion}, 'u', 'free', 'monthly', ${quoteHash("a")}, now(), ${`${RUN}-raw-key`}, now())`,
    ).rejects.toThrow(/saas_subscription_version_unpriced/);
    expect(
      await prisma.saasSubscription.count({
        where: { organizationId: org.id },
      }),
    ).toBe(0);
  });

  it.each([
    ["valor zero", { amountCents: 0 }],
    ["valor negativo", { amountCents: -1000 }],
    ["moeda diferente de BRL", { currency: "USD" }],
    ["período invertido", { periodEnd: NOW }],
  ])("recusa cobrança com %s", async (_label, override) => {
    const org = await organization(`inv-${_label.slice(0, 4)}`, pricedVersion);
    const sub = await newSubscription(org.id);
    await expect(
      prisma.saasCharge.create({
        data: chargeData(sub.id, org.id, override),
      }),
    ).rejects.toThrow();
    expect(
      await prisma.saasCharge.count({ where: { subscriptionId: sub.id } }),
    ).toBe(0);
  });

  it.each([
    ["sem linhas", { lines: [] }],
    ["linhas que não fecham o total", { amountCents: 999 }],
    [
      "linha com valor negativo",
      { lines: [{ code: "x", amountCents: -1000 }] },
    ],
    [
      "linha com valor fracionado",
      { lines: [{ code: "x", amountCents: 10.5 }] },
    ],
    ["linhas como objeto", { lines: { amountCents: 1000 } }],
  ])("recusa cobrança %s", async (_label, override) => {
    const org = await organization(`ln-${_label.slice(0, 4)}`, pricedVersion);
    const sub = await newSubscription(org.id);
    await expect(
      prisma.saasCharge.create({
        data: chargeData(sub.id, org.id, override),
      }),
    ).rejects.toThrow(/saas_charge_/);
  });

  it("cobrança nasce aberta e não paga assinatura terminal", async () => {
    const org = await organization("nasce", pricedVersion);
    const sub = await newSubscription(org.id);
    await expect(
      prisma.saasCharge.create({
        data: chargeData(sub.id, org.id, { status: "paid", paidAt: NOW }),
      }),
    ).rejects.toThrow(/saas_charge_must_start_open/);

    await prisma.saasSubscription.update({
      where: { id: sub.id },
      data: { status: "abandoned" },
    });
    await expect(
      prisma.saasCharge.create({ data: chargeData(sub.id, org.id) }),
    ).rejects.toThrow(/saas_charge_subscription_terminal/);
  });
});

describe("organização, oferta e preço compatíveis", () => {
  it("recusa organização sem vínculo com o produto", async () => {
    const org = await organization("sem-vinculo", null);
    await expect(newSubscription(org.id)).rejects.toThrow(
      /saas_version_mismatch/,
    );
  });

  it("recusa versão diferente da ligada à organização", async () => {
    const org = await organization("outra-versao", pricedVersion);
    await expect(
      newSubscription(org.id, { offerVersionId: plusOnlyVersion }),
    ).rejects.toThrow(/saas_version_mismatch/);
  });

  it("recusa versão sem preço, mesmo ligada à organização", async () => {
    const org = await organization("sem-preco", unpricedVersion);
    await expect(
      newSubscription(org.id, { offerVersionId: unpricedVersion }),
    ).rejects.toThrow(/saas_subscription_version_unpriced/);
  });

  it("recusa pacote que a versão não precifica", async () => {
    const org = await organization("so-plus", plusOnlyVersion);
    await expect(
      newSubscription(org.id, {
        offerVersionId: plusOnlyVersion,
        packageCode: "premium",
      }),
    ).rejects.toThrow(/saas_subscription_version_unpriced/);
    await expect(
      newSubscription(org.id, { offerVersionId: plusOnlyVersion }),
    ).resolves.toMatchObject({ packageCode: "plus" });
  });

  it("cobrança não aponta para assinatura de outra organização", async () => {
    const a = await organization("iso-a", pricedVersion);
    const b = await organization("iso-b", pricedVersion);
    const subA = await newSubscription(a.id);
    await expect(
      prisma.saasCharge.create({ data: chargeData(subA.id, b.id) }),
    ).rejects.toMatchObject({ code: "P2003" });
  });
});

describe("congelamento e estados", () => {
  it("assinatura nasce pendente, sem período e sem direito pago", async () => {
    const org = await organization("pendente", pricedVersion);
    await expect(
      newSubscription(org.id, {
        status: "active",
        currentPeriodStart: NOW,
        currentPeriodEnd: MONTH,
      }),
    ).rejects.toThrow(/saas_subscription_must_start_pending/);
  });

  it("período e estado precisam combinar", async () => {
    const org = await organization("periodo-estado", pricedVersion);
    const sub = await newSubscription(org.id);
    await expect(
      prisma.saasSubscription.update({
        where: { id: sub.id },
        data: { status: "active" },
      }),
    ).rejects.toThrow(/status_needs_period|check/i);
    await expect(
      prisma.saasSubscription.update({
        where: { id: sub.id },
        data: { currentPeriodStart: NOW },
      }),
    ).rejects.toThrow(/period_pair|check/i);
    await expect(
      prisma.saasSubscription.update({
        where: { id: sub.id },
        data: { currentPeriodStart: MONTH, currentPeriodEnd: NOW },
      }),
    ).rejects.toThrow(/period_pair|check/i);
  });

  it("identidade, consentimento e versão não mudam; terminal não reabre", async () => {
    const org = await organization("identidade", pricedVersion);
    const sub = await newSubscription(org.id);
    for (const data of [
      { offerVersionId: plusOnlyVersion },
      { holderUserId: "outro-usuario" },
      { consentQuoteHash: quoteHash("outro") },
      { idempotencyKey: `${RUN}-troca` },
    ]) {
      await expect(
        prisma.saasSubscription.update({ where: { id: sub.id }, data }),
      ).rejects.toThrow(
        /saas_subscription_identity|saas_subscription_version_frozen/,
      );
    }
    await prisma.saasSubscription.update({
      where: { id: sub.id },
      data: { status: "abandoned" },
    });
    await expect(
      prisma.saasSubscription.update({
        where: { id: sub.id },
        data: { status: "pending_payment" },
      }),
    ).rejects.toThrow(
      /saas_subscription_transition: abandoned -> pending_payment/,
    );
  });

  it("cobrança congela valor e período e só avança de estado", async () => {
    const org = await organization("congela", pricedVersion);
    const sub = await newSubscription(org.id);
    const charge = await prisma.saasCharge.create({
      data: chargeData(sub.id, org.id),
    });
    for (const data of [
      { amountCents: 1 },
      { currency: "BRL2" },
      { periodEnd: new Date("2033-01-01T00:00:00.000Z") },
      { lines: [{ code: "x", amountCents: 1 }] },
    ]) {
      await expect(
        prisma.saasCharge.update({ where: { id: charge.id }, data }),
      ).rejects.toThrow(/saas_charge_frozen|check/i);
    }
    // pago exige paidAt (check), tentativa aprovada e não volta para aberto
    await approvePayment(prisma, charge.id);
    await expect(
      prisma.saasCharge.update({
        where: { id: charge.id },
        data: { status: "paid" },
      }),
    ).rejects.toThrow(/paid_at_matches_status|check/i);
    await prisma.saasCharge.update({
      where: { id: charge.id },
      data: { status: "paid", paidAt: MONTH },
    });
    await expect(
      prisma.saasCharge.update({
        where: { id: charge.id },
        data: { status: "open", paidAt: null },
      }),
    ).rejects.toThrow(/saas_charge_status_transition/);
    await expect(
      prisma.saasCharge.update({
        where: { id: charge.id },
        data: { paidAt: MONTH2 },
      }),
    ).rejects.toThrow(/saas_charge_frozen/);
    await expect(
      prisma.saasCharge.update({
        where: { id: charge.id },
        data: { status: "refunded" },
      }),
    ).resolves.toMatchObject({ status: "refunded" });
  });

  it("histórico financeiro não se apaga fora de manutenção", async () => {
    const org = await organization("sem-delete", pricedVersion);
    const sub = await newSubscription(org.id);
    const charge = await prisma.saasCharge.create({
      data: chargeData(sub.id, org.id),
    });
    await expect(
      prisma.saasCharge.delete({ where: { id: charge.id } }),
    ).rejects.toThrow(/saas_(ledger_)?immutable/);
    await expect(
      prisma.saasSubscription.delete({ where: { id: sub.id } }),
    ).rejects.toThrow(/saas_(ledger_)?immutable|foreign key|P2003/i);
  });
});

describe("compatibilidade com o catálogo e isolamento da agência", () => {
  it("assinatura sem pagamento confirmado não concede direito pago nem vira ativa", async () => {
    const org = await organization("sem-direito", pricedVersion);
    const sub = await newSubscription(org.id);
    // pendente: o Free segue valendo, nada de pacote pago
    const pending = await loadEffectiveRights(prisma, org.scope, KEY, {
      now: new Date(NOW.getTime() + 1000),
    });
    expect(pending.paidPackageApplies).toBe(false);
    expect(pending.generatesInvoice).toBe(false);
    expect(moduleByKey(pending, "erp.processos")?.limits.openCases).toBe(10);

    // ativar na marra, sem cobrança paga cobrindo o período, o banco recusa
    await expect(
      prisma.saasSubscription.update({
        where: { id: sub.id },
        data: {
          status: "active",
          currentPeriodStart: NOW,
          currentPeriodEnd: MONTH,
        },
      }),
    ).rejects.toThrow(/saas_subscription_unpaid_period/);
    const after = await loadEffectiveRights(prisma, org.scope, KEY, {
      now: new Date(NOW.getTime() + 1000),
    });
    expect(after.paidPackageApplies).toBe(false);
  });

  it("versão sem preço segue carregando direitos como antes", async () => {
    const org = await organization("compat", unpricedVersion);
    const rights = await loadEffectiveRights(prisma, org.scope, KEY, {
      now: NOW,
    });
    expect(rights.offerVersionId).toBe(unpricedVersion);
    expect(moduleByKey(rights, "erp.processos")?.limits.openCases).toBe(10);
    const row = await prisma.saasOfferVersion.findUniqueOrThrow({
      where: { id: unpricedVersion },
    });
    expect("pricing" in (row.snapshot as object)).toBe(false);
  });

  it("o preço fica congelado na versão publicada", async () => {
    const row = await prisma.saasOfferVersion.findUniqueOrThrow({
      where: { id: pricedVersion },
    });
    const parsed = parseOfferSnapshot(row.snapshot);
    expect(parsed.pricing?.packages.plus?.monthlyCents).toBe(1000);
    await expect(
      prisma.saasOfferVersion.update({
        where: { id: pricedVersion },
        data: { snapshot: JSON.parse(JSON.stringify(snapshot(false))) },
      }),
    ).rejects.toThrow(/saas_(ledger_)?immutable/);
  });

  it("as tabelas da agência não ganham linha (conferido também no afterAll)", async () => {
    expect(await prisma.invoice.count()).toBe(invoicesBefore);
    expect(await prisma.payment.count()).toBe(paymentsBefore);
    expect(await prisma.tenant.count()).toBe(tenantsBefore);
  });
});
