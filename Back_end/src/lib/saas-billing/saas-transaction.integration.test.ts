/**
 * B1 — falso sucesso no COMMIT (Feature-015).
 *
 * Num `prisma.$transaction(async tx => …)` do Prisma 5.22 uma violação de
 * gatilho DEFERIDO só aparece no COMMIT e o cliente devolve o resultado do
 * callback como se tivesse dado certo (a transação é desfeita, sem erro). Aqui
 * a violação é forçada por um gatilho REAL do Postgres (ver
 * `force-violation-support.ts`) em cada caminho financeiro que usa transação
 * interativa. Esperado em todos: rejeita com o erro da violação, nada parcial
 * persiste, nenhum "sucesso" é devolvido, e o caminho válido continua valendo.
 *
 * Rode com o banco `_test` exportado, serial:
 *   node scripts/run-with-test-env.mjs npx vitest run Back_end/src/lib/saas-billing/saas-transaction.integration.test.ts --maxWorkers=1
 */

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@backend/lib/prisma";
import { requireTestDatabaseUrl } from "../../../../test/guard-database";
import {
  bindOrganizationProduct,
  insertModule,
  insertOrganization,
  insertProduct,
  publishOfferVersion,
} from "../saas-catalog/repository";
import { AuthorizedOrganizationScope } from "../saas-catalog/scope";
import {
  provisionIdempotencyKey,
  SIGNUP_PRODUCT_KEY,
} from "../saas-signup/key";
import { getChangeQuote, requestChange } from "./change-service";
import {
  forceViolation,
  installForceViolation,
  releaseViolation,
  uninstallForceViolation,
} from "./force-violation-support";
import { enableLedgerCleanup } from "./ledger-test-support";
import { reconcileAttempts, startPayment } from "./payments";
import {
  FAKE_SIGNATURE_HEADER,
  FakeSaasBillingProvider,
  signFakeWebhook,
} from "./provider/fake";
import { resetSaasBillingProviderForTests } from "./provider/registry";
import { SUBSCRIPTION_TERMS_VERSION } from "./quote";
import { saasTransaction } from "./transaction";
import { Prisma } from "@prisma/client";
import { getQuote, simulatePayment, subscribe } from "./self-service";
import { processReceivedEvents, receiveWebhook } from "./webhook";

const KEY = "erp_juridico" as const;
const RUN = `f15b1${Date.now()}`;
const SECRET = "segredo-de-teste-local-b1";
const NOW0 = new Date("2032-01-10T15:00:00.000Z");
const ctx = { now: NOW0, mode: "simulated" as const };
const PROBE = /saas_forced_violation_probe/;

const mod = (key: string, limits: Record<string, number>) => ({
  key,
  features: ["f"],
  write: true,
  limits,
});
const snapshot = {
  packages: {
    free: [mod("erp.processos", { openCases: 10 })],
    plus: [mod("erp.processos", { openCases: 100 })],
    premium: [mod("erp.processos", { openCases: 100 })],
  },
  promotion: { durationDays: 90, modules: [] },
  pricing: {
    stage: "internal_test",
    currency: "BRL",
    packages: { plus: { monthlyCents: 1000 }, premium: { monthlyCents: 3000 } },
    addons: {
      extra_cases: {
        stack: "add",
        moduleKey: "erp.processos",
        metric: "openCases",
        amount: 50,
        monthlyCents: 500,
        packages: ["plus", "premium"],
      },
    },
  },
};

const provider = new FakeSaasBillingProvider({ webhookSecret: SECRET });
let productId = "";
let versionId = "";
let seq = 0;
const nextKey = (label: string) =>
  `${RUN}-${label}-${(seq += 1)}`.padEnd(20, "x");
const userIds: string[] = [];
const organizationIds: string[] = [];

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
    await tx.saasWebhookEvent.deleteMany({});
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
    await tx.saasProvision.deleteMany({ where: { productId: id } });
    await tx.saasPromotionGrant.deleteMany({ where: { productId: id } });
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
      name: "p",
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
  await installForceViolation(prisma);
});

afterAll(async () => {
  await uninstallForceViolation(prisma);
  if (productId) await purge(productId);
  await prisma.user.deleteMany({ where: { id: { in: userIds } } });
  resetSaasBillingProviderForTests();
  await prisma.$disconnect();
});

async function holder(label: string) {
  const user = await prisma.user.create({
    data: {
      email: `${RUN}-${label}-${seq}@example.test`,
      password: "!sem-login",
      name: "Titular",
      emailVerifiedAt: NOW0,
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
      offerVersionId: versionId,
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

async function subscribeAs(
  h: { userId: string },
  packageCode: "plus" | "premium" = "plus",
) {
  const quoted = await getQuote(
    h.userId,
    { productKey: KEY, packageCode, billingCycle: "monthly" },
    ctx,
  );
  return subscribe(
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
}

const pay = (h: { userId: string }, subscriptionId: string) =>
  simulatePayment(h.userId, { subscriptionId, result: "approved" }, ctx);

async function activeHolder(label: string) {
  const h = await holder(label);
  const created = await subscribeAs(h);
  await pay(h, created.subscription.id);
  return { ...h, subscriptionId: created.subscription.id };
}

const subOf = (id: string) =>
  prisma.saasSubscription.findUniqueOrThrow({ where: { id } });

describe("B1: violação deferida no COMMIT nunca vira sucesso", () => {
  it("criação de assinatura", async () => {
    const h = await holder("criacao");
    await forceViolation(prisma, h.organizationId, "deferred");
    await expect(subscribeAs(h)).rejects.toThrow(PROBE);
    expect(
      await prisma.saasSubscription.count({
        where: { organizationId: h.organizationId },
      }),
    ).toBe(0);
    expect(
      await prisma.saasCharge.count({
        where: { organizationId: h.organizationId },
      }),
    ).toBe(0);
    await releaseViolation(prisma, h.organizationId, "deferred");
    const ok = await subscribeAs(h);
    expect(ok.created).toBe(true);
  });

  it("pagamento confirmado", async () => {
    const h = await holder("pagamento");
    const created = await subscribeAs(h);
    await forceViolation(prisma, h.organizationId, "deferred");
    await expect(pay(h, created.subscription.id)).rejects.toMatchObject({
      code: "PAYMENT_NOT_APPLIED",
    });
    // nada parcial: a assinatura segue pendente e a cobrança aberta
    expect((await subOf(created.subscription.id)).status).toBe(
      "pending_payment",
    );
    expect(
      await prisma.saasCharge.count({
        where: { subscriptionId: created.subscription.id, status: "paid" },
      }),
    ).toBe(0);
    await releaseViolation(prisma, h.organizationId, "deferred");
    await pay(h, created.subscription.id);
    expect((await subOf(created.subscription.id)).status).toBe("active");
  });

  it("mudança de plano", async () => {
    const h = await activeHolder("plano");
    const quote = await getChangeQuote(
      h.userId,
      {
        subscriptionId: h.subscriptionId,
        action: "plan_change",
        target: "premium",
      },
      ctx,
    );
    const body = {
      action: "plan_change",
      subscriptionId: h.subscriptionId,
      toPackage: "premium",
      quote: { hash: quote.quoteHash, issuedAt: quote.quote.issuedAt },
      consent: { accepted: true, termsVersion: SUBSCRIPTION_TERMS_VERSION },
    };
    const key = nextKey("chg");
    await forceViolation(prisma, h.organizationId, "deferred");
    await expect(
      requestChange(h.userId, { body, idempotencyKey: key }, ctx),
    ).rejects.toThrow(PROBE);
    expect((await subOf(h.subscriptionId)).pendingPackageCode).toBeNull();
    expect(
      await prisma.saasSubscriptionChange.count({
        where: { subscriptionId: h.subscriptionId, kind: "plan_change" },
      }),
    ).toBe(0);
    await releaseViolation(prisma, h.organizationId, "deferred");
    await requestChange(h.userId, { body, idempotencyKey: key }, ctx);
    expect((await subOf(h.subscriptionId)).pendingPackageCode).toBe("premium");
  });

  /** Assinatura pendente com tentativa aprovada no provedor, ainda sem aplicar. */
  async function pendingWithApprovedAttempt(label: string) {
    const h = await holder(label);
    const created = await subscribeAs(h);
    const charge = await prisma.saasCharge.findFirstOrThrow({
      where: { subscriptionId: created.subscription.id, status: "open" },
    });
    const started = await startPayment(prisma, {
      subscriptionId: created.subscription.id,
      chargeId: charge.id,
      provider,
      now: NOW0,
      mode: "simulated",
    });
    if (started.outcome !== "started") throw new Error("pagamento não iniciou");
    const attempt = await prisma.saasPaymentAttempt.findUniqueOrThrow({
      where: { id: started.attemptId },
    });
    provider.setStatus(attempt.externalId!, "approved");
    return { ...h, subscriptionId: created.subscription.id, attempt };
  }

  function signedEvent(externalId: string) {
    const rawBody = JSON.stringify({
      eventId: nextKey("evt"),
      externalId,
      type: "payment.updated",
    });
    const seconds = Math.floor(NOW0.getTime() / 1000);
    return {
      rawBody,
      headers: {
        [FAKE_SIGNATURE_HEADER]: signFakeWebhook(SECRET, rawBody, seconds),
      },
    };
  }

  it("webhook: não é marcado como processado, a falha é rastreável e reprocessa", async () => {
    const h = await pendingWithApprovedAttempt("webhook");
    const received = await receiveWebhook(prisma, {
      provider,
      ...signedEvent(h.attempt.externalId!),
      now: NOW0,
      mode: "simulated",
    });
    if (!received.accepted || received.duplicate)
      throw new Error("evento recusado");
    const eventId = received.eventRowId!;

    await forceViolation(prisma, h.organizationId, "deferred");
    const first = await processReceivedEvents(prisma, {
      provider,
      now: NOW0,
      mode: "simulated",
      onlyEventIds: [eventId],
    });
    expect(first).toMatchObject({ processed: 0, failed: 1 });
    const failed = await prisma.saasWebhookEvent.findUniqueOrThrow({
      where: { id: eventId },
    });
    expect(failed).toMatchObject({ status: "failed", processingAttempts: 1 });
    expect(failed.failureCode).toMatch(/^processing_error:/);
    expect(failed.processedAt).toBeNull();
    expect((await subOf(h.subscriptionId)).status).toBe("pending_payment");

    // sem a violação, o MESMO evento é reprocessado e aplica uma vez só
    await releaseViolation(prisma, h.organizationId, "deferred");
    const second = await processReceivedEvents(prisma, {
      provider,
      now: NOW0,
      mode: "simulated",
      onlyEventIds: [eventId],
    });
    expect(second).toMatchObject({ processed: 1, failed: 0 });
    expect(
      (
        await prisma.saasWebhookEvent.findUniqueOrThrow({
          where: { id: eventId },
        })
      ).status,
    ).toBe("processed");
    expect((await subOf(h.subscriptionId)).status).toBe("active");
  });

  it("conciliação: a falha entra no resumo, nada parcial persiste e a repetição aplica", async () => {
    const h = await pendingWithApprovedAttempt("concilia");
    await forceViolation(prisma, h.organizationId, "deferred");
    const first = await reconcileAttempts(prisma, {
      provider,
      now: NOW0,
      mode: "simulated",
      onlyAttemptIds: [h.attempt.id],
    });
    expect(first.checked).toBe(0);
    expect(first.failures).toHaveLength(1);
    expect((await subOf(h.subscriptionId)).status).toBe("pending_payment");
    await releaseViolation(prisma, h.organizationId, "deferred");
    const second = await reconcileAttempts(prisma, {
      provider,
      now: NOW0,
      mode: "simulated",
      onlyAttemptIds: [h.attempt.id],
    });
    expect(second.failures).toEqual([]);
    expect(second.checked).toBe(1);
    expect((await subOf(h.subscriptionId)).status).toBe("active");
  });
});

describe("helper e gatilhos deferidos REAIS (A6 da 015.5)", () => {
  it("pacote agendado sem registro: rejeita por dentro do helper e nada persiste", async () => {
    const h = await activeHolder("a6-real");
    const run = () =>
      saasTransaction(prisma, async (tx) => {
        await tx.saasSubscription.update({
          where: { id: h.subscriptionId },
          data: { pendingPackageCode: "premium" },
        });
        return "sucesso";
      });
    await expect(run()).rejects.toThrow(/saas_pending_without_change/);
    expect((await subOf(h.subscriptionId)).pendingPackageCode).toBeNull();
    // o mesmo código, por $transaction direto, é o falso sucesso (documenta o problema)
    const direct = await prisma.$transaction(async (tx) => {
      await tx.saasSubscription.update({
        where: { id: h.subscriptionId },
        data: { pendingPackageCode: "premium" },
      });
      return "sucesso";
    });
    expect(direct).toBe("sucesso");
    expect((await subOf(h.subscriptionId)).pendingPackageCode).toBeNull();
  });

  it("duas escritas, uma violação deferida: nenhuma das duas persiste", async () => {
    const h = await activeHolder("a6-duas");
    await expect(
      saasTransaction(prisma, async (tx) => {
        await tx.saasBillingEvent.create({
          data: {
            subscriptionId: h.subscriptionId,
            source: "admin",
            dedupKey: nextKey("parcial"),
            type: "teste_parcial",
          },
        });
        await tx.saasSubscription.update({
          where: { id: h.subscriptionId },
          data: { pendingPackageCode: "premium" },
        });
      }),
    ).rejects.toThrow(/saas_pending_without_change/);
    expect(
      await prisma.saasBillingEvent.count({
        where: { subscriptionId: h.subscriptionId, type: "teste_parcial" },
      }),
    ).toBe(0);
  });

  it("caminho válido, isolamento e timeout passam adiante; erro do callback propaga", async () => {
    const h = await activeHolder("valido");
    const value = await saasTransaction(
      prisma,
      async (tx) => {
        const row = await tx.saasSubscription.findUniqueOrThrow({
          where: { id: h.subscriptionId },
        });
        return row.status;
      },
      {
        isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead,
        timeout: 10_000,
        maxWait: 5_000,
      },
    );
    expect(value).toBe("active");
    await expect(
      saasTransaction(prisma, async () => {
        throw new Error("falha do callback");
      }),
    ).rejects.toThrow("falha do callback");
  });
});
