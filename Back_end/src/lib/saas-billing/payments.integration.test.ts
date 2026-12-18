/**
 * Simulação financeira segura (Feature-015.3) em Postgres descartável.
 *
 * Rode com o banco `_test`/`_ci` já exportado, serial:
 *   node scripts/run-with-test-env.mjs npx vitest run Back_end/src/lib/saas-billing/payments.integration.test.ts --maxWorkers=1
 *
 * Só provedor falso, em memória: nenhuma rede, credencial ou débito. O tempo é
 * sempre injetado. Não toca Invoice/Payment/Tenant nem o banco de desenvolvimento.
 */

import { createHash } from "node:crypto";
import type { PrismaClient } from "@prisma/client";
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
import {
  approvePayment,
  createTestMasterAdmin,
  enableLedgerCleanup,
} from "./ledger-test-support";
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
import { reconcileAttempts, startPayment } from "./payments";
import { getSaasBillingProvider } from "./provider/registry";
import {
  FAKE_SIGNATURE_HEADER,
  FakeSaasBillingProvider,
  signFakeWebhook,
} from "./provider/fake";
import {
  applySubscriptionEvent,
  createSubscriptionIntent,
  runSubscriptionJob,
  type EventRequest,
} from "./repository";
import { processReceivedEvents, receiveWebhook } from "./webhook";
import { TRIAL_CLAIMS_UNTRACKED_FOR_TESTS } from "@backend/lib/saas-signup/trial-claim-store";

const KEY = "erp_juridico" as const;
const RUN = `f153-${Date.now()}`;
const SECRET = "segredo-de-teste-local-015-3";
const DAY = 24 * 60 * 60 * 1000;
const NOW0 = new Date("2032-01-10T15:00:00.000Z");
const P0 = new Date("2032-01-10T03:00:00.000Z");
const P1 = new Date("2032-02-10T03:00:00.000Z");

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

const provider = new FakeSaasBillingProvider({ webhookSecret: SECRET });
let productId = "";
let versionId = "";
let tenantsBefore = 0;
let invoicesBefore = 0;
let paymentsBefore = 0;
const organizationIds: string[] = [];
const adminIds: string[] = [];

async function masterAdmin(suffix: string) {
  const id = await createTestMasterAdmin(prisma, suffix);
  adminIds.push(id);
  return id;
}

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
    await tx.saasReconciliationItem.deleteMany({
      where: { webhookEvent: { eventId: { startsWith: "f15" } } },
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
  await prisma.user.deleteMany({ where: { id: { in: adminIds } } });
  expect(await prisma.tenant.count()).toBe(tenantsBefore);
  expect(await prisma.invoice.count()).toBe(invoicesBefore);
  expect(await prisma.payment.count()).toBe(paymentsBefore);
  await prisma.$disconnect();
});

afterEach(() => vi.restoreAllMocks());

async function organization(suffix: string) {
  const row = await prisma.$transaction((tx) =>
    insertOrganization(tx, `${RUN}-${suffix}`),
  );
  organizationIds.push(row.id);
  const scope = AuthorizedOrganizationScope.fromLoadedRow(row);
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
  return { id: row.id, scope };
}

let seq = 0;
const nextKey = (label: string) => `${RUN}-${label}-${(seq += 1)}`;

async function subscribe(
  org: Awaited<ReturnType<typeof organization>>,
  now = NOW0,
) {
  const result = await prisma.$transaction((tx) =>
    createSubscriptionIntent(tx, {
      scope: org.scope,
      holderUserId: "user-titular-1",
      request: {
        productKey: KEY,
        packageCode: "premium",
        billingCycle: "monthly",
      },
      requestKey: nextKey("req"),
      now,
    }),
  );
  return { sub: result.subscription, charge: result.charge! };
}

const pay = (subscriptionId: string, chargeId: string, now = NOW0) =>
  startPayment(prisma, {
    subscriptionId,
    chargeId,
    provider,
    now,
    mode: "simulated",
  });

async function externalIdOf(attemptId: string) {
  const row = await prisma.saasPaymentAttempt.findUniqueOrThrow({
    where: { id: attemptId },
  });
  return row.externalId!;
}

function signedEvent(
  externalId: string,
  options: { eventId?: string; at?: Date; type?: string } = {},
) {
  const rawBody = JSON.stringify({
    eventId: options.eventId ?? nextKey("evt"),
    externalId,
    type: options.type ?? "payment.updated",
  });
  const seconds = Math.floor((options.at ?? NOW0).getTime() / 1000);
  return {
    rawBody,
    headers: {
      [FAKE_SIGNATURE_HEADER]: signFakeWebhook(SECRET, rawBody, seconds),
    },
  };
}

const receive = (
  event: { rawBody: string; headers: Record<string, string> },
  now = NOW0,
) => receiveWebhook(prisma, { provider, ...event, now, mode: "simulated" });

const process_ = (ids?: string[], now = NOW0) =>
  processReceivedEvents(prisma, {
    provider,
    now,
    mode: "simulated",
    onlyEventIds: ids,
  });

const rights = (org: { scope: AuthorizedOrganizationScope }, now: Date) =>
  loadEffectiveRights(prisma, org.scope, KEY, { now });

const apply = async (
  subscriptionId: string,
  event: EventRequest,
  now = NOW0,
  extra: { actorUserId?: string; reason?: string } = {},
) => {
  // Evidência de pagamento exigida pelo banco: estes testes confirmam sem
  // passar pelo provedor falso.
  if (event.type === "PAYMENT_CONFIRMED") {
    await approvePayment(prisma, event.chargeId);
  }
  return prisma.$transaction((tx) =>
    applySubscriptionEvent(tx, {
      subscriptionId,
      event,
      now,
      source: "admin",
      dedupKey: nextKey("adm"),
      ...extra,
    }),
  );
};

const subStatus = async (id: string) =>
  (await prisma.saasSubscription.findUniqueOrThrow({ where: { id } })).status;

/** Assinatura ativada pelo caminho completo: tentativa, aprovação, webhook. */
async function activate(suffix: string) {
  const org = await organization(suffix);
  const { sub, charge } = await subscribe(org);
  const started = await pay(sub.id, charge.id);
  if (started.outcome !== "started") throw new Error("pagamento não iniciou");
  const externalId = await externalIdOf(started.attemptId);
  provider.setStatus(externalId, "approved");
  const received = await receive(signedEvent(externalId));
  if (!received.accepted || received.duplicate)
    throw new Error("evento recusado");
  await process_([received.eventRowId!]);
  return { org, sub, charge, attemptId: started.attemptId, externalId };
}

describe("tentativa de pagamento no provedor simulado", () => {
  it("grava a tentativa antes da chamada externa e o valor é o da cobrança congelada", async () => {
    const org = await organization("start");
    const { sub, charge } = await subscribe(org);
    const before = provider.calls.create;
    const started = await pay(sub.id, charge.id);
    expect(started).toMatchObject({ outcome: "started", status: "pending" });
    expect(provider.calls.create).toBe(before + 1);
    const attempt = await prisma.saasPaymentAttempt.findUniqueOrThrow({
      where: { id: started.attemptId },
    });
    expect(attempt).toMatchObject({
      provider: "fake",
      amountCents: 3000,
      currency: "BRL",
      status: "pending",
      organizationId: org.id,
    });
    expect(attempt.externalId).toBe(
      provider.externalIdFor(attempt.idempotencyKey),
    );
    // a assinatura continua pendente: iniciar pagamento não concede nada
    expect(await subStatus(sub.id)).toBe("pending_payment");
    expect((await rights(org, NOW0)).paidPackageApplies).toBe(false);
  });

  it("repetir não cria outra tentativa nem outra chamada; o banco só permite uma em andamento", async () => {
    const org = await organization("repete");
    const { sub, charge } = await subscribe(org);
    const first = await pay(sub.id, charge.id);
    const calls = provider.calls.create;
    const again = await pay(sub.id, charge.id);
    expect(again).toMatchObject({ outcome: "started" });
    expect(again.attemptId).toBe(first.attemptId);
    expect(provider.calls.create).toBe(calls);
    await expect(
      prisma.saasPaymentAttempt.create({
        data: {
          chargeId: charge.id,
          subscriptionId: sub.id,
          organizationId: org.id,
          provider: "fake",
          idempotencyKey: nextKey("dup"),
          amountCents: 3000,
        },
      }),
    ).rejects.toMatchObject({ code: "P2002" });
  });

  it("cliques simultâneos geram uma única tentativa", async () => {
    const org = await organization("corrida-start");
    const { sub, charge } = await subscribe(org);
    const results = await Promise.all([
      pay(sub.id, charge.id),
      pay(sub.id, charge.id),
      pay(sub.id, charge.id),
    ]);
    expect(new Set(results.map((r) => r.attemptId)).size).toBe(1);
    expect(
      await prisma.saasPaymentAttempt.count({ where: { chargeId: charge.id } }),
    ).toBe(1);
  });

  it("modo desligado recusa antes de qualquer efeito", async () => {
    const org = await organization("desligado");
    const { sub, charge } = await subscribe(org);
    await expect(
      startPayment(prisma, {
        subscriptionId: sub.id,
        chargeId: charge.id,
        provider,
        now: NOW0,
        mode: "off",
      }),
    ).rejects.toMatchObject({ code: "BILLING_DISABLED" });
    expect(
      await prisma.saasPaymentAttempt.count({ where: { chargeId: charge.id } }),
    ).toBe(0);
  });

  it("indisponibilidade do provedor deixa a tentativa pendente de retomada, sem perder nada", async () => {
    const org = await organization("queda");
    const { sub, charge } = await subscribe(org);
    provider.failNext("create");
    const failed = await pay(sub.id, charge.id);
    expect(failed.outcome).toBe("provider_error");
    const row = await prisma.saasPaymentAttempt.findUniqueOrThrow({
      where: { id: failed.attemptId },
    });
    expect(row).toMatchObject({
      status: "initiated",
      externalId: null,
      failureCode: "provider_unavailable",
    });
    // a repetição reaproveita a mesma tentativa e a mesma chave
    const retry = await pay(sub.id, charge.id);
    expect(retry).toMatchObject({
      outcome: "started",
      attemptId: failed.attemptId,
    });
    expect(
      (
        await prisma.saasPaymentAttempt.findUniqueOrThrow({
          where: { id: failed.attemptId },
        })
      ).status,
    ).toBe("pending");
    expect(
      await prisma.saasPaymentAttempt.count({ where: { chargeId: charge.id } }),
    ).toBe(1);
  });

  it("a conciliação retoma sozinha a tentativa que ficou sem identificador", async () => {
    const org = await organization("retoma");
    const { sub, charge } = await subscribe(org);
    provider.failNext("create");
    const failed = await pay(sub.id, charge.id);
    expect(failed.outcome).toBe("provider_error");
    const summary = await reconcileAttempts(prisma, {
      provider,
      now: NOW0,
      mode: "simulated",
      onlyAttemptIds: [failed.attemptId],
    });
    expect(summary).toMatchObject({ checked: 1, changed: 1, failures: [] });
    expect(
      (
        await prisma.saasPaymentAttempt.findUniqueOrThrow({
          where: { id: failed.attemptId },
        })
      ).status,
    ).toBe("pending");
  });
});

describe("receber e processar são passos separados", () => {
  it("receber só guarda; a assinatura só muda ao processar, relendo o provedor", async () => {
    const org = await organization("separa");
    const { sub, charge } = await subscribe(org);
    const started = await pay(sub.id, charge.id);
    const externalId = await externalIdOf(started.attemptId);
    provider.setStatus(externalId, "approved");

    const event = signedEvent(externalId);
    const received = await receive(event);
    expect(received).toMatchObject({ accepted: true, duplicate: false });
    // recebido, mas nada foi aplicado ainda
    expect(await subStatus(sub.id)).toBe("pending_payment");
    const row = await prisma.saasWebhookEvent.findFirstOrThrow({
      where: { eventId: JSON.parse(event.rawBody).eventId },
    });
    expect(row).toMatchObject({ status: "received", processingAttempts: 0 });
    expect(row.payloadDigest).toBe(
      createHash("sha256").update(event.rawBody).digest("hex"),
    );
    // o corpo cru não é guardado em coluna nenhuma
    expect(JSON.stringify(row)).not.toContain(event.rawBody);

    const summary = await process_([row.id]);
    expect(summary).toMatchObject({ processed: 1, failed: 0 });
    expect(await subStatus(sub.id)).toBe("active");
    expect(
      (await prisma.saasCharge.findUniqueOrThrow({ where: { id: charge.id } }))
        .status,
    ).toBe("paid");
    const view = await rights(org, NOW0);
    expect(view.paidPackageApplies).toBe(true);
    expect(view.promotionApplies).toBe(false);
    expect(moduleByKey(view, "erp.processos")?.limits.openCases).toBe(1000);
  });

  it("o estado vem do provedor, não do corpo do evento", async () => {
    const org = await organization("corpo-mente");
    const { sub, charge } = await subscribe(org);
    const started = await pay(sub.id, charge.id);
    const externalId = await externalIdOf(started.attemptId);
    // o evento diz "approved" no tipo, mas o provedor segue pendente
    const received = await receive(
      signedEvent(externalId, { type: "payment.approved" }),
    );
    await process_([received.accepted ? received.eventRowId! : ""]);
    expect(await subStatus(sub.id)).toBe("pending_payment");
  });

  it("evento repetido é aceito uma vez e aplicado uma vez", async () => {
    const org = await organization("duplicado");
    const { sub, charge } = await subscribe(org);
    const started = await pay(sub.id, charge.id);
    const externalId = await externalIdOf(started.attemptId);
    provider.setStatus(externalId, "approved");
    const event = signedEvent(externalId);

    const [a, b, c] = await Promise.all([
      receive(event),
      receive(event),
      receive(event),
    ]);
    expect([a, b, c].filter((r) => r.accepted && !r.duplicate)).toHaveLength(1);
    expect([a, b, c].filter((r) => r.accepted && r.duplicate)).toHaveLength(2);
    expect(
      await prisma.saasWebhookEvent.count({
        where: { eventId: JSON.parse(event.rawBody).eventId },
      }),
    ).toBe(1);

    const first = await process_();
    const second = await process_();
    expect(first.processed).toBeGreaterThanOrEqual(1);
    expect(second.processed).toBe(0);
    expect(
      await prisma.saasBillingEvent.count({
        where: { subscriptionId: sub.id, type: "payment_confirmed" },
      }),
    ).toBe(1);
  });

  it("dois eventos diferentes do mesmo pagamento aplicam uma vez só", async () => {
    const org = await organization("dois-eventos");
    const { sub, charge } = await subscribe(org);
    const started = await pay(sub.id, charge.id);
    const externalId = await externalIdOf(started.attemptId);
    provider.setStatus(externalId, "approved");
    const e1 = await receive(
      signedEvent(externalId, { type: "payment.created" }),
    );
    const e2 = await receive(
      signedEvent(externalId, { type: "payment.updated" }),
    );
    const ids = [e1, e2].map((r) => (r.accepted ? r.eventRowId! : ""));
    await process_(ids);
    expect(await subStatus(sub.id)).toBe("active");
    expect(
      await prisma.saasBillingEvent.count({
        where: { subscriptionId: sub.id, type: "payment_confirmed" },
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

  it("processadores simultâneos e a conciliação em paralelo ativam uma única vez", async () => {
    const org = await organization("paralelo");
    const { sub, charge } = await subscribe(org);
    const started = await pay(sub.id, charge.id);
    const externalId = await externalIdOf(started.attemptId);
    provider.setStatus(externalId, "approved");
    const received = await receive(signedEvent(externalId));
    const id = received.accepted ? received.eventRowId! : "";
    await Promise.all([
      process_([id]),
      process_([id]),
      process_([id]),
      reconcileAttempts(prisma, {
        provider,
        now: NOW0,
        mode: "simulated",
        onlyAttemptIds: [started.attemptId],
      }),
    ]);
    expect(await subStatus(sub.id)).toBe("active");
    expect(
      await prisma.saasCharge.count({
        where: { subscriptionId: sub.id, status: "paid" },
      }),
    ).toBe(1);
    expect(
      await prisma.saasBillingEvent.count({
        where: { subscriptionId: sub.id, type: "payment_confirmed" },
      }),
    ).toBe(1);
  });

  it("desligado não toca o banco nem olha a assinatura", async () => {
    const trap = new Proxy(
      {},
      {
        get() {
          throw new Error("o receptor desligado não pode usar o banco");
        },
      },
    ) as unknown as PrismaClient;
    const event = signedEvent("fake_qualquer");
    await expect(
      receiveWebhook(trap, { provider, ...event, now: NOW0, mode: "off" }),
    ).resolves.toEqual({ accepted: false, reason: "disabled" });
    await expect(
      processReceivedEvents(trap, { provider, now: NOW0, mode: "off" }),
    ).resolves.toEqual({ processed: 0, ignored: 0, failed: 0, skipped: 0 });
  });
});

describe("recusas na porta de entrada", () => {
  it("assinatura inválida, ausente, adulterada ou sem segredo não deixa rastro nem efeito", async () => {
    const org = await organization("recusa");
    const { sub, charge } = await subscribe(org);
    const started = await pay(sub.id, charge.id);
    const externalId = await externalIdOf(started.attemptId);
    provider.setStatus(externalId, "approved");
    const eventId = nextKey("recusado");
    const raw = JSON.stringify({
      eventId,
      externalId,
      type: "payment.updated",
    });
    const seconds = Math.floor(NOW0.getTime() / 1000);

    const cases: Array<[string, Record<string, string>, string]> = [
      ["sem assinatura", {}, "missing_signature"],
      [
        "segredo errado",
        { [FAKE_SIGNATURE_HEADER]: signFakeWebhook("outro", raw, seconds) },
        "invalid_signature",
      ],
      [
        "mal formada",
        { [FAKE_SIGNATURE_HEADER]: "lixo" },
        "malformed_signature",
      ],
    ];
    for (const [, headers, reason] of cases) {
      expect(await receive({ rawBody: raw, headers })).toEqual({
        accepted: false,
        reason,
      });
    }
    // corpo adulterado depois de assinado
    expect(
      await receive({
        rawBody: raw.replace("payment.updated", "payment.refunded"),
        headers: {
          [FAKE_SIGNATURE_HEADER]: signFakeWebhook(SECRET, raw, seconds),
        },
      }),
    ).toEqual({ accepted: false, reason: "invalid_signature" });

    const noSecret = new FakeSaasBillingProvider();
    expect(
      await receiveWebhook(prisma, {
        provider: noSecret,
        rawBody: raw,
        headers: {
          [FAKE_SIGNATURE_HEADER]: signFakeWebhook(SECRET, raw, seconds),
        },
        now: NOW0,
        mode: "simulated",
      }),
    ).toEqual({ accepted: false, reason: "not_configured" });

    expect(await prisma.saasWebhookEvent.count({ where: { eventId } })).toBe(0);
    expect(await subStatus(sub.id)).toBe("pending_payment");
    expect((await rights(org, NOW0)).paidPackageApplies).toBe(false);
  });

  it("evento antigo ou do futuro é recusado, mesmo com assinatura válida", async () => {
    const stale = signedEvent("fake_x", {
      at: new Date(NOW0.getTime() - 6 * 60 * 1000),
    });
    const future = signedEvent("fake_x", {
      at: new Date(NOW0.getTime() + 6 * 60 * 1000),
    });
    expect(await receive(stale)).toEqual({ accepted: false, reason: "stale" });
    expect(await receive(future)).toEqual({ accepted: false, reason: "stale" });
    expect(
      await prisma.saasWebhookEvent.count({
        where: { eventId: JSON.parse(stale.rawBody).eventId },
      }),
    ).toBe(0);
  });

  it("nenhum segredo nem corpo cru aparece em log", async () => {
    const spies = (["log", "info", "warn", "error", "debug"] as const).map(
      (m) => vi.spyOn(console, m).mockImplementation(() => undefined),
    );
    const org = await organization("log");
    const { sub, charge } = await subscribe(org);
    const started = await pay(sub.id, charge.id);
    const externalId = await externalIdOf(started.attemptId);
    provider.setStatus(externalId, "approved");
    const event = signedEvent(externalId);
    await receive(event);
    await receive({
      rawBody: event.rawBody,
      headers: { [FAKE_SIGNATURE_HEADER]: "t=1,v1=" + "0".repeat(64) },
    });
    await process_();
    const logged = spies
      .flatMap((spy) => spy.mock.calls.flat().map(String))
      .join("\n");
    expect(logged).not.toContain(SECRET);
    expect(logged).not.toContain(event.rawBody);
    expect(logged).not.toContain(event.headers[FAKE_SIGNATURE_HEADER]);
  });
});

describe("eventos fora de ordem e desconhecidos", () => {
  it("evento atrasado de 'pendente' depois do pagamento não regride nada", async () => {
    const { sub, attemptId, externalId } = await activate("fora-ordem");
    provider.setStatus(externalId, "pending"); // leitura atrasada do provedor
    const late = await receive(
      signedEvent(externalId, { type: "payment.created" }),
    );
    await process_([late.accepted ? late.eventRowId! : ""]);
    expect(await subStatus(sub.id)).toBe("active");
    expect(
      (
        await prisma.saasPaymentAttempt.findUniqueOrThrow({
          where: { id: attemptId },
        })
      ).status,
    ).toBe("approved");
    provider.setStatus(externalId, "approved");
  });

  it("evento de pagamento que o sistema não conhece vira pendência depois das tentativas", async () => {
    const event = signedEvent("fake_desconhecido_" + RUN);
    const received = await receive(event);
    const id = received.accepted ? received.eventRowId! : "";
    for (let i = 0; i < 4; i += 1) {
      expect(await process_([id])).toMatchObject({ failed: 1 });
    }
    expect(await process_([id])).toMatchObject({ ignored: 1 });
    const row = await prisma.saasWebhookEvent.findUniqueOrThrow({
      where: { id },
    });
    expect(row).toMatchObject({
      status: "ignored",
      failureCode: "attempt_not_found",
    });
    expect(
      await prisma.saasReconciliationItem.count({
        where: { webhookEventId: id, kind: "unknown_attempt", status: "open" },
      }),
    ).toBe(1);
    // esgotado: não é reprocessado
    expect(await process_([id])).toEqual({
      processed: 0,
      ignored: 0,
      failed: 0,
      skipped: 0,
    });
  });

  it("queda do provedor na releitura deixa o evento para nova tentativa", async () => {
    const org = await organization("queda-get");
    const { sub, charge } = await subscribe(org);
    const started = await pay(sub.id, charge.id);
    const externalId = await externalIdOf(started.attemptId);
    provider.setStatus(externalId, "approved");
    const received = await receive(signedEvent(externalId));
    const id = received.accepted ? received.eventRowId! : "";
    provider.failNext("get");
    expect(await process_([id])).toMatchObject({ failed: 1, processed: 0 });
    expect(await subStatus(sub.id)).toBe("pending_payment");
    expect(await process_([id])).toMatchObject({ processed: 1 });
    expect(await subStatus(sub.id)).toBe("active");
  });
});

describe("pagamento recusado, divergente e repetido", () => {
  it("recusado não ativa nada; a cobrança segue aberta e uma nova tentativa funciona", async () => {
    const org = await organization("recusado");
    const { sub, charge } = await subscribe(org);
    const first = await pay(sub.id, charge.id);
    const ext1 = await externalIdOf(first.attemptId);
    provider.setStatus(ext1, "rejected");
    const received = await receive(signedEvent(ext1));
    await process_([received.accepted ? received.eventRowId! : ""]);
    const attempt = await prisma.saasPaymentAttempt.findUniqueOrThrow({
      where: { id: first.attemptId },
    });
    expect(attempt).toMatchObject({
      status: "rejected",
      failureCode: "provider_rejected",
    });
    expect(await subStatus(sub.id)).toBe("pending_payment");
    expect(
      (await prisma.saasCharge.findUniqueOrThrow({ where: { id: charge.id } }))
        .status,
    ).toBe("open");
    expect((await rights(org, NOW0)).paidPackageApplies).toBe(false);

    const second = await pay(sub.id, charge.id);
    expect(second.attemptId).not.toBe(first.attemptId);
    const ext2 = await externalIdOf(second.attemptId);
    expect(ext2).not.toBe(ext1);
    provider.setStatus(ext2, "approved");
    const ok = await receive(signedEvent(ext2));
    await process_([ok.accepted ? ok.eventRowId! : ""]);
    expect(await subStatus(sub.id)).toBe("active");
  });

  it("valor divergente entre cobrança e provedor não ativa e abre pendência", async () => {
    const org = await organization("divergente");
    const { sub, charge } = await subscribe(org);
    const started = await pay(sub.id, charge.id);
    const externalId = await externalIdOf(started.attemptId);
    provider.setStatus(externalId, "approved", { amountCents: 1 });
    const received = await receive(signedEvent(externalId));
    await process_([received.accepted ? received.eventRowId! : ""]);
    expect(await subStatus(sub.id)).toBe("pending_payment");
    expect(
      (await prisma.saasCharge.findUniqueOrThrow({ where: { id: charge.id } }))
        .status,
    ).toBe("open");
    expect(
      (
        await prisma.saasPaymentAttempt.findUniqueOrThrow({
          where: { id: started.attemptId },
        })
      ).status,
    ).toBe("pending");
    const items = await prisma.saasReconciliationItem.findMany({
      where: { attemptId: started.attemptId },
    });
    expect(items.map((i) => i.kind)).toEqual(["amount_mismatch"]);
    expect(items[0].status).toBe("open");
  });

  it("a tentativa não nasce com valor diferente do da cobrança, nem para cobrança fechada", async () => {
    const org = await organization("tentativa-banco");
    const { sub, charge } = await subscribe(org);
    const base = {
      chargeId: charge.id,
      subscriptionId: sub.id,
      organizationId: org.id,
      provider: "fake",
    };
    await expect(
      prisma.saasPaymentAttempt.create({
        data: { ...base, idempotencyKey: nextKey("a"), amountCents: 1 },
      }),
    ).rejects.toThrow(/saas_attempt_charge_mismatch/);
    await expect(
      prisma.saasPaymentAttempt.create({
        data: {
          ...base,
          idempotencyKey: nextKey("b"),
          amountCents: 3000,
          status: "approved",
        },
      }),
    ).rejects.toThrow(/saas_attempt_must_start_initiated/);
    await prisma.saasCharge.update({
      where: { id: charge.id },
      data: { status: "void" },
    });
    await expect(
      prisma.saasPaymentAttempt.create({
        data: { ...base, idempotencyKey: nextKey("c"), amountCents: 3000 },
      }),
    ).rejects.toThrow(/saas_attempt_charge_not_open/);
  });
});

describe("pagamento depois do fim e chargeback: conciliação, nunca reativação", () => {
  it("pagamento após estado terminal vira evento auditável e pendência, sem reativar", async () => {
    const org = await organization("apos-terminal");
    const { sub, charge } = await subscribe(org);
    const started = await pay(sub.id, charge.id);
    const externalId = await externalIdOf(started.attemptId);
    // o cliente desiste enquanto o pagamento ainda está em andamento
    expect(await apply(sub.id, { type: "CANCEL_REQUESTED" })).toMatchObject({
      outcome: "applied",
      status: "abandoned",
    });
    provider.setStatus(externalId, "approved");
    const received = await receive(signedEvent(externalId));
    const id = received.accepted ? received.eventRowId! : "";
    await process_([id]);

    expect(await subStatus(sub.id)).toBe("abandoned");
    expect((await rights(org, NOW0)).paidPackageApplies).toBe(false);
    expect(
      (
        await prisma.saasPaymentAttempt.findUniqueOrThrow({
          where: { id: started.attemptId },
        })
      ).status,
    ).toBe("approved"); // o dinheiro chegou
    const events = await prisma.saasBillingEvent.findMany({
      where: { subscriptionId: sub.id, type: { startsWith: "rejected:" } },
    });
    expect(events).toHaveLength(1);
    const items = await prisma.saasReconciliationItem.findMany({
      where: { subscriptionId: sub.id },
    });
    expect(items.map((i) => [i.kind, i.status])).toEqual([
      ["payment_after_terminal", "open"],
    ]);

    // reprocessar não duplica nada
    await process_([id]);
    await reconcileAttempts(prisma, {
      provider,
      now: NOW0,
      mode: "simulated",
      onlyAttemptIds: [started.attemptId],
    });
    expect(
      await prisma.saasReconciliationItem.count({
        where: { subscriptionId: sub.id },
      }),
    ).toBe(1);
    expect(await subStatus(sub.id)).toBe("abandoned");
  });

  it("pagamento depois de encerrada por inadimplência também só abre pendência", async () => {
    const { org, sub } = await activate("apos-encerrada");
    // job atrasado leva a assinatura ao fim, com a renovação aberta e anulada
    await runSubscriptionJob(prisma, {
      now: new Date("2032-02-04T12:00:00Z"),
      mode: "simulated",
      onlySubscriptionIds: [sub.id],
    });
    const renewal = await prisma.saasCharge.findFirstOrThrow({
      where: { subscriptionId: sub.id, status: "open" },
    });
    await runSubscriptionJob(prisma, {
      now: new Date("2032-06-01T12:00:00Z"),
      mode: "simulated",
      onlySubscriptionIds: [sub.id],
    });
    expect(await subStatus(sub.id)).toBe("ended");

    const late = await apply(
      sub.id,
      {
        type: "PAYMENT_CONFIRMED",
        chargeId: renewal.id,
        confirmedAmountCents: 3000,
        confirmedCurrency: "BRL",
      },
      new Date("2032-06-02T12:00:00Z"),
    );
    expect(late).toMatchObject({
      outcome: "rejected",
      reason: "charge_not_open",
    });
    expect(await subStatus(sub.id)).toBe("ended");
    expect(
      await prisma.saasReconciliationItem.count({
        where: { subscriptionId: sub.id, kind: "payment_after_terminal" },
      }),
    ).toBe(1);
    expect(
      (await rights(org, new Date("2032-06-02T12:00:00Z"))).paidPackageApplies,
    ).toBe(false);
  });

  it("chargeback suspende sem encerrar sozinho, pagamento não reativa e só decisão humana levanta", async () => {
    const { org, sub, attemptId, externalId } = await activate("chargeback");
    provider.setStatus(externalId, "charged_back");
    const summary = await reconcileAttempts(prisma, {
      provider,
      now: new Date("2032-01-20T12:00:00Z"),
      mode: "simulated",
      onlyAttemptIds: [attemptId],
    });
    expect(summary).toMatchObject({ checked: 1, changed: 1 });
    const row = await prisma.saasSubscription.findUniqueOrThrow({
      where: { id: sub.id },
    });
    expect(row).toMatchObject({
      status: "suspended",
      suspensionReason: "chargeback",
    });
    expect(
      await prisma.saasReconciliationItem.count({
        where: {
          subscriptionId: sub.id,
          kind: "chargeback_review",
          status: "open",
        },
      }),
    ).toBe(1);
    const view = await rights(org, new Date("2032-01-21T12:00:00Z"));
    expect(view.paidPackageApplies).toBe(false);
    expect(moduleByKey(view, "erp.premium_only")?.access).toBe("read_export");

    // nem o tempo (D+36 e além) nem o job encerram
    const far = new Date("2033-01-01T12:00:00Z");
    expect(
      (
        await runSubscriptionJob(prisma, {
          now: far,
          mode: "simulated",
          onlySubscriptionIds: [sub.id],
        })
      ).events,
    ).toBe(0);
    expect(await subStatus(sub.id)).toBe("suspended");
    // o banco também recusa encerrar por baixo do pano
    await expect(
      prisma.saasSubscription.update({
        where: { id: sub.id },
        data: { status: "ended", suspensionReason: null },
      }),
    ).rejects.toThrow(/saas_subscription_suspension_needs_review/);

    // pagamento de renovação não reativa
    // o job já criou a renovação da assinatura suspensa; paga-la nao reativa
    const renewal = await prisma.saasCharge.findFirstOrThrow({
      where: { subscriptionId: sub.id, status: "open" },
    });
    expect(
      await apply(
        sub.id,
        {
          type: "PAYMENT_CONFIRMED",
          chargeId: renewal.id,
          confirmedAmountCents: 3000,
          confirmedCurrency: "BRL",
        },
        new Date("2032-01-25T12:00:00Z"),
      ),
    ).toMatchObject({
      outcome: "rejected",
      reason: "suspension_requires_review",
    });
    expect(await subStatus(sub.id)).toBe("suspended");
    expect(
      await prisma.saasReconciliationItem.count({
        where: { subscriptionId: sub.id, kind: "payment_blocked_review" },
      }),
    ).toBe(1);

    // decisão humana
    expect(
      await apply(
        sub.id,
        { type: "ADMIN_REINSTATE" },
        new Date("2032-01-26T12:00:00Z"),
        {
          actorUserId: await masterAdmin("reinstate"),
          reason: "Decisão humana após revisão do chargeback",
        },
      ),
    ).toMatchObject({
      outcome: "applied",
      status: "active",
    });
    expect(
      (
        await prisma.saasSubscription.findUniqueOrThrow({
          where: { id: sub.id },
        })
      ).suspensionReason,
    ).toBeNull();
  });

  it("estorno informado pelo provedor encerra o pago e marca a tentativa", async () => {
    const { org, sub, attemptId, externalId } =
      await activate("estorno-provedor");
    provider.setStatus(externalId, "refunded", { refundedCents: 3000 });
    await reconcileAttempts(prisma, {
      provider,
      now: new Date("2032-01-12T12:00:00Z"),
      mode: "simulated",
      onlyAttemptIds: [attemptId],
    });
    expect(await subStatus(sub.id)).toBe("refunded");
    expect(
      (
        await prisma.saasPaymentAttempt.findUniqueOrThrow({
          where: { id: attemptId },
        })
      ).status,
    ).toBe("refunded");
    expect(
      (await rights(org, new Date("2032-01-13T12:00:00Z"))).promotionApplies,
    ).toBe(false);
  });

  it("estorno parcial e estado desconhecido não mudam a assinatura e viram pendência", async () => {
    const { sub, attemptId, externalId } = await activate("parcial");
    provider.setStatus(externalId, "partially_refunded", {
      refundedCents: 500,
    });
    await reconcileAttempts(prisma, {
      provider,
      now: NOW0,
      mode: "simulated",
      onlyAttemptIds: [attemptId],
    });
    expect(await subStatus(sub.id)).toBe("active");
    expect(
      await prisma.saasReconciliationItem.count({
        where: { attemptId, kind: "partial_refund_review" },
      }),
    ).toBe(1);
    provider.setStatus(externalId, "unknown");
    await reconcileAttempts(prisma, {
      provider,
      now: NOW0,
      mode: "simulated",
      onlyAttemptIds: [attemptId],
    });
    expect(
      await prisma.saasReconciliationItem.count({
        where: { attemptId, kind: "unknown_status" },
      }),
    ).toBe(1);
    expect(await subStatus(sub.id)).toBe("active");
  });

  it("estorno antes de a aprovação ter sido aplicada não inventa pagamento", async () => {
    const org = await organization("estorno-antes");
    const { sub, charge } = await subscribe(org);
    const started = await pay(sub.id, charge.id);
    const externalId = await externalIdOf(started.attemptId);
    provider.setStatus(externalId, "refunded", { refundedCents: 3000 });
    await reconcileAttempts(prisma, {
      provider,
      now: NOW0,
      mode: "simulated",
      onlyAttemptIds: [started.attemptId],
    });
    expect(await subStatus(sub.id)).toBe("pending_payment");
    expect(
      await prisma.saasReconciliationItem.count({
        where: { attemptId: started.attemptId, kind: "payment_not_applied" },
      }),
    ).toBe(1);
  });
});

describe("primeiro período (alternativa documentada, sem alteração silenciosa)", () => {
  it("pagar dias depois mantém o período da cobrança: início no dia do pedido", async () => {
    const org = await organization("primeiro-periodo");
    const { sub, charge } = await subscribe(org);
    const started = await pay(sub.id, charge.id);
    const externalId = await externalIdOf(started.attemptId);
    provider.setStatus(externalId, "approved");
    const paidAt = new Date(NOW0.getTime() + 2 * DAY);
    const received = await receive(
      signedEvent(externalId, { at: paidAt }),
      paidAt,
    );
    await process_([received.accepted ? received.eventRowId! : ""], paidAt);
    const row = await prisma.saasSubscription.findUniqueOrThrow({
      where: { id: sub.id },
    });
    expect(row.currentPeriodStart?.toISOString()).toBe(P0.toISOString());
    expect(row.currentPeriodEnd?.toISOString()).toBe(P1.toISOString());
  });
});

describe("pendências de conciliação e integridade", () => {
  it("só se resolve uma vez, por humano, e nada mais nela muda", async () => {
    const { sub, charge } = await activate("resolve");
    const item = await prisma.saasReconciliationItem.create({
      data: {
        kind: "payment_not_applied",
        dedupKey: nextKey("recon"),
        subscriptionId: sub.id,
        chargeId: charge.id,
      },
    });
    await expect(
      prisma.saasReconciliationItem.update({
        where: { id: item.id },
        data: { kind: "unknown_status" },
      }),
    ).rejects.toThrow(/saas_reconciliation_frozen/);
    await expect(
      prisma.saasReconciliationItem.update({
        where: { id: item.id },
        data: { status: "resolved" },
      }),
    ).rejects.toThrow(/resolved_matches|check/i);
    await prisma.saasReconciliationItem.update({
      where: { id: item.id },
      data: {
        status: "resolved",
        resolvedAt: NOW0,
        resolvedByUserId: "admin-1",
        resolutionNote: "ok",
      },
    });
    await expect(
      prisma.saasReconciliationItem.update({
        where: { id: item.id },
        data: { resolutionNote: "outra" },
      }),
    ).rejects.toThrow(/saas_reconciliation_resolved_is_final/);
    await expect(
      prisma.saasReconciliationItem.delete({ where: { id: item.id } }),
    ).rejects.toThrow(/saas_(ledger_)?immutable/);
    await expect(
      prisma.saasReconciliationItem.create({
        data: { kind: "payment_not_applied", dedupKey: nextKey("sem-ref") },
      }),
    ).rejects.toThrow(/has_reference|check/i);
  });

  it("tentativa e evento têm identidade congelada e estado que só avança", async () => {
    const { attemptId, externalId } = await activate("congela");
    await expect(
      prisma.saasPaymentAttempt.update({
        where: { id: attemptId },
        data: { amountCents: 1 },
      }),
    ).rejects.toThrow(/saas_attempt_frozen/);
    await expect(
      prisma.saasPaymentAttempt.update({
        where: { id: attemptId },
        data: { externalId: "outro" },
      }),
    ).rejects.toThrow(/saas_attempt_frozen/);
    await expect(
      prisma.saasPaymentAttempt.update({
        where: { id: attemptId },
        data: { status: "pending" },
      }),
    ).rejects.toThrow(/saas_attempt_status_transition/);
    await expect(
      prisma.saasPaymentAttempt.delete({ where: { id: attemptId } }),
    ).rejects.toThrow(/saas_(ledger_)?immutable/);

    const event = await prisma.saasWebhookEvent.findFirstOrThrow({
      where: { externalId, status: "processed" },
    });
    await expect(
      prisma.saasWebhookEvent.update({
        where: { id: event.id },
        data: { status: "received" },
      }),
    ).rejects.toThrow(/saas_webhook_event_status_transition/);
    await expect(
      prisma.saasWebhookEvent.update({
        where: { id: event.id },
        data: { eventType: "x" },
      }),
    ).rejects.toThrow(/saas_webhook_event_frozen/);
    await expect(
      prisma.saasWebhookEvent.update({
        where: { id: event.id },
        data: { processingAttempts: 0 },
      }),
    ).rejects.toThrow(/saas_webhook_event_frozen/);
    await expect(
      prisma.saasWebhookEvent.delete({ where: { id: event.id } }),
    ).rejects.toThrow(/saas_(ledger_)?immutable/);
  });

  it("suspensão exige motivo e motivo só existe suspensa", async () => {
    const { sub } = await activate("motivo");
    await expect(
      prisma.saasSubscription.update({
        where: { id: sub.id },
        data: { suspensionReason: "admin" },
      }),
    ).rejects.toThrow(/suspension_reason_matches|check/i);
    await expect(
      prisma.saasSubscription.update({
        where: { id: sub.id },
        data: { status: "suspended" },
      }),
    ).rejects.toThrow(/suspension_reason_matches|check/i);
  });

  it("organizações Free e as tabelas da agência não ganham nada", async () => {
    const free = await organization("free-015-3");
    expect(
      await prisma.saasPaymentAttempt.count({
        where: { organizationId: free.id },
      }),
    ).toBe(0);
    expect(
      await prisma.saasReconciliationItem.count({
        where: { subscription: { organizationId: free.id } },
      }),
    ).toBe(0);
    expect((await rights(free, NOW0)).generatesInvoice).toBe(false);
    expect(await prisma.invoice.count()).toBe(invoicesBefore);
    expect(await prisma.payment.count()).toBe(paymentsBefore);
    expect(await prisma.tenant.count()).toBe(tenantsBefore);
  });
});

// ---------------------------------------------------------------------------
// Correções da auditoria 015.1–015.3
// ---------------------------------------------------------------------------

const NOW_RENEW = new Date("2032-02-05T12:00:00.000Z");
const LEDGER_TABLES = [
  "SaasSubscription",
  "SaasCharge",
  "SaasBillingEvent",
  "SaasPaymentAttempt",
  "SaasWebhookEvent",
  "SaasReconciliationItem",
  "SaasAdminAction",
] as const;

const subJob = (id: string, now: Date) =>
  runSubscriptionJob(prisma, {
    now,
    mode: "simulated",
    onlySubscriptionIds: [id],
  });

/** Assinatura ativa no 2º período (jan→fev→mar), com as duas cobranças pagas. */
async function activeWithRenewal(suffix: string) {
  const first = await activate(suffix);
  await subJob(first.sub.id, NOW_RENEW);
  const renewal = await prisma.saasCharge.findFirstOrThrow({
    where: { subscriptionId: first.sub.id, status: "open" },
  });
  const started = await pay(first.sub.id, renewal.id, NOW_RENEW);
  if (started.outcome !== "started") throw new Error("renovação não iniciou");
  provider.setStatus(await externalIdOf(started.attemptId), "approved");
  await reconcileAttempts(prisma, {
    provider,
    now: NOW_RENEW,
    mode: "simulated",
    onlyAttemptIds: [started.attemptId],
  });
  expect(await subStatus(first.sub.id)).toBe("active");
  return { ...first, renewal, renewalAttemptId: started.attemptId };
}

const reconcileOne = (attemptId: string, now = NOW_RENEW) =>
  reconcileAttempts(prisma, {
    provider,
    now,
    mode: "simulated",
    onlyAttemptIds: [attemptId],
  });

describe("M1: o livro financeiro não tem desvio de apagar", () => {
  it("DELETE, TRUNCATE e UPDATE proibidos são recusados, mesmo com saas.maintenance ligado", async () => {
    const { sub, charge, attemptId, externalId } = await activate("m1");
    const billingEvent = await prisma.saasBillingEvent.findFirstOrThrow({
      where: { subscriptionId: sub.id },
    });
    const webhook = await prisma.saasWebhookEvent.findFirstOrThrow({
      where: { externalId },
    });
    const recon = await prisma.saasReconciliationItem.create({
      data: {
        kind: "unknown_status",
        dedupKey: nextKey("m1-recon"),
        subscriptionId: sub.id,
      },
    });
    const ids: Record<string, string> = {
      SaasSubscription: sub.id,
      SaasCharge: charge.id,
      SaasBillingEvent: billingEvent.id,
      SaasPaymentAttempt: attemptId,
      SaasWebhookEvent: webhook.id,
      SaasReconciliationItem: recon.id,
    };
    for (const [table, id] of Object.entries(ids)) {
      await expect(
        prisma.$transaction(async (tx) => {
          await tx.$executeRaw`SELECT set_config('saas.maintenance', 'on', true)`;
          await tx.$executeRawUnsafe(
            `DELETE FROM "${table}" WHERE "id" = $1`,
            id,
          );
        }),
      ).rejects.toThrow(/saas_ledger_immutable/);
    }
    await expect(
      prisma.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT set_config('saas.maintenance', 'on', true)`;
        await tx.$executeRawUnsafe(
          `UPDATE "SaasBillingEvent" SET "type" = 'x' WHERE "id" = $1`,
          billingEvent.id,
        );
      }),
    ).rejects.toThrow(/saas_ledger_immutable/);
    // TRUNCATE ... CASCADE alcança as tabelas ligadas; a recusa vem do gatilho.
    for (const table of LEDGER_TABLES) {
      await expect(
        prisma.$executeRawUnsafe(`TRUNCATE TABLE "${table}" CASCADE`),
      ).rejects.toThrow(/saas_ledger_immutable/);
    }
    expect(await prisma.saasCharge.count({ where: { id: charge.id } })).toBe(1);
  });

  it("os gatilhos do livro existem, estão ligados e usam a função sem desvio", async () => {
    const rows = await prisma.$queryRaw<
      { table: string; trigger: string; enabled: string; fn: string }[]
    >`
      SELECT c.relname AS "table", t.tgname AS "trigger",
             t.tgenabled::text AS "enabled", p.proname AS "fn"
      FROM pg_trigger t
      JOIN pg_class c ON c.oid = t.tgrelid
      JOIN pg_proc p ON p.oid = t.tgfoid
      WHERE NOT t.tgisinternal AND t.tgname LIKE 'saas\_%'`;
    const byName = new Map(rows.map((row) => [row.trigger, row]));
    const expected = [
      "saas_subscription_insert_guard",
      "saas_subscription_update_guard",
      "saas_subscription_no_delete",
      "saas_subscription_no_truncate",
      "saas_charge_insert_guard",
      "saas_charge_update_guard",
      "saas_charge_no_delete",
      "saas_charge_no_truncate",
      "saas_billing_event_immutable",
      "saas_billing_event_no_truncate",
      "saas_attempt_insert_guard",
      "saas_attempt_update_guard",
      "saas_attempt_no_delete",
      "saas_attempt_no_truncate",
      "saas_webhook_event_update_guard",
      "saas_webhook_event_no_delete",
      "saas_webhook_event_no_truncate",
      "saas_reconciliation_update_guard",
      "saas_reconciliation_no_delete",
      "saas_reconciliation_no_truncate",
      "saas_admin_action_insert_guard",
      "saas_admin_action_update_guard",
      "saas_admin_action_no_delete",
      "saas_admin_action_no_truncate",
    ];
    for (const name of expected) {
      const row = byName.get(name);
      expect(row, name).toBeDefined();
      // 'O' = ligado; qualquer outra letra é gatilho desativado (alarme)
      expect(row?.enabled, name).toBe("O");
    }
    for (const row of rows) {
      if (
        /_(no_delete|no_truncate|immutable)$/.test(row.trigger) &&
        LEDGER_TABLES.includes(row.table as never)
      ) {
        expect(row.fn, row.trigger).toBe("saas_ledger_reject_mutation");
      }
    }
  });
});

describe("M2: estorno e chargeback de cobrança que não é a vigente", () => {
  it("estorno do período antigo vira histórico e pendência; a assinatura atual segue", async () => {
    const ctx = await activeWithRenewal("m2-refund");
    provider.setStatus(ctx.externalId, "refunded", { refundedCents: 3000 });
    const summary = await reconcileOne(ctx.attemptId);
    expect(summary.failures).toEqual([]);
    expect(await subStatus(ctx.sub.id)).toBe("active");
    expect(
      (
        await prisma.saasCharge.findUniqueOrThrow({
          where: { id: ctx.charge.id },
        })
      ).status,
    ).toBe("refunded");
    expect(
      (
        await prisma.saasCharge.findUniqueOrThrow({
          where: { id: ctx.renewal.id },
        })
      ).status,
    ).toBe("paid");
    const reviews = () =>
      prisma.saasReconciliationItem.count({
        where: {
          subscriptionId: ctx.sub.id,
          kind: "non_current_reversal_review",
        },
      });
    expect(await reviews()).toBe(1);
    expect(
      await prisma.saasBillingEvent.count({
        where: {
          subscriptionId: ctx.sub.id,
          type: "rejected:charge_not_current",
        },
      }),
    ).toBe(1);
    expect((await rights(ctx.org, NOW_RENEW)).paidPackageApplies).toBe(true);

    // reprocessar não duplica nada
    await reconcileOne(ctx.attemptId);
    expect(await reviews()).toBe(1);
  });

  it("chargeback de período antigo: histórico e revisão, sem suspender a atual; o da vigente suspende", async () => {
    const ctx = await activeWithRenewal("m2-chargeback");
    provider.setStatus(ctx.externalId, "charged_back");
    await reconcileOne(ctx.attemptId);
    expect(await subStatus(ctx.sub.id)).toBe("active");
    expect(
      (
        await prisma.saasCharge.findUniqueOrThrow({
          where: { id: ctx.charge.id },
        })
      ).status,
    ).toBe("charged_back");
    expect(
      await prisma.saasReconciliationItem.count({
        where: {
          subscriptionId: ctx.sub.id,
          kind: { in: ["non_current_reversal_review", "chargeback_review"] },
        },
      }),
    ).toBe(2);

    // política explícita preservada: o chargeback da cobrança vigente suspende
    provider.setStatus(
      await externalIdOf(ctx.renewalAttemptId),
      "charged_back",
    );
    await reconcileOne(ctx.renewalAttemptId);
    expect(
      await prisma.saasSubscription.findUniqueOrThrow({
        where: { id: ctx.sub.id },
      }),
    ).toMatchObject({ status: "suspended", suspensionReason: "chargeback" });
  });

  it("estorno da cobrança vigente continua encerrando a assinatura (controle)", async () => {
    const ctx = await activeWithRenewal("m2-current");
    provider.setStatus(await externalIdOf(ctx.renewalAttemptId), "refunded", {
      refundedCents: 3000,
    });
    await reconcileOne(ctx.renewalAttemptId);
    expect(await subStatus(ctx.sub.id)).toBe("refunded");
  });

  it("estorno antigo e pagamento da renovação disputando ao mesmo tempo terminam coerentes", async () => {
    const first = await activate("m2-race");
    await subJob(first.sub.id, NOW_RENEW);
    const renewal = await prisma.saasCharge.findFirstOrThrow({
      where: { subscriptionId: first.sub.id, status: "open" },
    });
    const started = await pay(first.sub.id, renewal.id, NOW_RENEW);
    if (started.outcome !== "started") throw new Error("não iniciou");
    provider.setStatus(await externalIdOf(started.attemptId), "approved");
    provider.setStatus(first.externalId, "refunded", { refundedCents: 3000 });
    const results = await Promise.all([
      reconcileOne(first.attemptId),
      reconcileOne(started.attemptId),
    ]);
    expect(results.flatMap((result) => result.failures)).toEqual([]);

    // A ordem decide, as duas saídas são coerentes: se o estorno chega antes
    // da renovação, a cobrança estornada ainda é a vigente e encerra a
    // assinatura (o pagamento seguinte vira pendência); se chega depois, é
    // período antigo e só vira histórico.
    const status = await subStatus(first.sub.id);
    const charges = await prisma.saasCharge.findMany({
      where: { subscriptionId: first.sub.id },
      orderBy: { periodStart: "asc" },
    });
    const count = (
      kind: "payment_after_terminal" | "non_current_reversal_review",
    ) =>
      prisma.saasReconciliationItem.count({
        where: { subscriptionId: first.sub.id, kind },
      });
    if (status === "active") {
      expect(charges.map((c) => c.status)).toEqual(["refunded", "paid"]);
      expect(await count("non_current_reversal_review")).toBe(1);
    } else {
      expect(status).toBe("refunded");
      expect(charges[1].status).not.toBe("paid");
      expect(await count("payment_after_terminal")).toBe(1);
    }
    // nunca os dois, e nunca um terminal reaberto
    expect(
      (await count("payment_after_terminal")) +
        (await count("non_current_reversal_review")),
    ).toBe(1);
  });
});

describe("B1: transições por SQL direto exigem evidência", () => {
  it("cobrança só vira paga com tentativa aprovada; estorno não volta a pago", async () => {
    const org = await organization("b1-charge");
    const { sub, charge } = await subscribe(org);
    await expect(
      prisma.saasCharge.update({
        where: { id: charge.id },
        data: { status: "paid", paidAt: NOW0 },
      }),
    ).rejects.toThrow(/saas_charge_payment_not_evidenced/);
    await expect(
      prisma.saasCharge.update({
        where: { id: charge.id },
        data: { status: "refunded", paidAt: NOW0 },
      }),
    ).rejects.toThrow(/saas_charge_status_transition/);
    // tentativa só iniciada também não vale como evidência
    await pay(sub.id, charge.id);
    await expect(
      prisma.saasCharge.update({
        where: { id: charge.id },
        data: { status: "paid", paidAt: NOW0 },
      }),
    ).rejects.toThrow(/saas_charge_payment_not_evidenced/);

    const done = await activate("b1-charge-paid");
    await prisma.saasCharge.update({
      where: { id: done.charge.id },
      data: { status: "partially_refunded" },
    });
    await expect(
      prisma.saasCharge.update({
        where: { id: done.charge.id },
        data: { status: "paid" },
      }),
    ).rejects.toThrow(/saas_charge_status_transition/);
  });

  it("pagamento sem tentativa aprovada é recusado pelo código e vira pendência", async () => {
    const org = await organization("b1-noevidence");
    const { sub, charge } = await subscribe(org);
    const result = await prisma.$transaction((tx) =>
      applySubscriptionEvent(tx, {
        subscriptionId: sub.id,
        event: {
          type: "PAYMENT_CONFIRMED",
          chargeId: charge.id,
          confirmedAmountCents: 3000,
          confirmedCurrency: "BRL",
        },
        now: NOW0,
        source: "provider_webhook",
        dedupKey: nextKey("noevid"),
      }),
    );
    expect(result).toMatchObject({
      outcome: "rejected",
      reason: "payment_not_evidenced",
    });
    expect(await subStatus(sub.id)).toBe("pending_payment");
    expect(
      (await prisma.saasCharge.findUniqueOrThrow({ where: { id: charge.id } }))
        .status,
    ).toBe("open");
    expect(
      await prisma.saasReconciliationItem.count({
        where: { subscriptionId: sub.id, kind: "payment_not_applied" },
      }),
    ).toBe(1);
  });

  it("atraso e inadimplência não voltam a ativo sem período novo pago", async () => {
    const { sub } = await activate("b1-reactivate");
    await subJob(sub.id, new Date("2032-02-11T12:00:00Z"));
    expect(await subStatus(sub.id)).toBe("past_due");
    await expect(
      prisma.saasSubscription.update({
        where: { id: sub.id },
        data: { status: "active" },
      }),
    ).rejects.toThrow(/saas_subscription_reactivation_needs_payment/);

    await subJob(sub.id, new Date("2032-02-17T12:00:00Z"));
    expect(
      await prisma.saasSubscription.findUniqueOrThrow({
        where: { id: sub.id },
      }),
    ).toMatchObject({ status: "suspended", suspensionReason: "delinquency" });
    await expect(
      prisma.saasSubscription.update({
        where: { id: sub.id },
        data: { status: "active", suspensionReason: null },
      }),
    ).rejects.toThrow(/saas_subscription_reactivation_needs_payment/);
  });

  it("reintegração após chargeback exige autorização gravada por Master admin humano e ativo", async () => {
    const { sub, charge } = await activate("b1-reinstate");
    await apply(sub.id, { type: "CHARGEBACK", chargeId: charge.id });
    expect(
      await prisma.saasSubscription.findUniqueOrThrow({
        where: { id: sub.id },
      }),
    ).toMatchObject({ status: "suspended", suspensionReason: "chargeback" });

    // SQL direto, mesmo com o parâmetro de sessão ligado, não reativa
    await expect(
      prisma.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT set_config('saas.maintenance', 'on', true)`;
        await tx.saasSubscription.update({
          where: { id: sub.id },
          data: { status: "active", suspensionReason: null },
        });
      }),
    ).rejects.toThrow(/saas_subscription_reinstate_needs_authorization/);

    // sem autor ou sem motivo, o código recusa
    await expect(
      apply(sub.id, { type: "ADMIN_REINSTATE" }, NOW0, {
        reason: "Decisão humana documentada",
      }),
    ).rejects.toMatchObject({ code: "ADMIN_AUTHORIZATION_REQUIRED" });
    await expect(
      apply(sub.id, { type: "ADMIN_REINSTATE" }, NOW0, {
        actorUserId: await masterAdmin("curto"),
        reason: "curto",
      }),
    ).rejects.toMatchObject({ code: "ADMIN_AUTHORIZATION_REQUIRED" });

    // autor que não é Master admin (ou nem existe) não grava autorização
    const plain = await prisma.user.create({
      data: {
        email: `f15-plain-${Date.now()}@example.test`,
        password: "!sem-login",
        name: "Comum",
        isMasterAdmin: false,
      },
    });
    adminIds.push(plain.id);
    for (const actorUserId of [plain.id, "usuario-inexistente"]) {
      await expect(
        prisma.saasAdminAction.create({
          data: {
            subscriptionId: sub.id,
            action: "reinstate",
            actorUserId,
            reason: "Tentativa sem poder para isso",
          },
        }),
      ).rejects.toThrow(/saas_admin_action_actor_not_authorized/);
      await expect(
        apply(sub.id, { type: "ADMIN_REINSTATE" }, NOW0, {
          actorUserId,
          reason: "Tentativa sem poder para isso",
        }),
      ).rejects.toThrow(/saas_admin_action_actor_not_authorized/);
    }
    expect(await subStatus(sub.id)).toBe("suspended");

    // Master admin humano: reativa e a autorização é consumida
    const admin = await masterAdmin("reinstate-ok");
    await expect(
      apply(sub.id, { type: "ADMIN_REINSTATE" }, NOW0, {
        actorUserId: admin,
        reason: "Chargeback revertido pelo emissor",
      }),
    ).resolves.toMatchObject({ outcome: "applied", status: "active" });
    const action = await prisma.saasAdminAction.findFirstOrThrow({
      where: { subscriptionId: sub.id },
    });
    expect(action).toMatchObject({ actorUserId: admin, action: "reinstate" });
    expect(action.consumedAt).not.toBeNull();
    // histórico imutável
    await expect(
      prisma.saasAdminAction.update({
        where: { id: action.id },
        data: { reason: "Reescrita do motivo depois" },
      }),
    ).rejects.toThrow(/saas_admin_action_frozen/);
    // sem suspensão em aberto, não há o que autorizar
    await expect(
      prisma.saasAdminAction.create({
        data: {
          subscriptionId: sub.id,
          action: "reinstate",
          actorUserId: admin,
          reason: "Autorização sem suspensão ativa",
        },
      }),
    ).rejects.toThrow(/saas_admin_action_subscription_not_reviewable/);
  });
});

describe("B2: webhook que esgota as tentativas", () => {
  it("abre pendência com código auditável, para de reprocessar, e a conciliação recupera o pagamento", async () => {
    const org = await organization("b2");
    const { sub, charge } = await subscribe(org);
    const started = await pay(sub.id, charge.id);
    if (started.outcome !== "started") throw new Error("não iniciou");
    const externalId = await externalIdOf(started.attemptId);
    provider.setStatus(externalId, "approved");
    const received = await receive(signedEvent(externalId));
    if (!received.accepted || received.duplicate) throw new Error("recusado");
    const eventRowId = received.eventRowId!;

    for (let i = 0; i < 5; i += 1) {
      provider.failNext("get");
      const summary = await process_([eventRowId]);
      expect(summary.failed).toBe(1);
    }
    const stuck = await prisma.saasWebhookEvent.findUniqueOrThrow({
      where: { id: eventRowId },
    });
    expect(stuck).toMatchObject({ status: "failed", processingAttempts: 5 });
    expect(stuck.failureCode).toMatch(/^provider_unavailable:PROVIDER_ERROR/);
    const pending = await prisma.saasReconciliationItem.findMany({
      where: { webhookEventId: eventRowId },
    });
    expect(pending).toHaveLength(1);
    expect(pending[0]).toMatchObject({
      kind: "webhook_processing_failed",
      status: "open",
    });

    // o sexto processamento não faz nada e não duplica a pendência
    expect(await process_([eventRowId])).toMatchObject({
      processed: 0,
      failed: 0,
    });
    expect(await subStatus(sub.id)).toBe("pending_payment");

    // a conciliação recupera o pagamento; repetir é inócuo
    const recovered = await reconcileOne(started.attemptId, NOW0);
    expect(recovered.failures).toEqual([]);
    expect(await subStatus(sub.id)).toBe("active");
    await reconcileOne(started.attemptId, NOW0);
    expect(
      await prisma.saasBillingEvent.count({
        where: { subscriptionId: sub.id, type: "payment_confirmed" },
      }),
    ).toBe(1);
    expect(
      await prisma.saasReconciliationItem.count({
        where: { webhookEventId: eventRowId },
      }),
    ).toBe(1);
  });
});

describe("B4: simulated explícito é recusado em produção", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("nenhum caminho de cobrança aceita o modo por parâmetro quando NODE_ENV=production", async () => {
    const org = await organization("b4");
    const { sub, charge } = await subscribe(org);
    const attemptsBefore = await prisma.saasPaymentAttempt.count();
    vi.stubEnv("NODE_ENV", "production");

    await expect(
      startPayment(prisma, {
        subscriptionId: sub.id,
        chargeId: charge.id,
        provider,
        now: NOW0,
        mode: "simulated",
      }),
    ).rejects.toMatchObject({ code: "BILLING_DISABLED" });
    await expect(
      reconcileAttempts(prisma, { provider, now: NOW0, mode: "simulated" }),
    ).rejects.toMatchObject({ code: "BILLING_DISABLED" });
    const event = signedEvent("fake_x");
    await expect(
      receiveWebhook(prisma, {
        provider,
        ...event,
        now: NOW0,
        mode: "simulated",
      }),
    ).resolves.toEqual({ accepted: false, reason: "disabled" });
    await expect(
      processReceivedEvents(prisma, { provider, now: NOW0, mode: "simulated" }),
    ).resolves.toEqual({ processed: 0, ignored: 0, failed: 0, skipped: 0 });
    await expect(
      runSubscriptionJob(prisma, { mode: "simulated" }),
    ).resolves.toMatchObject({ mode: "off", ran: false });
    expect(getSaasBillingProvider("simulated")).toBeNull();

    vi.unstubAllEnvs();
    expect(await prisma.saasPaymentAttempt.count()).toBe(attemptsBefore);
  });
});
