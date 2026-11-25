/**
 * Subscribe da assinatura SaaS (Feature-061) contra o Postgres descartável:
 * trava única no livro, renovação, estados da cobrança e corrida entre
 * webhook e conciliação. O `fetch` da Graph API é mockado: nenhum teste chama
 * a Meta.
 *
 *   node scripts/run-with-test-env.mjs npx vitest run Back_end/src/lib/tracking/saas-subscribe.integration.test.ts --maxWorkers=1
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
import type { Prisma } from "@prisma/client";
import { prisma } from "@backend/lib/prisma";
import { requireTestDatabaseUrl } from "../../../../test/guard-database";
import {
  disableTriggersForTest,
  enableLedgerCleanup,
} from "../saas-billing/ledger-test-support";
import {
  bindOrganizationProduct,
  insertModule,
  insertOrganization,
  insertProduct,
  publishOfferVersion,
} from "../saas-catalog/repository";
import { AuthorizedOrganizationScope } from "../saas-catalog/scope";
import type { CatalogModule } from "../saas-catalog/types";
import { createSubscriptionIntent } from "../saas-billing/repository";
import {
  rememberSubscribeAttribution,
  sendSaasSubscribe,
} from "./saas-subscribe";

const KEY = "erp_juridico" as const;
const RUN = `sub61-${Date.now()}`;
const NOW = new Date("2032-03-10T15:00:00.000Z");
const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const FBP = "fb.1.1732540000000.123456789";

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

/** Produtos de teste de outros arquivos que podem ter ficado para trás. */
const KNOWN_TEST_PREFIXES = ["sub61", "mail33", "mp22", "f15", "rec60"];

let productId = "";
let versionId = "";
const organizationIds: string[] = [];
const userIds: string[] = [];
let seq = 0;
const fetchMock = vi.fn();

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
    !KNOWN_TEST_PREFIXES.some((prefix) => existing.name.startsWith(prefix))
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

beforeEach(() => {
  fetchMock.mockReset();
  fetchMock.mockResolvedValue({ ok: true, json: async () => ({}) });
  vi.stubGlobal("fetch", fetchMock);
  vi.stubEnv("NODE_ENV", "production");
  vi.stubEnv("META_CAPI_ACCESS_TOKEN", "token-de-teste");
  vi.stubEnv("META_CAPI_API_VERSION", "v23.0");
  vi.stubEnv("META_CAPI_TEST_EVENT_CODE", "");
  vi.spyOn(console, "info").mockImplementation(() => undefined);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

/** O livro congela cobranças (gatilhos); o teste monta o estado só no `_test`. */
const raw = <T>(fn: (tx: Prisma.TransactionClient) => Promise<T>) =>
  prisma.$transaction(async (tx) => {
    await disableTriggersForTest(tx);
    return fn(tx);
  });

async function contract(options: { consent?: boolean } = {}) {
  seq += 1;
  const holder = await prisma.user.create({
    data: {
      email: `titular${seq}-${RUN}@subscribe.test`,
      password: "x",
      name: "Titular",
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
  await rememberSubscribeAttribution(prisma, {
    subscriptionId: result.subscription.id,
    marketingConsent: options.consent !== false,
    fbp: FBP,
    fbc: null,
    userAgent: "Navegador/1.0",
  });
  return { sub: result.subscription, charge: result.charge! };
}

async function settle(
  chargeId: string,
  data: { status?: "paid" | "refunded"; paidAt?: Date; amountCents?: number },
) {
  await raw((tx) =>
    tx.saasCharge.update({
      where: { id: chargeId },
      data: {
        status: data.status ?? "paid",
        paidAt: data.paidAt ?? new Date(NOW.getTime() - HOUR),
        ...(data.amountCents !== undefined
          ? { amountCents: data.amountCents }
          : {}),
      },
    }),
  );
}

async function ledger(subscriptionId: string) {
  return prisma.saasBillingEvent.findMany({
    where: { subscriptionId, type: { startsWith: "meta_" } },
    select: { type: true, chargeId: true, safeFields: true },
    orderBy: { createdAt: "asc" },
  });
}

describe("Subscribe da primeira cobrança paga", () => {
  it("cobrança paga em BRL: um Subscribe com o valor gravado, no pixel institucional", async () => {
    const { sub, charge } = await contract();
    await settle(charge.id, {});
    expect(await sendSaasSubscribe(prisma, sub.id, NOW)).toBe("sent");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toContain("/1558366032601563/events");
    expect(url).not.toContain("1484249093573500");
    const event = JSON.parse(String(init.body)).data[0];
    expect(event.event_id).toBe(`subscribe:${charge.id}`);
    expect(event.custom_data).toMatchObject({
      value: charge.amountCents / 100,
      currency: "BRL",
      content_ids: ["erp_juridico:premium:monthly"],
      content_category: "erp_juridico",
    });
    expect((await ledger(sub.id)).map((r) => r.type)).toEqual([
      "meta_attribution",
      "meta_subscribe",
      "meta_subscribe_result",
    ]);
  });

  it("cobrança ainda aberta (pendente ou recusada) não dispara", async () => {
    const { sub } = await contract();
    expect(await sendSaasSubscribe(prisma, sub.id, NOW)).toBe("not_eligible");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("zero real nem chega a existir: o banco recusa (a trava do código está no unitário)", async () => {
    const { charge } = await contract();
    await expect(settle(charge.id, { amountCents: 0 })).rejects.toThrow(
      /SaasCharge_amount_positive/,
    );
  });

  it("primeira cobrança estornada não dispara", async () => {
    const { sub, charge } = await contract();
    await settle(charge.id, { status: "refunded" });
    expect(await sendSaasSubscribe(prisma, sub.id, NOW)).toBe("not_eligible");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("mesma assinatura processada de novo (webhook repetido) não dispara outra vez", async () => {
    const { sub, charge } = await contract();
    await settle(charge.id, {});
    expect(await sendSaasSubscribe(prisma, sub.id, NOW)).toBe("sent");
    expect(await sendSaasSubscribe(prisma, sub.id, NOW)).toBe("already_sent");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("webhook e conciliação ao mesmo tempo: um envio só", async () => {
    const { sub, charge } = await contract();
    await settle(charge.id, {});
    const outcomes = await Promise.all([
      sendSaasSubscribe(prisma, sub.id, NOW),
      sendSaasSubscribe(prisma, sub.id, NOW),
    ]);
    expect(outcomes.filter((o) => o === "sent")).toHaveLength(1);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("renovação paga não dispara Subscribe", async () => {
    const { sub, charge } = await contract();
    // Primeira cobrança paga há 30 dias; a renovação é paga agora.
    await settle(charge.id, { paidAt: new Date(NOW.getTime() - 30 * DAY) });
    const first = await prisma.saasCharge.findUniqueOrThrow({
      where: { id: charge.id },
    });
    const renewal = await raw((tx) =>
      tx.saasCharge.create({
        data: {
          subscriptionId: first.subscriptionId,
          offerVersionId: first.offerVersionId,
          organizationId: first.organizationId,
          packageCode: first.packageCode,
          billingCycle: first.billingCycle,
          periodStart: first.periodEnd,
          periodEnd: new Date(first.periodEnd.getTime() + 30 * DAY),
          dueAt: first.periodEnd,
          amountCents: first.amountCents,
          currency: "BRL",
          lines: first.lines as Prisma.InputJsonValue,
          status: "paid",
          paidAt: new Date(NOW.getTime() - HOUR),
        },
      }),
    );
    expect(renewal.status).toBe("paid");
    expect(await sendSaasSubscribe(prisma, sub.id, NOW)).toBe("not_eligible");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("sem aceite de marketing na contratação: nada é gravado nem enviado", async () => {
    const { sub, charge } = await contract({ consent: false });
    await settle(charge.id, {});
    expect(await sendSaasSubscribe(prisma, sub.id, NOW)).toBe("no_consent");
    expect(fetchMock).not.toHaveBeenCalled();
    expect(await ledger(sub.id)).toEqual([]);
  });

  it("sem token: pula sem reservar; com o token configurado depois, envia", async () => {
    vi.stubEnv("META_CAPI_ACCESS_TOKEN", "");
    const { sub, charge } = await contract();
    await settle(charge.id, {});
    expect(await sendSaasSubscribe(prisma, sub.id, NOW)).toBe("skipped");
    expect(fetchMock).not.toHaveBeenCalled();
    expect((await ledger(sub.id)).map((r) => r.type)).toEqual([
      "meta_attribution",
    ]);
    vi.stubEnv("META_CAPI_ACCESS_TOKEN", "token-de-teste");
    expect(await sendSaasSubscribe(prisma, sub.id, NOW)).toBe("sent");
  });

  it("contratação repetida não duplica a linha de atribuição", async () => {
    const { sub } = await contract();
    await rememberSubscribeAttribution(prisma, {
      subscriptionId: sub.id,
      marketingConsent: true,
      fbp: FBP,
      fbc: null,
      userAgent: "Outro/2.0",
    });
    const rows = await ledger(sub.id);
    expect(rows).toHaveLength(1);
    expect(rows[0].safeFields).toMatchObject({ userAgent: "Navegador/1.0" });
  });
});
