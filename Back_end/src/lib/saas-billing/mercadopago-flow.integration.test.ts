/**
 * Ciclo de assinatura recorrente com o adaptador do Mercado Pago
 * (Feature-022.4 e 022.5) em Postgres descartável.
 *
 *   node scripts/run-with-test-env.mjs npx vitest run Back_end/src/lib/saas-billing/mercadopago-flow.integration.test.ts --maxWorkers=1
 *
 * O Mercado Pago é SIMULADO por um `fetch` em memória: nenhuma rede, nenhuma
 * credencial, nenhum débito. O tempo é injetado.
 */

import { createHmac } from "node:crypto";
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
import { prisma } from "@backend/lib/prisma";
import {
  createTestMasterAdmin,
  enableLedgerCleanup,
} from "./ledger-test-support";
import { requireTestDatabaseUrl } from "../../../../test/guard-database";
import {
  bindOrganizationProduct,
  insertModule,
  insertOrganization,
  insertProduct,
  publishOfferVersion,
} from "../saas-catalog/repository";
import { AuthorizedOrganizationScope } from "../saas-catalog/scope";
import type { CatalogModule } from "../saas-catalog/types";
import { reconcileAttempts, startPayment } from "./payments";
import { decideRefund, executeRefund, requestRefund } from "./refunds";
import { loadSaasLedger } from "../saas-metrics/ledger";
import { MercadoPagoSaasProvider } from "./provider/mercadopago";
import { createSubscriptionIntent } from "./repository";
import { processReceivedEvents, receiveWebhook } from "./webhook";
import { forwardMercadoPagoNotification } from "./agency-webhook-bridge";
import { runSaasBusinessNotices } from "../saas-notifications/events";
import { setNotificationPreference } from "../notificacoes/preferences";

const KEY = "erp_juridico" as const;
const RUN = `mp22-${Date.now()}`;
const SECRET = "segredo-webhook-mp-teste-local";
const NOW = new Date("2032-03-10T15:00:00.000Z");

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
      plus: { monthlyCents: 1000 },
      premium: { monthlyCents: 3000 },
    },
  },
};

// ── Mercado Pago em memória ───────────────────────────────────────────────

interface MpDebit {
  id: number;
  status: string;
  amount: number;
  paymentId: number;
  paymentStatus: string;
  createdAt: string;
  refunded: number;
}
const mp = {
  preapprovals: new Map<
    string,
    { status: string; amount: number; debits: MpDebit[] }
  >(),
  seq: 0,
  refundCalls: 0,
  failRefunds: false,
  /** Pagamentos avulsos (Pix/débito), por id. */
  payments: new Map<
    number,
    {
      id: number;
      status: string;
      amount: number;
      reference: string;
      refunded: number;
      createdAt: string;
    }
  >(),
  preferences: [] as { reference: string; body: Record<string, unknown> }[],
  payCalls: [] as Record<string, unknown>[],
  cancelledPayments: [] as number[],
  paySeq: 7000,
  /** Contestações (Bug-030): id → pagamentos contestados. */
  chargebacks: new Map<string, number[]>(),
  reset() {
    this.chargebacks.clear();
    this.preapprovals.clear();
    // `seq` não volta a zero: os ids de assinatura são únicos no banco de teste.
    this.refundCalls = 0;
    this.failRefunds = false;
    this.payments.clear();
    this.preferences = [];
    this.payCalls = [];
    this.cancelledPayments = [];
    this.paySeq = 7000;
  },
};

async function fakeFetch(url: string, init: { method: string; body?: string }) {
  const path = url.replace("https://api.mercadopago.com", "");
  const body = init.body ? JSON.parse(init.body) : undefined;
  const json = (value: unknown) => ({
    ok: true,
    status: 200,
    json: async () => value,
  });
  // Pix e débito (Feature-033.A3)
  if (path === "/v1/payments" && init.method === "POST") {
    mp.payCalls.push(body);
    const id = (mp.paySeq += 1);
    mp.payments.set(id, {
      id,
      status: "pending",
      amount: body.transaction_amount,
      reference: body.external_reference,
      refunded: 0,
      createdAt: new Date(NOW.getTime() + id).toISOString(),
    });
    return json({
      id,
      status: "pending",
      transaction_amount: body.transaction_amount,
      external_reference: body.external_reference,
      date_of_expiration: body.date_of_expiration,
      point_of_interaction: {
        transaction_data: { qr_code: `PIX-${id}`, qr_code_base64: `B64-${id}` },
      },
    });
  }
  if (path === "/checkout/preferences" && init.method === "POST") {
    mp.preferences.push({ reference: body.external_reference, body });
    return json({
      id: `PREF-${mp.preferences.length}`,
      init_point: `https://www.mercadopago.com.br/checkout/v1/redirect?pref_id=PREF-${mp.preferences.length}`,
    });
  }
  const paySearch = path.match(
    /^\/v1\/payments\/search\?external_reference=([^&]+)/,
  );
  if (paySearch) {
    const reference = decodeURIComponent(paySearch[1]);
    return json({
      results: [...mp.payments.values()]
        .filter((x) => x.reference === reference)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
        .map((x) => ({
          id: x.id,
          status: x.status,
          transaction_amount: x.amount,
          transaction_amount_refunded: x.refunded,
          external_reference: x.reference,
          date_created: x.createdAt,
        })),
    });
  }
  const onePay = path.match(/^\/v1\/payments\/(\d+)$/);
  if (onePay && mp.payments.has(Number(onePay[1]))) {
    const row = mp.payments.get(Number(onePay[1]))!;
    if (init.method === "PUT") {
      if (body.status === "cancelled") {
        row.status = "cancelled";
        mp.cancelledPayments.push(row.id);
      }
      return json({});
    }
    return json({
      id: row.id,
      status: row.status,
      transaction_amount: row.amount,
      transaction_amount_refunded: row.refunded,
      external_reference: row.reference,
    });
  }
  if (path === "/preapproval" && init.method === "POST") {
    const id = `PRE${(mp.seq += 1)}ABCD`;
    mp.preapprovals.set(id, {
      status: "pending",
      amount: body.auto_recurring.transaction_amount,
      debits: [],
    });
    return json({ id, init_point: `https://mp.test/auth/${id}` });
  }
  const one = path.match(/^\/preapproval\/([A-Za-z0-9]+)$/);
  if (one) {
    const pre = mp.preapprovals.get(one[1]);
    if (!pre) return { ok: false, status: 404, json: async () => ({}) };
    if (init.method === "PUT") {
      if (body.status) pre.status = body.status;
      if (body.auto_recurring)
        pre.amount = body.auto_recurring.transaction_amount;
      return json({});
    }
    return json({
      status: pre.status,
      auto_recurring: { transaction_amount: pre.amount },
    });
  }
  const search = path.match(
    /^\/authorized_payments\/search\?preapproval_id=(.+)$/,
  );
  if (search) {
    const pre = mp.preapprovals.get(decodeURIComponent(search[1]));
    return json({
      results: (pre?.debits ?? []).map((d) => ({
        id: d.id,
        status: d.status,
        transaction_amount: d.amount,
        date_created: d.createdAt,
        payment: { id: d.paymentId, status: d.paymentStatus },
      })),
    });
  }
  const debit = path.match(/^\/authorized_payments\/(\d+)$/);
  if (debit) {
    for (const [id, pre] of mp.preapprovals) {
      if (pre.debits.some((d) => String(d.id) === debit[1])) {
        return json({ id: Number(debit[1]), preapproval_id: id });
      }
    }
    return { ok: false, status: 404, json: async () => ({}) };
  }
  const refund = path.match(/^\/v1\/payments\/(\d+)\/refunds$/);
  if (refund && init.method === "POST") {
    mp.refundCalls += 1;
    if (mp.failRefunds) {
      return { ok: false, status: 500, json: async () => ({}) };
    }
    const onePayment = mp.payments.get(Number(refund[1]));
    if (onePayment) {
      onePayment.refunded += body?.amount ?? onePayment.amount;
      if (onePayment.refunded >= onePayment.amount) {
        onePayment.status = "refunded";
      }
      return json({});
    }
    for (const pre of mp.preapprovals.values()) {
      const d = pre.debits.find((x) => String(x.paymentId) === refund[1]);
      if (d) {
        d.refunded += body?.amount ?? d.amount;
        if (d.refunded >= d.amount) d.paymentStatus = "refunded";
        return json({});
      }
    }
  }
  const chargeback = path.match(/^\/v1\/chargebacks\/([A-Za-z0-9]+)$/);
  if (chargeback) {
    const payments = mp.chargebacks.get(chargeback[1]);
    if (!payments) return { ok: false, status: 404, json: async () => ({}) };
    return json({ id: chargeback[1], payments });
  }
  const pay = path.match(/^\/v1\/payments\/(\d+)$/);
  if (pay) {
    for (const pre of mp.preapprovals.values()) {
      const d = pre.debits.find((x) => String(x.paymentId) === pay[1]);
      if (d) {
        return json({
          status: d.paymentStatus,
          transaction_amount: d.amount,
          transaction_amount_refunded: d.refunded,
        });
      }
    }
  }
  return { ok: false, status: 404, json: async () => ({}) };
}

const provider = new MercadoPagoSaasProvider({
  accessToken: "token-de-teste",
  webhookSecret: SECRET,
  fetchFn: fakeFetch,
  skipTestAccountCheck: true,
});

const signed = (dataId: string, type: string, eventId: string, at = NOW) => {
  const ts = at.getTime();
  const rawBody = JSON.stringify({ id: eventId, type, data: { id: dataId } });
  const v1 = createHmac("sha256", SECRET)
    .update(`id:${dataId.toLowerCase()};request-id:req-${eventId};ts:${ts};`)
    .digest("hex");
  return {
    rawBody,
    headers: {
      "x-signature": `ts=${ts},v1=${v1}`,
      "x-request-id": `req-${eventId}`,
    },
  };
};

// ── Fixture ───────────────────────────────────────────────────────────────

let productId = "";
let versionId = "";
let tenantsBefore = 0;
let invoicesBefore = 0;
let paymentsBefore = 0;
const organizationIds: string[] = [];
const userIds: string[] = [];
let seq = 0;

async function purge(id: string) {
  await prisma.$transaction(async (tx) => {
    await enableLedgerCleanup(tx);
    const subs = await tx.saasSubscription.findMany({
      where: { productId: id },
      select: { id: true },
    });
    const subIds = subs.map((row) => row.id);
    await tx.$executeRaw`ALTER TABLE "SaasRefundRequest" DISABLE TRIGGER saas_refund_request_guard`;
    await tx.saasRefundRequest.deleteMany({
      where: { subscriptionId: { in: subIds } },
    });
    await tx.$executeRaw`ALTER TABLE "SaasRefundRequest" ENABLE TRIGGER saas_refund_request_guard`;
    await tx.saasReconciliationItem.deleteMany({
      where: { subscriptionId: { in: subIds } },
    });
    await tx.saasReconciliationItem.deleteMany({
      where: { webhookEvent: { provider: "mercadopago" } },
    });
    await tx.saasWebhookEvent.deleteMany({
      where: { provider: "mercadopago" },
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
  if (
    existing &&
    !existing.name.startsWith("mp22") &&
    !existing.name.startsWith("f15")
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
  mp.reset();
});

afterAll(async () => {
  if (productId) await purge(productId);
  await prisma.user.deleteMany({
    where: { id: { in: [...userIds, ...masterIds] } },
  });
  expect(await prisma.tenant.count()).toBe(tenantsBefore);
  expect(await prisma.invoice.count()).toBe(invoicesBefore);
  expect(await prisma.payment.count()).toBe(paymentsBefore);
  await prisma.$disconnect();
});

async function subscribe() {
  seq += 1;
  const holder = await prisma.user.create({
    data: {
      email: "titular" + seq + "-" + RUN + "@testuser.com",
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
  return { sub: result.subscription, charge: result.charge! };
}

const start = (subscriptionId: string, chargeId: string) =>
  startPayment(prisma, {
    subscriptionId,
    chargeId,
    provider,
    now: NOW,
    mode: "sandbox",
    backUrl: "https://app.test/flow/planos",
  });

const statusOf = async (id: string) =>
  (await prisma.saasSubscription.findUniqueOrThrow({ where: { id } })).status;

/** Simula o titular autorizando o cartão e o Mercado Pago debitando. */
function authorizeAndDebit(
  ref: string,
  amountReais: number,
  debitId: number,
  paymentStatus = "approved",
) {
  const pre = mp.preapprovals.get(ref)!;
  pre.status = "authorized";
  pre.debits.push({
    id: debitId,
    status: "processed",
    amount: amountReais,
    paymentId: debitId + 1000,
    paymentStatus,
    refunded: 0,
    createdAt: `2032-03-10T15:0${pre.debits.length}:00Z`,
  });
}

describe("assinatura recorrente no Mercado Pago (simulado)", () => {
  it("inicia: cria a assinatura pendente, grava o vínculo uma vez e devolve o link", async () => {
    const { sub, charge } = await subscribe();
    const started = await start(sub.id, charge.id);
    expect(started).toMatchObject({ outcome: "started", status: "pending" });
    expect(started.outcome === "started" && started.checkoutUrl).toMatch(
      /^https:\/\/mp\.test\/auth\/PRE/,
    );

    const row = await prisma.saasSubscription.findUniqueOrThrow({
      where: { id: sub.id },
    });
    expect(row.externalProvider).toBe("mercadopago");
    expect(row.externalSubscriptionId).toMatch(/^PRE/);
    expect(row.status).toBe("pending_payment");
    const attempt = await prisma.saasPaymentAttempt.findFirstOrThrow({
      where: { subscriptionId: sub.id },
    });
    expect(attempt.externalId).toBe(`pa:${row.externalSubscriptionId}:1`);

    // o vínculo não muda depois de gravado (banco)
    await expect(
      prisma.saasSubscription.update({
        where: { id: sub.id },
        data: { externalSubscriptionId: "OUTRA" },
      }),
    ).rejects.toThrow(/saas_subscription_external_immutable/);
    // repetir o início reaproveita a tentativa e não cria outra assinatura lá
    const antes = mp.preapprovals.size;
    await start(sub.id, charge.id);
    expect(mp.preapprovals.size).toBe(antes);
  });

  it("webhook assinado ativa a assinatura pela releitura; repetição é ignorada", async () => {
    const { sub, charge } = await subscribe();
    await start(sub.id, charge.id);
    const ref = (
      await prisma.saasSubscription.findUniqueOrThrow({ where: { id: sub.id } })
    ).externalSubscriptionId!;
    const debitId = 5000 + seq;
    authorizeAndDebit(ref, charge.amountCents / 100, debitId);

    const event = signed(
      String(debitId),
      "subscription_authorized_payment",
      `e${seq}a`,
    );
    const received = await receiveWebhook(prisma, {
      provider,
      ...event,
      now: NOW,
      mode: "sandbox",
    });
    expect(received).toMatchObject({ accepted: true, duplicate: false });
    if (!received.accepted) throw new Error("recusado");
    const summary = await processReceivedEvents(prisma, {
      provider,
      now: NOW,
      mode: "sandbox",
      onlyEventIds: [received.eventRowId!],
    });
    expect(summary.processed).toBe(1);
    expect(await statusOf(sub.id)).toBe("active");
    expect(
      (await prisma.saasCharge.findUniqueOrThrow({ where: { id: charge.id } }))
        .status,
    ).toBe("paid");

    const again = await receiveWebhook(prisma, {
      provider,
      ...event,
      now: NOW,
      mode: "sandbox",
    });
    expect(again).toMatchObject({ accepted: true, duplicate: true });
    // só uma cobrança paga e uma tentativa aprovada
    expect(
      await prisma.saasPaymentAttempt.count({
        where: { subscriptionId: sub.id, status: "approved" },
      }),
    ).toBe(1);
  });

  it("assinatura inválida, id forjado e evento velho são recusados e nada é gravado", async () => {
    const before = await prisma.saasWebhookEvent.count({
      where: { provider: "mercadopago" },
    });
    const ok = signed("777", "subscription_authorized_payment", "ex1");
    const forjado = {
      ...ok,
      rawBody: JSON.stringify({ id: "ex1", type: "x", data: { id: "888" } }),
    };
    const velho = signed(
      "777",
      "subscription_authorized_payment",
      "ex2",
      new Date(NOW.getTime() - 3_600_000),
    );
    for (const bad of [
      {
        rawBody: ok.rawBody,
        headers: { ...ok.headers, "x-signature": "ts=1,v1=00" },
      },
      forjado,
      velho,
    ]) {
      const result = await receiveWebhook(prisma, {
        provider,
        ...bad,
        now: NOW,
        mode: "sandbox",
      });
      expect(result.accepted).toBe(false);
    }
    expect(
      await prisma.saasWebhookEvent.count({
        where: { provider: "mercadopago" },
      }),
    ).toBe(before);
  });

  it("modo desligado não olha assinatura nem grava", async () => {
    const result = await receiveWebhook(prisma, {
      provider,
      ...signed("1", "subscription_preapproval", "eoff"),
      now: NOW,
      mode: "off",
    });
    expect(result).toEqual({ accepted: false, reason: "disabled" });
  });

  it("valor divergente do provedor não aprova e abre pendência de conciliação", async () => {
    const { sub, charge } = await subscribe();
    await start(sub.id, charge.id);
    const ref = (
      await prisma.saasSubscription.findUniqueOrThrow({ where: { id: sub.id } })
    ).externalSubscriptionId!;
    authorizeAndDebit(ref, 1, 6000 + seq); // R$ 1,00 contra R$ 30,00 cobrados

    const summary = await reconcileAttempts(prisma, {
      provider,
      now: NOW,
      mode: "sandbox",
    });
    expect(summary.failures).toEqual([]);
    expect(await statusOf(sub.id)).toBe("pending_payment");
    expect(
      await prisma.saasReconciliationItem.count({
        where: { subscriptionId: sub.id },
      }),
    ).toBeGreaterThan(0);
  });

  it("a conciliação periódica confirma o pagamento sem webhook", async () => {
    const { sub, charge } = await subscribe();
    await start(sub.id, charge.id);
    const ref = (
      await prisma.saasSubscription.findUniqueOrThrow({ where: { id: sub.id } })
    ).externalSubscriptionId!;
    authorizeAndDebit(ref, charge.amountCents / 100, 7000 + seq);
    await reconcileAttempts(prisma, { provider, now: NOW, mode: "sandbox" });
    expect(await statusOf(sub.id)).toBe("active");
  });

  it("nada da agência é tocado", async () => {
    expect(await prisma.invoice.count()).toBe(invoicesBefore);
    expect(await prisma.payment.count()).toBe(paymentsBefore);
  });
});

// ── Estorno (022.7) ───────────────────────────────────────────────────────

/** Assinatura paga pelo caminho completo (início, débito, conciliação). */
async function paid() {
  const { sub, charge } = await subscribe();
  await start(sub.id, charge.id);
  const row = await prisma.saasSubscription.findUniqueOrThrow({
    where: { id: sub.id },
  });
  authorizeAndDebit(
    row.externalSubscriptionId!,
    charge.amountCents / 100,
    9000 + seq,
  );
  await reconcileAttempts(prisma, { provider, now: NOW, mode: "sandbox" });
  expect(await statusOf(sub.id)).toBe("active");
  return {
    sub,
    charge,
    ref: row.externalSubscriptionId!,
    org: row.organizationId,
  };
}

const masterIds: string[] = [];
async function master(suffix: string) {
  const id = await createTestMasterAdmin(prisma, `${RUN}-${suffix}`);
  masterIds.push(id);
  return id;
}
let reqSeq = 0;
const holderOf = (org: string, userId = "u-holder") => ({
  kind: "holder" as const,
  userId,
  organizationId: org,
});
const ask = (
  p: Awaited<ReturnType<typeof paid>>,
  over: Partial<Parameters<typeof requestRefund>[1]> = {},
) =>
  requestRefund(prisma, {
    actor: holderOf(p.org),
    chargeId: p.charge.id,
    reason: "Quero desistir da assinatura",
    idempotencyKey: `idem-${(reqSeq += 1)}`,
    now: NOW,
    ...over,
  });

describe("estorno solicitado pelo titular e executado pelo Master (D4)", () => {
  it("dentro dos 7 dias: não pode ser negado; aprovado, executado e confirmado; assinatura cancelada no provedor", async () => {
    const p = await paid();
    const m = await master("a");
    const asked = await ask(p, { idempotencyKey: "fixa-1" });
    expect(asked).toMatchObject({ created: true, withinWithdrawal: true });
    // repetir o mesmo pedido devolve o mesmo, sem criar outro
    expect(await ask(p, { idempotencyKey: "fixa-1" })).toMatchObject({
      id: asked.id,
      created: false,
    });
    // outro pedido enquanto há um vivo é conflito
    await expect(ask(p)).rejects.toMatchObject({
      code: "IDEMPOTENCY_CONFLICT",
    });

    await expect(
      decideRefund(prisma, {
        requestId: asked.id,
        masterUserId: m,
        decision: "deny",
        note: "Tentativa de negar dentro da janela",
        now: NOW,
      }),
    ).rejects.toThrow(/não pode ser negado/);

    expect(
      await decideRefund(prisma, {
        requestId: asked.id,
        masterUserId: m,
        decision: "approve",
        note: "Direito de arrependimento (7 dias)",
        now: NOW,
      }),
    ).toEqual({ status: "approved" });

    const done = await executeRefund(prisma, {
      requestId: asked.id,
      masterUserId: m,
      provider,
      now: NOW,
    });
    expect(done).toEqual({
      outcome: "confirmed",
      confirmedCents: p.charge.amountCents,
    });
    expect(await statusOf(p.sub.id)).toBe("refunded");
    // a assinatura recorrente deixa de debitar no provedor
    expect(mp.preapprovals.get(p.ref)!.status).toBe("cancelled");

    // executar de novo não estorna duas vezes
    const calls = mp.refundCalls;
    expect(
      await executeRefund(prisma, {
        requestId: asked.id,
        masterUserId: m,
        provider,
        now: NOW,
      }),
    ).toMatchObject({ outcome: "confirmed" });
    expect(mp.refundCalls).toBe(calls);
    const row = await prisma.saasRefundRequest.findUniqueOrThrow({
      where: { id: asked.id },
    });
    expect(row).toMatchObject({
      status: "confirmed",
      decidedByUserId: m,
      requestedByKind: "holder",
    });
  });

  it("fora da janela é exceção manual: o Master pode negar, com justificativa gravada", async () => {
    const p = await paid();
    const m = await master("b");
    const later = new Date(NOW.getTime() + 10 * 24 * 3600 * 1000);
    const asked = await ask(p, { now: later });
    expect(asked.withinWithdrawal).toBe(false);
    expect(
      await decideRefund(prisma, {
        requestId: asked.id,
        masterUserId: m,
        decision: "deny",
        note: "Fora do prazo e sem falha do serviço",
        now: later,
      }),
    ).toEqual({ status: "denied" });
    expect(await statusOf(p.sub.id)).toBe("active");
    // negado libera um novo pedido
    expect((await ask(p, { now: later })).created).toBe(true);
  });

  it("só o Master humano com 2FA decide e executa; titular de outra organização não enxerga a cobrança", async () => {
    const p = await paid();
    const other = await paid();
    const asked = await ask(p);
    await expect(
      decideRefund(prisma, {
        requestId: asked.id,
        masterUserId: "nao-e-master",
        decision: "approve",
        note: "Tentativa sem permissão",
        now: NOW,
      }),
    ).rejects.toMatchObject({ code: expect.any(String) });
    await expect(
      requestRefund(prisma, {
        actor: holderOf(other.org),
        chargeId: p.charge.id,
        reason: "Cobrança de outra organização",
        idempotencyKey: "x-org",
        now: NOW,
      }),
    ).rejects.toMatchObject({ code: "CHARGE_NOT_FOUND" });
    expect(
      (
        await prisma.saasRefundRequest.findUniqueOrThrow({
          where: { id: asked.id },
        })
      ).status,
    ).toBe("requested");
  });

  it("falha do provedor deixa o pedido em failed e a repetição conclui sem estornar duas vezes", async () => {
    const p = await paid();
    const m = await master("c");
    const asked = await ask(p);
    await decideRefund(prisma, {
      requestId: asked.id,
      masterUserId: m,
      decision: "approve",
      note: "Aprovado para o teste de falha",
      now: NOW,
    });
    mp.failRefunds = true;
    expect(
      await executeRefund(prisma, {
        requestId: asked.id,
        masterUserId: m,
        provider,
        now: NOW,
      }),
    ).toMatchObject({ outcome: "failed" });
    expect(await statusOf(p.sub.id)).toBe("active");
    mp.failRefunds = false;
    expect(
      await executeRefund(prisma, {
        requestId: asked.id,
        masterUserId: m,
        provider,
        now: NOW,
      }),
    ).toMatchObject({ outcome: "confirmed" });
    expect(await statusOf(p.sub.id)).toBe("refunded");
  });

  it("execução sem aprovação é recusada", async () => {
    const p = await paid();
    const m = await master("d");
    const asked = await ask(p);
    await expect(
      executeRefund(prisma, {
        requestId: asked.id,
        masterUserId: m,
        provider,
        now: NOW,
      }),
    ).rejects.toThrow(/aprovado/);
  });

  it("o pedido não é apagado nem muda de dono (banco)", async () => {
    const p = await paid();
    const asked = await ask(p);
    await expect(
      prisma.saasRefundRequest.delete({ where: { id: asked.id } }),
    ).rejects.toThrow(/saas_refund_request_immutable/);
    await expect(
      prisma.saasRefundRequest.update({
        where: { id: asked.id },
        data: { amountCents: 1 },
      }),
    ).rejects.toThrow(/saas_refund_request_identity/);
  });
});

describe("livro financeiro real do SaaS (022.9)", () => {
  it("separa recebido, estornado e pendências, sem dado pessoal e sem tocar na agência", async () => {
    const before = await loadSaasLedger(prisma, NOW, "sandbox");
    const p = await paid();
    const m = await master("ledger");
    const asked = await ask(p);
    await decideRefund(prisma, {
      requestId: asked.id,
      masterUserId: m,
      decision: "approve",
      note: "Aprovado para o teste do livro",
      now: NOW,
    });
    await executeRefund(prisma, {
      requestId: asked.id,
      masterUserId: m,
      provider,
      now: NOW,
    });
    const after = await loadSaasLedger(
      prisma,
      new Date(NOW.getTime() + 60_000),
      "sandbox",
    );
    expect(after.mode).toBe("sandbox");
    expect(after.collectedCents - before.collectedCents).toBe(
      p.charge.amountCents,
    );
    expect(after.refundedCents - before.refundedCents).toBe(
      p.charge.amountCents,
    );
    expect(after.netCents).toBe(after.collectedCents - after.refundedCents);
    expect(after.paidCharges).toBe(before.paidCharges + 1);
    expect(JSON.stringify(after)).not.toMatch(/@testuser|token|segredo/i);
    expect(await prisma.invoice.count()).toBe(invoicesBefore);
    expect(await prisma.payment.count()).toBe(paymentsBefore);
  });
});

// ---------------------------------------------------------------------------
// Feature-033.A3/A4 — Pix e débito avulsos, troca de forma, estorno
// ---------------------------------------------------------------------------

import { listOrganizationBilling, refundChargeAsMaster } from "./admin-billing";
import { switchPaymentMethod } from "./self-service";

const startAs = (
  subscriptionId: string,
  chargeId: string,
  method: "credit_card" | "debit_card" | "pix",
) =>
  startPayment(prisma, {
    subscriptionId,
    chargeId,
    provider,
    now: NOW,
    mode: "sandbox",
    method,
    backUrl: "https://app.test/conta/plano",
  });

const attemptsOf = (subscriptionId: string) =>
  prisma.saasPaymentAttempt.findMany({
    where: { subscriptionId },
    orderBy: { createdAt: "asc" },
  });

/** Entrega o evento `payment` assinado e o processa, como o webhook real. */
async function deliverPayment(paymentId: number, eventKey: string) {
  const received = await receiveWebhook(prisma, {
    provider,
    ...signed(String(paymentId), "payment", eventKey),
    now: NOW,
    mode: "sandbox",
  });
  if (!received.accepted) throw new Error("recusado");
  if (received.duplicate) return { received, summary: null };
  const summary = await processReceivedEvents(prisma, {
    provider,
    now: NOW,
    mode: "sandbox",
    onlyEventIds: [received.eventRowId!],
  });
  return { received, summary };
}

const lastPaymentOf = (reference: string) =>
  [...mp.payments.values()].filter((x) => x.reference === reference).at(-1)!;

describe("Pix avulso (033.A3/A4)", () => {
  it("inicia sem criar assinatura recorrente e guarda QR, copia-e-cola e validade", async () => {
    mp.reset();
    const { sub, charge } = await subscribe();
    const out = await startAs(sub.id, charge.id, "pix");
    expect(out).toMatchObject({ outcome: "started", method: "pix" });
    expect(mp.preapprovals.size).toBe(0);
    expect(mp.payCalls[0]).toMatchObject({
      payment_method_id: "pix",
      transaction_amount: charge.amountCents / 100,
    });
    const [attempt] = await attemptsOf(sub.id);
    expect(attempt).toMatchObject({
      paymentMethod: "pix",
      status: "pending",
      amountCents: charge.amountCents,
    });
    expect(attempt!.externalId).toMatch(/^ref:lfp_[0-9a-f]{36}$/);
    expect(attempt!.pixQrCode).toMatch(/^PIX-/);
    expect(attempt!.pixQrCodeBase64).toMatch(/^B64-/);
    expect(attempt!.expiresAt).toBeInstanceOf(Date);
    const row = await prisma.saasSubscription.findUniqueOrThrow({
      where: { id: sub.id },
    });
    expect(row.externalSubscriptionId).toBeNull();
    expect(row.status).toBe("pending_payment");
  });

  it("repetir o pedido não gera outro Pix (idempotente)", async () => {
    mp.reset();
    const { sub, charge } = await subscribe();
    await startAs(sub.id, charge.id, "pix");
    await startAs(sub.id, charge.id, "pix");
    expect(mp.payCalls).toHaveLength(1);
    expect(await attemptsOf(sub.id)).toHaveLength(1);
  });

  it("pagamento aprovado: webhook ativa, marca a cobrança paga e registra o evento; duplicado é ignorado", async () => {
    mp.reset();
    const { sub, charge } = await subscribe();
    await startAs(sub.id, charge.id, "pix");
    const [attempt] = await attemptsOf(sub.id);
    const reference = attempt!.externalId!.slice(4);
    lastPaymentOf(reference).status = "approved";
    const paymentId = lastPaymentOf(reference).id;

    const first = await deliverPayment(paymentId, `p${seq}a`);
    expect(first.summary?.processed).toBe(1);
    expect(await statusOf(sub.id)).toBe("active");
    expect(
      (await prisma.saasCharge.findUniqueOrThrow({ where: { id: charge.id } }))
        .status,
    ).toBe("paid");
    expect(
      (
        await prisma.saasPaymentAttempt.findUniqueOrThrow({
          where: { id: attempt!.id },
        })
      ).status,
    ).toBe("approved");
    expect(
      await prisma.saasBillingEvent.count({
        where: { subscriptionId: sub.id, chargeId: charge.id },
      }),
    ).toBeGreaterThan(0);

    const again = await deliverPayment(paymentId, `p${seq}a`);
    expect(again.received).toMatchObject({ accepted: true, duplicate: true });
    // O mesmo pagamento em outro evento não aplica duas vezes.
    await deliverPayment(paymentId, `p${seq}b`);
    expect(
      await prisma.saasPaymentAttempt.count({
        where: { subscriptionId: sub.id, status: "approved" },
      }),
    ).toBe(1);
  });

  it("pagamento recusado não ativa; o titular gera um Pix novo", async () => {
    mp.reset();
    const { sub, charge } = await subscribe();
    await startAs(sub.id, charge.id, "pix");
    const [first] = await attemptsOf(sub.id);
    const reference = first!.externalId!.slice(4);
    lastPaymentOf(reference).status = "rejected";
    await deliverPayment(lastPaymentOf(reference).id, `r${seq}a`);
    expect(await statusOf(sub.id)).toBe("pending_payment");
    expect(
      (
        await prisma.saasPaymentAttempt.findUniqueOrThrow({
          where: { id: first!.id },
        })
      ).status,
    ).toBe("rejected");

    await startAs(sub.id, charge.id, "pix");
    const attempts = await attemptsOf(sub.id);
    expect(attempts).toHaveLength(2);
    expect(attempts[1]!.externalId).not.toBe(attempts[0]!.externalId);
    expect(attempts[1]!.status).toBe("pending");
  });

  it("valor divergente do provedor não ativa e abre pendência", async () => {
    mp.reset();
    const { sub, charge } = await subscribe();
    await startAs(sub.id, charge.id, "pix");
    const [attempt] = await attemptsOf(sub.id);
    const row = lastPaymentOf(attempt!.externalId!.slice(4));
    row.status = "approved";
    row.amount = 1; // R$ 1,00 em vez do valor da cobrança
    await deliverPayment(row.id, `m${seq}a`);
    expect(await statusOf(sub.id)).toBe("pending_payment");
    expect(
      await prisma.saasReconciliationItem.count({
        where: { subscriptionId: sub.id, kind: "amount_mismatch" },
      }),
    ).toBe(1);
  });

  it("evento de pagamento que não é nosso é ignorado sem pendência", async () => {
    mp.reset();
    const { sub } = await subscribe();
    mp.payments.set(9001, {
      id: 9001,
      status: "approved",
      amount: 5,
      reference: "ckjx3k2m1000008l4abcd1234",
      refunded: 0,
      createdAt: NOW.toISOString(),
    });
    const out = await deliverPayment(9001, `x${seq}a`);
    expect(out.summary?.ignored).toBe(1);
    expect(await statusOf(sub.id)).toBe("pending_payment");
  });

  it("estorno pelo Mercado Pago (refunded) atualiza a cobrança e o direito", async () => {
    mp.reset();
    const { sub, charge } = await subscribe();
    await startAs(sub.id, charge.id, "pix");
    const [attempt] = await attemptsOf(sub.id);
    const row = lastPaymentOf(attempt!.externalId!.slice(4));
    row.status = "approved";
    await deliverPayment(row.id, `f${seq}a`);
    expect(await statusOf(sub.id)).toBe("active");

    row.status = "refunded";
    row.refunded = row.amount;
    await deliverPayment(row.id, `f${seq}b`);
    expect(await statusOf(sub.id)).toBe("refunded");
    expect(
      (await prisma.saasCharge.findUniqueOrThrow({ where: { id: charge.id } }))
        .status,
    ).toBe("refunded");
    expect(
      (
        await prisma.saasPaymentAttempt.findUniqueOrThrow({
          where: { id: attempt!.id },
        })
      ).status,
    ).toBe("refunded");
  });

  it("chargeback atualiza a cobrança e abre revisão humana", async () => {
    mp.reset();
    const { sub, charge } = await subscribe();
    await startAs(sub.id, charge.id, "pix");
    const [attempt] = await attemptsOf(sub.id);
    const row = lastPaymentOf(attempt!.externalId!.slice(4));
    row.status = "approved";
    await deliverPayment(row.id, `c${seq}a`);
    row.status = "charged_back";
    await deliverPayment(row.id, `c${seq}b`);
    expect(
      (await prisma.saasCharge.findUniqueOrThrow({ where: { id: charge.id } }))
        .status,
    ).toBe("charged_back");
    expect(
      await prisma.saasReconciliationItem.count({
        where: { subscriptionId: sub.id, kind: "chargeback_review" },
      }),
    ).toBe(1);
  });
});

describe("débito avulso (033.A3)", () => {
  it("cria o link do Checkout Pro só com débito (sem boleto) e guarda o link", async () => {
    mp.reset();
    const { sub, charge } = await subscribe();
    const out = await startAs(sub.id, charge.id, "debit_card");
    expect(out).toMatchObject({ outcome: "started", method: "debit_card" });
    if (out.outcome !== "started") return;
    expect(out.checkoutUrl).toContain("mercadopago.com.br");
    const excluded = (
      mp.preferences[0]!.body.payment_methods as {
        excluded_payment_types: { id: string }[];
      }
    ).excluded_payment_types.map((t) => t.id);
    expect(excluded).toContain("ticket");
    expect(excluded).toContain("credit_card");
    expect(excluded).not.toContain("debit_card");
    const [attempt] = await attemptsOf(sub.id);
    expect(attempt).toMatchObject({
      paymentMethod: "debit_card",
      status: "pending",
    });
    expect(attempt!.checkoutUrl).toContain("pref_id=");
    expect(attempt!.externalId).toMatch(/^ref:lfd_/);
  });

  it("recusa de uma tentativa do cartão não encerra: o cliente tenta de novo e a aprovação vale", async () => {
    mp.reset();
    const { sub, charge } = await subscribe();
    await startAs(sub.id, charge.id, "debit_card");
    const [attempt] = await attemptsOf(sub.id);
    const reference = attempt!.externalId!.slice(4);
    // o cliente erra a senha: pagamento recusado no mesmo link
    mp.payments.set(8001, {
      id: 8001,
      status: "rejected",
      amount: charge.amountCents / 100,
      reference,
      refunded: 0,
      createdAt: new Date(NOW.getTime() + 1).toISOString(),
    });
    await deliverPayment(8001, `d${seq}a`);
    expect(
      (
        await prisma.saasPaymentAttempt.findUniqueOrThrow({
          where: { id: attempt!.id },
        })
      ).status,
    ).toBe("pending");
    expect(await statusOf(sub.id)).toBe("pending_payment");
    // segunda tentativa aprovada
    mp.payments.set(8002, {
      id: 8002,
      status: "approved",
      amount: charge.amountCents / 100,
      reference,
      refunded: 0,
      createdAt: new Date(NOW.getTime() + 2).toISOString(),
    });
    await deliverPayment(8002, `d${seq}b`);
    expect(await statusOf(sub.id)).toBe("active");
  });
});

describe("troca de forma de pagamento (033, decisão 4)", () => {
  const holderOf = async (subscriptionId: string) => {
    const row = await prisma.saasSubscription.findUniqueOrThrow({
      where: { id: subscriptionId },
    });
    return {
      userId: row.holderUserId,
      organizationId: row.organizationId,
      organizationName: "Org",
      scope: AuthorizedOrganizationScope.fromLoadedRow({
        id: row.organizationId,
      }),
    };
  };

  it("cartão → Pix: cancela a assinatura recorrente no Mercado Pago, solta o vínculo e registra o evento", async () => {
    mp.reset();
    const { sub, charge } = await subscribe();
    await startAs(sub.id, charge.id, "credit_card");
    const before = await prisma.saasSubscription.findUniqueOrThrow({
      where: { id: sub.id },
    });
    const ref = before.externalSubscriptionId!;
    expect(mp.preapprovals.get(ref)!.status).toBe("pending");

    await switchPaymentMethod(
      await holderOf(sub.id),
      sub.id,
      "pix",
      provider,
      NOW,
    );
    expect(mp.preapprovals.get(ref)!.status).toBe("cancelled");
    const after = await prisma.saasSubscription.findUniqueOrThrow({
      where: { id: sub.id },
    });
    expect(after).toMatchObject({
      paymentMethod: "pix",
      externalSubscriptionId: null,
      externalProvider: null,
    });
    const event = await prisma.saasBillingEvent.findFirstOrThrow({
      where: { subscriptionId: sub.id, type: "payment_method_changed" },
    });
    expect(event.safeFields).toMatchObject({
      from: "credit_card",
      to: "pix",
      providerSubscriptionCancelled: true,
    });
    // repetir a troca para a mesma forma não faz nada
    await switchPaymentMethod(
      await holderOf(sub.id),
      sub.id,
      "pix",
      provider,
      NOW,
    );
    expect(
      await prisma.saasBillingEvent.count({
        where: { subscriptionId: sub.id, type: "payment_method_changed" },
      }),
    ).toBe(1);
  });

  it("se o Mercado Pago não cancelar a assinatura, nada muda (não cobra em dobro)", async () => {
    mp.reset();
    const { sub, charge } = await subscribe();
    await startAs(sub.id, charge.id, "credit_card");
    const failing = new MercadoPagoSaasProvider({
      accessToken: "t",
      webhookSecret: SECRET,
      skipTestAccountCheck: true,
      fetchFn: async () => ({ ok: false, status: 500, json: async () => ({}) }),
    });
    await expect(
      switchPaymentMethod(await holderOf(sub.id), sub.id, "pix", failing, NOW),
    ).rejects.toMatchObject({ code: "PROVIDER_ERROR" });
    const row = await prisma.saasSubscription.findUniqueOrThrow({
      where: { id: sub.id },
    });
    expect(row.paymentMethod).toBe("credit_card");
    expect(row.externalSubscriptionId).not.toBeNull();
  });

  it("Pix → cartão com Pix em aberto: o Pix é cancelado e a nova assinatura nasce já para a cobrança vigente", async () => {
    mp.reset();
    const { sub, charge } = await subscribe();
    await startAs(sub.id, charge.id, "pix");
    const pix = (await attemptsOf(sub.id))[0]!;
    await switchPaymentMethod(
      await holderOf(sub.id),
      sub.id,
      "credit_card",
      provider,
      NOW,
    );
    const out = await startAs(sub.id, charge.id, "credit_card");
    expect(out).toMatchObject({ outcome: "started", method: "credit_card" });
    const attempts = await attemptsOf(sub.id);
    expect(attempts).toHaveLength(2);
    expect(attempts[0]).toMatchObject({
      id: pix.id,
      status: "cancelled",
      failureCode: "method_changed",
    });
    expect(attempts[1]!.externalId).toMatch(/^pa:PRE\d+ABCD:1$/);
    // o Pix aberto foi cancelado também no Mercado Pago
    expect(mp.cancelledPayments).toHaveLength(1);
    // a assinatura nova é a primeira do cartão: sem cobrança em dobro
    expect(mp.preapprovals.size).toBe(1);
  });

  it("pagamento tardio do Pix já cancelado vira pendência, nunca é ignorado", async () => {
    mp.reset();
    const { sub, charge } = await subscribe();
    await startAs(sub.id, charge.id, "pix");
    const old = (await attemptsOf(sub.id))[0]!;
    await startAs(sub.id, charge.id, "debit_card"); // troca: o Pix é cancelado
    const row = lastPaymentOf(old.externalId!.slice(4));
    row.status = "approved"; // o dinheiro entrou mesmo assim
    await deliverPayment(row.id, `t${seq}a`);
    expect(
      await prisma.saasReconciliationItem.count({
        where: { subscriptionId: sub.id, kind: "payment_not_applied" },
      }),
    ).toBe(1);
    expect(await statusOf(sub.id)).toBe("pending_payment");
  });
});

describe("Gestão SaaS: cobranças do cliente e botão Estornar (033.A7/A9)", () => {
  async function paidPix() {
    mp.reset();
    const { sub, charge } = await subscribe();
    // Como o checkout faz: a forma escolhida fica gravada na assinatura.
    await prisma.saasSubscription.update({
      where: { id: sub.id },
      data: { paymentMethod: "pix" },
    });
    await startAs(sub.id, charge.id, "pix");
    const [attempt] = await attemptsOf(sub.id);
    const row = lastPaymentOf(attempt!.externalId!.slice(4));
    row.status = "approved";
    await deliverPayment(row.id, `g${seq}a`);
    expect(await statusOf(sub.id)).toBe("active");
    return { sub, charge, payment: row };
  }
  const orgOf = async (subscriptionId: string) =>
    (
      await prisma.saasSubscription.findUniqueOrThrow({
        where: { id: subscriptionId },
      })
    ).organizationId;

  it("lista assinatura, cobranças (status, valor, vencimento, forma) e eventos, sem dado pessoal", async () => {
    const { sub, charge } = await paidPix();
    const out = await listOrganizationBilling(prisma, await orgOf(sub.id));
    expect(out.subscriptions).toHaveLength(1);
    const [row] = out.subscriptions;
    expect(row).toMatchObject({
      id: sub.id,
      productKey: "erp_juridico",
      status: "active",
      paymentMethod: "pix",
    });
    expect(row!.charges[0]).toMatchObject({
      id: charge.id,
      status: "paid",
      amountCents: charge.amountCents,
      paymentMethod: "pix",
      attemptStatus: "approved",
    });
    expect(row!.charges[0]!.dueAt).toMatch(/^\d{4}-/);
    expect(row!.events.length).toBeGreaterThan(0);
    expect(JSON.stringify(out)).not.toMatch(/@testuser\.com|idempotency|lfp_/);
  });

  it("organização inexistente é erro", async () => {
    await expect(
      listOrganizationBilling(prisma, "org-que-nao-existe"),
    ).rejects.toMatchObject({ code: "SUBSCRIPTION_NOT_FOUND" });
  });

  it("Estornar: pede, aprova e executa; cobrança e direito atualizam; repetir não estorna de novo", async () => {
    const { sub, charge, payment } = await paidPix();
    const organizationId = await orgOf(sub.id);
    const m = await master("g1");
    const call = () =>
      refundChargeAsMaster(prisma, {
        organizationId,
        chargeId: charge.id,
        reason: "Compra de teste interno, estorno combinado",
        idempotencyKey: "estorno-teste-1",
        masterUserId: m,
        provider,
        now: NOW,
      });
    const first = await call();
    expect(first.outcome).toBe("confirmed");
    expect(payment.status).toBe("refunded");
    expect(
      (await prisma.saasCharge.findUniqueOrThrow({ where: { id: charge.id } }))
        .status,
    ).toBe("refunded");
    expect(await statusOf(sub.id)).toBe("refunded");
    const calls = mp.refundCalls;
    const again = await call();
    expect(again).toMatchObject({
      outcome: "confirmed",
      requestId: first.requestId,
    });
    expect(mp.refundCalls).toBe(calls);
    // trilha: pedido do Master + evento da cobrança
    const request = await prisma.saasRefundRequest.findUniqueOrThrow({
      where: { id: first.requestId },
    });
    expect(request).toMatchObject({
      status: "confirmed",
      requestedByKind: "master",
    });
    expect(
      await prisma.saasBillingEvent.count({
        where: { chargeId: charge.id, type: "master_refund_requested" },
      }),
    ).toBe(1);
  });

  it("cobrança de outra organização some; motivo curto é recusado; cobrança aberta não estorna", async () => {
    const { charge } = await paidPix();
    const m = await master("g2");
    const other = await subscribe();
    const base = {
      masterUserId: m,
      provider,
      now: NOW,
      idempotencyKey: "estorno-teste-2",
    };
    await expect(
      refundChargeAsMaster(prisma, {
        ...base,
        organizationId: await orgOf(other.sub.id),
        chargeId: charge.id,
        reason: "Compra de teste interno, estorno combinado",
      }),
    ).rejects.toMatchObject({ code: "CHARGE_NOT_FOUND" });
    await expect(
      refundChargeAsMaster(prisma, {
        ...base,
        organizationId: await orgOf(other.sub.id),
        chargeId: other.charge.id,
        reason: "curto",
      }),
    ).rejects.toBeTruthy();
    await expect(
      refundChargeAsMaster(prisma, {
        ...base,
        organizationId: await orgOf(other.sub.id),
        chargeId: other.charge.id,
        reason: "Compra de teste interno, estorno combinado",
      }),
    ).rejects.toMatchObject({ code: "CHARGE_NOT_OPEN" });
  });
});

// ── Bug-030: notificação do SaaS chegando pela rota da AGÊNCIA ───────────────
//
// SaaS e agência dividem a aplicação do MP; o painel só notifica
// /api/pagamentos/webhook. A rota da agência autentica a notificação e chama
// `forwardMercadoPagoNotification`, que grava e processa com a mesma lógica (e
// a mesma chave) da rota do SaaS.

/** O que a rota da agência entrega depois de verificar a assinatura. */
const viaAgencia = (dataId: string, type: string, eventId: string) => {
  const body = { id: eventId, type, data: { id: dataId } };
  return forwardMercadoPagoNotification(prisma, {
    provider,
    type,
    dataId,
    body,
    rawBody: JSON.stringify(body),
    signature: { ts: String(NOW.getTime()), at: NOW },
    now: NOW,
    mode: "sandbox",
  });
};

describe("Bug-030 — notificação do SaaS pela rota da agência", () => {
  it("Pix do SaaS pela rota da agência ativa a assinatura", async () => {
    mp.reset();
    const { sub, charge } = await subscribe();
    await startAs(sub.id, charge.id, "pix");
    const [attempt] = await attemptsOf(sub.id);
    const row = lastPaymentOf(attempt!.externalId!.slice(4));
    row.status = "approved";

    const out = await viaAgencia(String(row.id), "payment", `ag${seq}a`);
    expect(out).toEqual({ kind: "saas", ok: true, duplicate: false });
    expect(await statusOf(sub.id)).toBe("active");
    expect(
      (await prisma.saasCharge.findUniqueOrThrow({ where: { id: charge.id } }))
        .status,
    ).toBe("paid");
    expect(
      await prisma.saasWebhookEvent.count({
        where: { provider: "mercadopago", eventId: `ag${seq}a` },
      }),
    ).toBe(1);
  });

  it("a mesma notificação pelas duas rotas processa uma vez", async () => {
    mp.reset();
    const { sub, charge } = await subscribe();
    await startAs(sub.id, charge.id, "pix");
    const [attempt] = await attemptsOf(sub.id);
    const row = lastPaymentOf(attempt!.externalId!.slice(4));
    row.status = "approved";
    const eventId = `dup${seq}`;

    const agencia = await viaAgencia(String(row.id), "payment", eventId);
    expect(agencia).toMatchObject({ kind: "saas", duplicate: false });
    // a mesma notificação (mesmo id do MP) chega também pela rota do SaaS
    const saas = await deliverPayment(row.id, eventId);
    expect(saas.received).toMatchObject({ accepted: true, duplicate: true });
    // e de novo pela agência
    expect(await viaAgencia(String(row.id), "payment", eventId)).toEqual({
      kind: "saas",
      ok: true,
      duplicate: true,
    });
    expect(
      await prisma.saasWebhookEvent.count({
        where: { provider: "mercadopago", eventId },
      }),
    ).toBe(1);
    expect(
      await prisma.saasPaymentAttempt.count({
        where: { subscriptionId: sub.id, status: "approved" },
      }),
    ).toBe(1);
  });

  it("estorno do SaaS pela rota da agência atualiza a cobrança", async () => {
    mp.reset();
    const { sub, charge } = await subscribe();
    await startAs(sub.id, charge.id, "pix");
    const [attempt] = await attemptsOf(sub.id);
    const row = lastPaymentOf(attempt!.externalId!.slice(4));
    row.status = "approved";
    await viaAgencia(String(row.id), "payment", `rf${seq}a`);
    row.status = "refunded";
    row.refunded = row.amount;
    await viaAgencia(String(row.id), "payment", `rf${seq}b`);
    expect(
      (await prisma.saasCharge.findUniqueOrThrow({ where: { id: charge.id } }))
        .status,
    ).toBe("refunded");
  });

  it("contestação (chargeback) do SaaS pela rota da agência atualiza a cobrança", async () => {
    mp.reset();
    const { sub, charge } = await subscribe();
    await startAs(sub.id, charge.id, "pix");
    const [attempt] = await attemptsOf(sub.id);
    const row = lastPaymentOf(attempt!.externalId!.slice(4));
    row.status = "approved";
    await viaAgencia(String(row.id), "payment", `cb${seq}a`);
    row.status = "charged_back";
    mp.chargebacks.set(`CB${seq}`, [row.id]);
    const out = await viaAgencia(`CB${seq}`, "chargebacks", `cb${seq}b`);
    expect(out).toMatchObject({ kind: "saas", ok: true });
    expect(
      (await prisma.saasCharge.findUniqueOrThrow({ where: { id: charge.id } }))
        .status,
    ).toBe("charged_back");
  });

  it("preapproval do SaaS pela rota da agência ativa a assinatura", async () => {
    mp.reset();
    const { sub, charge } = await subscribe();
    await start(sub.id, charge.id);
    const ref = (
      await prisma.saasSubscription.findUniqueOrThrow({ where: { id: sub.id } })
    ).externalSubscriptionId!;
    authorizeAndDebit(ref, charge.amountCents / 100, 8000 + seq);
    const out = await viaAgencia(ref, "subscription_preapproval", `pre${seq}`);
    expect(out).toMatchObject({ kind: "saas", ok: true });
    expect(await statusOf(sub.id)).toBe("active");
  });

  it("pagamento que não é do SaaS (order da agência) segue para a agência, sem gravar evento", async () => {
    mp.reset();
    const before = await prisma.saasWebhookEvent.count({
      where: { provider: "mercadopago" },
    });
    // id que o MP desconhece na API de Payments (é uma order da agência)
    expect(await viaAgencia("ORD01ABCDEF", "payment", `ord${seq}`)).toEqual({
      kind: "not_saas",
    });
    expect(
      await prisma.saasWebhookEvent.count({
        where: { provider: "mercadopago" },
      }),
    ).toBe(before);
  });

  it("modo desligado: nada é repassado", async () => {
    const body = { id: "x", type: "payment", data: { id: "1" } };
    expect(
      await forwardMercadoPagoNotification(prisma, {
        provider,
        type: "payment",
        dataId: "1",
        body,
        rawBody: JSON.stringify(body),
        signature: { ts: String(NOW.getTime()), at: NOW },
        now: NOW,
        mode: "off",
      }),
    ).toEqual({ kind: "not_saas" });
  });
});

// ── Feature-035: avisos de negócio à equipe da agência ───────────────────────

describe("Feature-035 — varredura de avisos da cobrança SaaS", () => {
  const AG = `t035f-${Date.now().toString(36)}`;
  let dono = "";

  beforeAll(async () => {
    await prisma.tenant.create({
      data: { id: AG, slug: AG, name: "Agência 035", active: true },
    });
    dono = (
      await prisma.user.create({
        data: {
          email: `dono-035-${AG}@exemplo.test`,
          password: "x",
          name: "Dono 035",
          role: "admin",
          kind: "HUMAN",
        },
        select: { id: true },
      })
    ).id;
    await prisma.tenantMembership.create({
      data: { tenantId: AG, userId: dono, role: "owner", active: true },
    });
  });
  beforeEach(() => {
    vi.stubEnv("DEFAULT_TENANT_ID", AG);
  });
  afterEach(() => {
    vi.unstubAllEnvs();
  });
  afterAll(async () => {
    await prisma.notification.deleteMany({ where: { tenantId: AG } });
    await prisma.userNotificationPreference.deleteMany({
      where: { tenantId: AG },
    });
    await prisma.tenantMembership.deleteMany({ where: { tenantId: AG } });
    await prisma.user.deleteMany({ where: { id: dono } });
    await prisma.tenant.deleteMany({ where: { id: AG } });
  });

  const avisos = (type: string) =>
    prisma.notification.findMany({
      where: { tenantId: AG, userId: dono, type },
    });
  const varrer = (subscriptionId: string) =>
    runSaasBusinessNotices(prisma, { subscriptionId, now: new Date() });

  it("pago: um aviso por cobrança, mesmo com webhook repetido e varredura repetida", async () => {
    mp.reset();
    const { sub, charge } = await subscribe();
    await startAs(sub.id, charge.id, "pix");
    const [attempt] = await attemptsOf(sub.id);
    const row = lastPaymentOf(attempt!.externalId!.slice(4));
    row.status = "approved";
    await deliverPayment(row.id, `n${seq}a`);
    await deliverPayment(row.id, `n${seq}a`);
    await varrer(sub.id);
    await varrer(sub.id);
    const pagos = (await avisos("saas.subscription_paid")).filter((n) =>
      n.dedupKey!.includes(charge.id),
    );
    expect(pagos).toHaveLength(1);
    expect(pagos[0]!.message).toMatch(/· R\$/);
    expect(pagos[0]!.metadata).toMatchObject({ severity: "info" });
  });

  it("Pix aberto: nada por padrão; ligado, um só aviso por cobrança", async () => {
    mp.reset();
    const { sub, charge } = await subscribe();
    await startAs(sub.id, charge.id, "pix");
    await varrer(sub.id);
    expect(await avisos("saas.pix_pending")).toHaveLength(0);
    await setNotificationPreference(AG, dono, "saas.pix_pending", true);
    await varrer(sub.id);
    await varrer(sub.id);
    expect(
      (await avisos("saas.pix_pending")).filter((n) =>
        n.dedupKey!.includes(charge.id),
      ),
    ).toHaveLength(1);
    await setNotificationPreference(AG, dono, "saas.pix_pending", false);
  });

  it("recusa vira payment_failed; troca de forma de pagamento não", async () => {
    mp.reset();
    const { sub, charge } = await subscribe();
    await startAs(sub.id, charge.id, "pix");
    const [first] = await attemptsOf(sub.id);
    // trocar Pix → cartão cancela o Pix com method_changed: não é falha
    await startAs(sub.id, charge.id, "credit_card");
    await varrer(sub.id);
    expect(
      (await avisos("saas.payment_failed")).filter((n) =>
        n.dedupKey!.includes(first!.id),
      ),
    ).toHaveLength(0);

    mp.reset();
    const other = await subscribe();
    await startAs(other.sub.id, other.charge.id, "pix");
    const [attempt] = await attemptsOf(other.sub.id);
    lastPaymentOf(attempt!.externalId!.slice(4)).status = "rejected";
    await deliverPayment(
      lastPaymentOf(attempt!.externalId!.slice(4)).id,
      `rj${seq}`,
    );
    await varrer(other.sub.id);
    await varrer(other.sub.id);
    const falhas = (await avisos("saas.payment_failed")).filter((n) =>
      n.dedupKey!.includes(attempt!.id),
    );
    expect(falhas).toHaveLength(1);
    expect(falhas[0]!.metadata).toMatchObject({ severity: "aviso" });
  });

  it("estorno efetivado encerra a assinatura e vira subscription_cancelled (alto)", async () => {
    mp.reset();
    const { sub, charge } = await subscribe();
    await startAs(sub.id, charge.id, "pix");
    const [attempt] = await attemptsOf(sub.id);
    const row = lastPaymentOf(attempt!.externalId!.slice(4));
    row.status = "approved";
    await deliverPayment(row.id, `x${seq}a`);
    row.status = "refunded";
    row.refunded = row.amount;
    await deliverPayment(row.id, `x${seq}b`);
    await varrer(sub.id);
    const encerradas = (await avisos("saas.subscription_cancelled")).filter(
      (n) => n.dedupKey!.includes(sub.id),
    );
    expect(encerradas).toHaveLength(1);
    expect(encerradas[0]!.message).toMatch(/encerrada por estorno/);
    expect(encerradas[0]!.metadata).toMatchObject({ severity: "alto" });
  });
});
