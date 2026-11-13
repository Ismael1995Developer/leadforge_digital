/**
 * Pedidos de serviço de cobrança única (Feature-029.4) em Postgres descartável.
 *
 * Rode com o banco `_test`/`_ci` já exportado, serial:
 *   node scripts/run-with-test-env.mjs npx vitest run Back_end/src/lib/saas-billing/service-orders.integration.test.ts --maxWorkers=1
 *
 * Sem rede nem Mercado Pago: o pagamento aprovado é uma linha `Payment` montada
 * aqui, como o webhook a deixaria. Apaga tudo o que cria.
 */

import { afterAll, beforeAll, describe, expect, it } from "vitest";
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
import { AuthorizedOrganizationScope } from "../saas-catalog/scope";
import type { CatalogModule } from "../saas-catalog/types";
import {
  provisionIdempotencyKey,
  SIGNUP_PRODUCT_KEY,
} from "../saas-signup/key";
import {
  buildServiceReference,
  checkSaasServiceCheckoutGate,
  createServiceOrder,
  getServiceCheckoutView,
  listServiceOrders,
  settleSaasServiceOrderFromApprovedPayment,
  unsettledServicePaymentIds,
} from "./service-orders";
import { enableLedgerCleanup } from "./ledger-test-support";

const KEY = "erp_juridico" as const;
const RUN = `f15-svc-${Date.now()}`;
const DAY = 24 * 60 * 60 * 1000;
const NOW0 = new Date("2032-01-10T15:00:00.000Z");
const ctx = { now: NOW0 };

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
  promotion: {
    durationDays: 90,
    modules: [mod("erp.processos", { openCases: 500 })],
  },
  pricing: {
    stage: "internal_test",
    currency: "BRL",
    packages: {
      plus: { monthlyCents: 1000 },
      premium: { monthlyCents: 3000 },
    },
    services: {
      implantacao: {
        label: "Implantação assistida",
        amountCents: 14900,
        packages: ["free", "plus", "premium"],
      },
      treinamento: {
        label: "Treinamento individual (1 h)",
        amountCents: 19000,
        packages: ["premium"],
      },
    },
  },
};

let productId = "";
let versionId = "";
const organizationIds: string[] = [];
const userIds: string[] = [];
const paymentIds: string[] = [];
let seq = 0;
const nextKey = (label: string) =>
  `${RUN}-${label}-${(seq += 1)}`.padEnd(20, "x");

async function purge(id: string) {
  // Trilha e provisão são imutáveis no banco; o teste libera só a própria limpeza.
  await prisma.$transaction(async (tx) => {
    await enableLedgerCleanup(tx);
    const orders = await tx.saasServiceOrder.findMany({
      where: { productId: id },
      select: { id: true },
    });
    await tx.saasBillingEvent.deleteMany({
      where: {
        dedupKey: {
          in: orders.flatMap((o) => [
            `service-order:${o.id}:created`,
            `service-order:${o.id}:paid`,
          ]),
        },
      },
    });
    await tx.saasServiceOrder.deleteMany({ where: { productId: id } });
    await tx.saasProvision.deleteMany({ where: { productId: id } });
    await tx.saasGrantEvent.deleteMany({ where: { productId: id } });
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
  await prisma.payment.deleteMany({ where: { id: { in: paymentIds } } });
  if (productId) await purge(productId);
  await prisma.user.deleteMany({ where: { id: { in: userIds } } });
  await prisma.$disconnect();
});

async function holder(suffix: string, options: { master?: boolean } = {}) {
  const user = await prisma.user.create({
    data: {
      email: `${RUN}-${suffix}@example.test`,
      password: "!sem-login",
      name: "Titular",
      emailVerifiedAt: NOW0,
      twoFactorEnabled: true,
      isMasterAdmin: options.master ?? false,
      kind: "HUMAN",
      active: true,
    },
  });
  userIds.push(user.id);
  const org = await prisma.$transaction((tx) =>
    insertOrganization(tx, `${RUN}-${suffix}`),
  );
  organizationIds.push(org.id);
  const scope = AuthorizedOrganizationScope.fromLoadedRow(org);
  await prisma.$transaction(async (tx) => {
    await bindOrganizationProduct(tx, {
      scope,
      productKey: KEY,
      offerVersionId: versionId,
    });
    await grantInitialPromotion(tx, {
      scope,
      productKey: KEY,
      startsAt: NOW0,
      endsAt: new Date(NOW0.getTime() + 90 * DAY),
    });
    await tx.saasProvision.create({
      data: {
        idempotencyKey: provisionIdempotencyKey(user.id, SIGNUP_PRODUCT_KEY),
        organizationId: org.id,
        productId,
        offerVersionId: versionId,
      },
    });
  });
  return { userId: user.id, organizationId: org.id };
}

const order = (userId: string, serviceKey: string, key = nextKey("req")) =>
  createServiceOrder(
    userId,
    { body: { productKey: KEY, serviceKey }, idempotencyKey: key },
    ctx,
  );

async function approvedPayment(orderId: string, amount: string) {
  const row = await prisma.payment.create({
    data: {
      tenantId: "leadforge",
      space: "marketing",
      status: "approved",
      amount,
      reference: buildServiceReference(orderId),
      externalId: `${RUN}-pay-${(seq += 1)}`,
    },
  });
  paymentIds.push(row.id);
  return row.id;
}

describe("pedido de serviço: valor do snapshot e idempotência", () => {
  it("cria com nome e valor congelados; a mesma chave e outra chave devolvem o mesmo pedido aberto", async () => {
    const h = await holder("idem");
    const key = nextKey("same");
    const first = await order(h.userId, "implantacao", key);
    expect(first.created).toBe(true);
    expect(first.order).toMatchObject({
      label: "Implantação assistida",
      amountCents: 14900,
      status: "open",
    });
    const replay = await order(h.userId, "implantacao", key);
    expect(replay).toEqual({ created: false, order: first.order });
    const otherKey = await order(h.userId, "implantacao");
    expect(otherKey.created).toBe(false);
    expect(otherKey.order.id).toBe(first.order.id);
    await expect(order(h.userId, "treinamento", key)).rejects.toMatchObject({
      code: "IDEMPOTENCY_CONFLICT",
    });
    expect(
      await prisma.saasServiceOrder.count({
        where: { organizationId: h.organizationId },
      }),
    ).toBe(1);
  });

  it("pedidos simultâneos com chaves diferentes geram um único pedido", async () => {
    const h = await holder("corrida");
    const results = await Promise.allSettled([
      // Duas, não três: o CI usa pool de 3 conexões.
      order(h.userId, "implantacao"),
      order(h.userId, "implantacao"),
    ]);
    expect(results.every((r) => r.status === "fulfilled")).toBe(true);
    expect(
      await prisma.saasServiceOrder.count({
        where: { organizationId: h.organizationId },
      }),
    ).toBe(1);
  });

  it("recusa serviço fora do plano, serviço inexistente e o Master", async () => {
    const h = await holder("plano");
    await expect(order(h.userId, "treinamento")).rejects.toMatchObject({
      code: "SERVICE_NOT_AVAILABLE",
    });
    await expect(order(h.userId, "nao_existe")).rejects.toMatchObject({
      code: "SERVICE_UNKNOWN",
    });
    const master = await holder("master", { master: true });
    await expect(order(master.userId, "implantacao")).rejects.toMatchObject({
      code: "ACCOUNT_BLOCKED",
    });
  });

  it("a página de pagamento só abre pedido aberto da própria organização", async () => {
    const h = await holder("view");
    const other = await holder("view-outra");
    const { order: o } = await order(h.userId, "implantacao");
    const view = await getServiceCheckoutView(h.userId, o.id);
    expect(view).toMatchObject({
      orderId: o.id,
      reference: `saassvc:${o.id}`,
      amount: 149,
    });
    expect(await getServiceCheckoutView(other.userId, o.id)).toBeNull();
    expect((await listServiceOrders(h.userId)).orders).toHaveLength(1);
  });
});

describe("portão do checkout e baixa (dinheiro)", () => {
  it("o portão devolve o valor do pedido e ignora referência de outro domínio", async () => {
    const h = await holder("gate");
    const { order: o } = await order(h.userId, "implantacao");
    expect(await checkSaasServiceCheckoutGate(`saassvc:${o.id}`)).toEqual({
      recognized: true,
      allowed: true,
      reason: null,
      amount: 149,
      description: "Implantação assistida",
      orderId: o.id,
    });
    expect(await checkSaasServiceCheckoutGate("invoice:abc")).toMatchObject({
      recognized: false,
      allowed: true,
    });
    expect(await checkSaasServiceCheckoutGate("saassvc:!!")).toMatchObject({
      recognized: true,
      allowed: false,
    });
  });

  it("pagamento aprovado dá baixa uma única vez e fecha o portão", async () => {
    const h = await holder("baixa");
    const { order: o } = await order(h.userId, "implantacao");
    const paymentId = await approvedPayment(o.id, "149.00");
    expect(
      await unsettledServicePaymentIds([
        { id: paymentId, reference: `saassvc:${o.id}` },
      ]),
    ).toEqual(new Set([paymentId]));

    const runs = await Promise.all([
      settleSaasServiceOrderFromApprovedPayment(`saassvc:${o.id}`, paymentId),
      settleSaasServiceOrderFromApprovedPayment(`saassvc:${o.id}`, paymentId),
    ]);
    expect(runs).toContain(true);
    expect(
      await settleSaasServiceOrderFromApprovedPayment(
        `saassvc:${o.id}`,
        paymentId,
      ),
    ).toBe(true);
    const row = await prisma.saasServiceOrder.findUniqueOrThrow({
      where: { id: o.id },
    });
    expect(row).toMatchObject({ status: "paid", paymentId });
    expect(
      await prisma.saasBillingEvent.count({
        where: { dedupKey: `service-order:${o.id}:paid` },
      }),
    ).toBe(1);
    expect(
      await unsettledServicePaymentIds([
        { id: paymentId, reference: `saassvc:${o.id}` },
      ]),
    ).toEqual(new Set());
    expect(
      (await checkSaasServiceCheckoutGate(`saassvc:${o.id}`)).allowed,
    ).toBe(false);
    // Depois de pago, um novo pedido do mesmo serviço pode ser aberto.
    expect((await order(h.userId, "implantacao")).created).toBe(true);
  });

  it("valor divergente não dá baixa", async () => {
    const h = await holder("divergente");
    const { order: o } = await order(h.userId, "implantacao");
    const paymentId = await approvedPayment(o.id, "1.00");
    expect(
      await settleSaasServiceOrderFromApprovedPayment(
        `saassvc:${o.id}`,
        paymentId,
      ),
    ).toBe(false);
    expect(
      (await prisma.saasServiceOrder.findUniqueOrThrow({ where: { id: o.id } }))
        .status,
    ).toBe("open");
  });

  it("pagamento de outro pedido não paga este", async () => {
    const h = await holder("cruzado");
    const a = (await order(h.userId, "implantacao")).order;
    const other = await holder("cruzado-b");
    const b = (await order(other.userId, "implantacao")).order;
    const paymentOfB = await approvedPayment(b.id, "149.00");
    expect(
      await settleSaasServiceOrderFromApprovedPayment(
        `saassvc:${a.id}`,
        paymentOfB,
      ),
    ).toBe(false);
    expect(
      (await prisma.saasServiceOrder.findUniqueOrThrow({ where: { id: a.id } }))
        .status,
    ).toBe("open");
  });
});
