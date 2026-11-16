import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  MercadoPagoSaasProvider,
  SAAS_ONLY_TOPICS,
  attemptExternalId,
  mercadoPagoNotificationEvent,
  mercadoPagoSignatureTs,
  parseAttemptExternalId,
} from "./mercadopago";
import type { CreateProviderChargeInput } from "./types";

type Call = {
  method: string;
  url: string;
  body?: unknown;
  headers: Record<string, string>;
};

/** HTTP simulado: rotas por "MÉTODO caminho"; nenhuma chamada sai da máquina. */
function http(routes: Record<string, unknown | ((call: Call) => unknown)>) {
  const calls: Call[] = [];
  const fetchFn = async (
    url: string,
    init: { method: string; headers: Record<string, string>; body?: string },
  ) => {
    const path = url.replace("https://api.mercadopago.com", "");
    const call: Call = {
      method: init.method,
      url: path,
      body: init.body ? JSON.parse(init.body) : undefined,
      headers: init.headers,
    };
    calls.push(call);
    const route = routes[`${init.method} ${path}`];
    if (route === undefined)
      return { ok: false, status: 404, json: async () => ({}) };
    const value = typeof route === "function" ? route(call) : route;
    return { ok: true, status: 200, json: async () => value };
  };
  return { calls, fetchFn };
}

const TEST_USER = { "GET /users/me": { email: "test_user_1@testuser.com" } };
const input = (
  over: Partial<CreateProviderChargeInput> = {},
): CreateProviderChargeInput => ({
  chargeId: "ch1",
  amountCents: 7900,
  currency: "BRL",
  description: "Assinatura Plus",
  idempotencyKey: "idem-1",
  expiresAt: new Date("2026-12-01T00:00:00Z"),
  recurring: {
    subscriptionRef: null,
    periodOrdinal: 1,
    cycle: "monthly",
    payerEmail: "comprador@testuser.com",
    externalReference: "sub1",
    backUrl: "https://app.example.com/flow/planos",
  },
  ...over,
});

const make = (routes: Record<string, unknown | ((c: Call) => unknown)>) => {
  const h = http({ ...TEST_USER, ...routes });
  const provider = new MercadoPagoSaasProvider({
    accessToken: "TOKEN-SECRETO-DE-TESTE",
    webhookSecret: "segredo-webhook",
    fetchFn: h.fetchFn,
  });
  return { provider, ...h };
};

describe("identificador local da cobrança", () => {
  it("ida e volta, e recusa formato estranho", () => {
    const id = attemptExternalId("2c93808472", 3);
    expect(parseAttemptExternalId(id)).toEqual({
      subscriptionRef: "2c93808472",
      ordinal: 3,
    });
    expect(parseAttemptExternalId("pa:abc:0")).toBeNull();
    expect(parseAttemptExternalId("fake:1")).toBeNull();
    expect(parseAttemptExternalId("pa:../x:1")).toBeNull();
  });
});

describe("MercadoPagoSaasProvider — criar", () => {
  it("cria a assinatura pendente com o valor da cobrança e devolve o link de autorização", async () => {
    const { provider, calls } = make({
      "POST /preapproval": {
        id: "PRE12345",
        init_point: "https://mp/auth",
        status: "pending",
      },
    });
    const out = await provider.createCharge(input());
    expect(out).toMatchObject({
      externalId: "pa:PRE12345:1",
      status: "pending",
      amountCents: 7900,
      subscriptionRef: "PRE12345",
      checkoutUrl: "https://mp/auth",
    });
    const post = calls.find((c) => c.method === "POST")!;
    expect(post.body).toMatchObject({
      status: "pending",
      external_reference: "sub1",
      auto_recurring: {
        transaction_amount: 79,
        currency_id: "BRL",
        frequency: 1,
      },
    });
    expect(post.headers["X-Idempotency-Key"]).toBe("idem-1");
  });

  it("ciclo anual vira frequência de 12 meses", async () => {
    const { provider, calls } = make({
      "POST /preapproval": { id: "PRE12345", init_point: "x" },
    });
    await provider.createCharge(
      input({ recurring: { ...input().recurring!, cycle: "yearly" } }),
    );
    expect(calls.find((c) => c.method === "POST")!.body).toMatchObject({
      auto_recurring: { frequency: 12, frequency_type: "months" },
    });
  });

  it("período seguinte reaproveita a assinatura e só ajusta o valor quando mudou", async () => {
    const { provider, calls } = make({
      "GET /preapproval/PRE12345": {
        status: "authorized",
        auto_recurring: { transaction_amount: 79 },
      },
      "PUT /preapproval/PRE12345": {},
    });
    const igual = await provider.createCharge(
      input({
        recurring: {
          ...input().recurring!,
          subscriptionRef: "PRE12345",
          periodOrdinal: 2,
        },
      }),
    );
    expect(igual.externalId).toBe("pa:PRE12345:2");
    expect(calls.some((c) => c.method === "PUT")).toBe(false);
    expect(calls.some((c) => c.url === "/preapproval")).toBe(false);

    await provider.createCharge(
      input({
        amountCents: 9900,
        recurring: {
          ...input().recurring!,
          subscriptionRef: "PRE12345",
          periodOrdinal: 3,
        },
      }),
    );
    const put = calls.find((c) => c.method === "PUT")!;
    expect(put.body).toEqual({
      auto_recurring: { transaction_amount: 99, currency_id: "BRL" },
    });
  });

  it("sem os dados de recorrência não chama o provedor", async () => {
    const { provider, calls } = make({});
    await expect(
      provider.createCharge(input({ recurring: undefined })),
    ).rejects.toMatchObject({ code: "PROVIDER_ERROR" });
    expect(calls).toHaveLength(0);
  });
});

describe("MercadoPagoSaasProvider — conta de teste", () => {
  it("credencial de conta real é recusada e nada mais é chamado", async () => {
    const h = http({
      "GET /users/me": { email: "dono@empresa.com.br", nickname: "EMPRESA" },
    });
    const provider = new MercadoPagoSaasProvider({
      accessToken: "T",
      fetchFn: h.fetchFn,
    });
    await expect(provider.createCharge(input())).rejects.toMatchObject({
      code: "NOT_TEST_ACCOUNT",
    });
    expect(h.calls.map((c) => c.url)).toEqual(["/users/me"]);
  });

  it("modo live recusa usuário de teste e nada mais é chamado (033.A1)", async () => {
    const h = http(TEST_USER);
    const provider = new MercadoPagoSaasProvider({
      accessToken: "T",
      mode: "live",
      fetchFn: h.fetchFn,
    });
    await expect(provider.createCharge(input())).rejects.toMatchObject({
      code: "TEST_ACCOUNT_IN_LIVE",
    });
    expect(h.calls.map((c) => c.url)).toEqual(["/users/me"]);
  });

  it("modo live aceita conta real e cria a assinatura", async () => {
    const h = http({
      "GET /users/me": { email: "dono@empresa.com.br", nickname: "EMPRESA" },
      "POST /preapproval": {
        id: "PRE12345",
        init_point: "https://www.mercadopago.com.br/x",
      },
    });
    const provider = new MercadoPagoSaasProvider({
      accessToken: "T",
      mode: "live",
      fetchFn: h.fetchFn,
    });
    const charge = await provider.createCharge(input());
    expect(charge.subscriptionRef).toBe("PRE12345");
    expect(h.calls.map((c) => c.url)).toEqual(["/users/me", "/preapproval"]);
  });

  it("a conferência é feita uma vez por processo", async () => {
    const { provider, calls } = make({
      "POST /preapproval": { id: "PRE12345", init_point: "x" },
    });
    await provider.createCharge(input());
    await provider.createCharge(input({ idempotencyKey: "idem-2" }));
    expect(calls.filter((c) => c.url === "/users/me")).toHaveLength(1);
  });
});

describe("MercadoPagoSaasProvider — ler o estado", () => {
  const pre = (status = "authorized") => ({
    [`GET /preapproval/PRE12345`]: {
      status,
      auto_recurring: { transaction_amount: 79 },
    },
  });
  const search = (rows: unknown[]) => ({
    "GET /authorized_payments/search?preapproval_id=PRE12345": {
      results: rows,
    },
  });

  it("sem débito ainda: pendente; assinatura cancelada: cancelada", async () => {
    const a = make({ ...pre("pending"), ...search([]) });
    expect(await a.provider.getCharge("pa:PRE12345:1")).toMatchObject({
      status: "pending",
      amountCents: 7900,
    });
    const b = make({ ...pre("cancelled"), ...search([]) });
    expect((await b.provider.getCharge("pa:PRE12345:1")).status).toBe(
      "cancelled",
    );
  });

  it("débito processado com pagamento aprovado: aprovado, com o pagamento para estornar", async () => {
    const { provider } = make({
      ...pre(),
      ...search([
        {
          id: 11,
          status: "processed",
          date_created: "2026-11-01T10:00:00Z",
          transaction_amount: 79,
          payment: { id: 900, status: "approved" },
        },
      ]),
      "GET /v1/payments/900": {
        status: "approved",
        transaction_amount: 79,
        transaction_amount_refunded: 0,
      },
    });
    expect(await provider.getCharge("pa:PRE12345:1")).toMatchObject({
      externalId: "pa:PRE12345:1",
      status: "approved",
      amountCents: 7900,
      refundedCents: 0,
      paymentRef: "900",
    });
  });

  it("a ordem do período escolhe o débito certo", async () => {
    const { provider } = make({
      ...pre(),
      ...search([
        {
          id: 12,
          status: "scheduled",
          date_created: "2026-12-01T10:00:00Z",
          transaction_amount: 79,
        },
        {
          id: 11,
          status: "processed",
          date_created: "2026-11-01T10:00:00Z",
          transaction_amount: 79,
          payment: { id: 900 },
        },
      ]),
      "GET /v1/payments/900": { status: "approved", transaction_amount: 79 },
    });
    expect((await provider.getCharge("pa:PRE12345:1")).status).toBe("approved");
    expect((await provider.getCharge("pa:PRE12345:2")).status).toBe("pending");
    expect((await provider.getCharge("pa:PRE12345:3")).status).toBe("pending");
  });

  it("estorno parcial, total e chargeback saem do pagamento", async () => {
    const row = [
      {
        id: 11,
        status: "processed",
        date_created: "2026-11-01T10:00:00Z",
        payment: { id: 900 },
      },
    ];
    const casos: [Record<string, unknown>, string, number][] = [
      [
        {
          status: "approved",
          transaction_amount: 79,
          transaction_amount_refunded: 20,
        },
        "partially_refunded",
        2000,
      ],
      [
        {
          status: "refunded",
          transaction_amount: 79,
          transaction_amount_refunded: 79,
        },
        "refunded",
        7900,
      ],
      [{ status: "charged_back", transaction_amount: 79 }, "charged_back", 0],
      [{ status: "rejected", transaction_amount: 79 }, "rejected", 0],
    ];
    for (const [payment, status, refunded] of casos) {
      const { provider } = make({
        ...pre(),
        ...search(row),
        "GET /v1/payments/900": payment,
      });
      expect(await provider.getCharge("pa:PRE12345:1")).toMatchObject({
        status,
        refundedCents: refunded,
      });
    }
  });

  it("débito cancelado pelo provedor é recusa; recuperação segue pendente", async () => {
    const a = make({
      ...pre(),
      ...search([{ id: 11, status: "cancelled", date_created: "a" }]),
    });
    expect((await a.provider.getCharge("pa:PRE12345:1")).status).toBe(
      "rejected",
    );
    const b = make({
      ...pre(),
      ...search([{ id: 11, status: "recycling", date_created: "a" }]),
    });
    expect((await b.provider.getCharge("pa:PRE12345:1")).status).toBe(
      "pending",
    );
  });

  it("identificador inválido não chama o provedor", async () => {
    const { provider, calls } = make({});
    await expect(provider.getCharge("fake:1")).rejects.toMatchObject({
      code: "PROVIDER_ERROR",
    });
    expect(calls).toHaveLength(0);
  });

  it("falha do provedor não vaza corpo, token nem e-mail", async () => {
    const { provider } = make({});
    const error = await provider
      .getCharge("pa:PRE12345:1")
      .catch((e: Error) => e);
    expect(String((error as Error).message)).toBe("provedor respondeu 404");
    expect(JSON.stringify(error)).not.toContain("TOKEN-SECRETO");
  });
});

describe("MercadoPagoSaasProvider — estorno e cancelamento", () => {
  const base = {
    "GET /preapproval/PRE12345": {
      status: "authorized",
      auto_recurring: { transaction_amount: 79 },
    },
    "GET /authorized_payments/search?preapproval_id=PRE12345": {
      results: [
        {
          id: 11,
          status: "processed",
          date_created: "a",
          payment: { id: 900 },
        },
      ],
    },
  };

  it("estorna total sem corpo e parcial com o valor, sempre com chave de idempotência", async () => {
    let refunded = 0;
    const { provider, calls } = make({
      ...base,
      "POST /v1/payments/900/refunds": (c: Call) => {
        refunded = (c.body as { amount?: number }).amount
          ? (c.body as { amount: number }).amount * 100
          : 7900;
        return {};
      },
      "GET /v1/payments/900": () => ({
        status: refunded >= 7900 ? "refunded" : "approved",
        transaction_amount: 79,
        transaction_amount_refunded: refunded / 100,
      }),
    });
    const parcial = await provider.refund({
      externalId: "pa:PRE12345:1",
      amountCents: 2000,
      idempotencyKey: "r1",
    });
    expect(parcial).toMatchObject({
      status: "partially_refunded",
      refundedCents: 2000,
    });
    expect(calls.find((c) => c.url.endsWith("/refunds"))!.body).toEqual({
      amount: 20,
    });
    expect(
      calls.find((c) => c.url.endsWith("/refunds"))!.headers[
        "X-Idempotency-Key"
      ],
    ).toBe("r1");
  });

  it("recusa valor acima do saldo e cobrança sem pagamento", async () => {
    const { provider, calls } = make({
      ...base,
      "GET /v1/payments/900": { status: "approved", transaction_amount: 79 },
    });
    await expect(
      provider.refund({
        externalId: "pa:PRE12345:1",
        amountCents: 9000,
        idempotencyKey: "r",
      }),
    ).rejects.toMatchObject({ code: "PROVIDER_ERROR" });
    expect(calls.some((c) => c.url.endsWith("/refunds"))).toBe(false);
    const vazio = make({
      "GET /preapproval/PRE12345": {
        status: "pending",
        auto_recurring: { transaction_amount: 79 },
      },
      "GET /authorized_payments/search?preapproval_id=PRE12345": {
        results: [],
      },
    });
    await expect(
      vazio.provider.refund({
        externalId: "pa:PRE12345:1",
        amountCents: 100,
        idempotencyKey: "r",
      }),
    ).rejects.toMatchObject({ code: "PROVIDER_ERROR" });
  });

  it("cancelar a assinatura é idempotente", async () => {
    const jaCancelada = make({
      "GET /preapproval/PRE12345": { status: "cancelled" },
    });
    await jaCancelada.provider.cancelSubscription("PRE12345");
    expect(jaCancelada.calls.some((c) => c.method === "PUT")).toBe(false);
    const ativa = make({
      "GET /preapproval/PRE12345": { status: "authorized" },
      "PUT /preapproval/PRE12345": {},
    });
    await ativa.provider.cancelSubscription("PRE12345");
    expect(ativa.calls.find((c) => c.method === "PUT")!.body).toEqual({
      status: "cancelled",
    });
  });
});

describe("MercadoPagoSaasProvider — webhook", () => {
  const NOW = new Date("2026-11-12T12:00:00Z");
  const sign = (
    dataId: string,
    ts: number,
    requestId = "req-1",
    secret = "segredo-webhook",
  ) =>
    `ts=${ts},v1=${createHmac("sha256", secret)
      .update(`id:${dataId.toLowerCase()};request-id:${requestId};ts:${ts};`)
      .digest("hex")}`;
  const body = (dataId: string, type = "subscription_authorized_payment") =>
    JSON.stringify({ id: 777, type, data: { id: dataId } });
  const { provider } = make({});

  it("aceita assinatura válida e devolve só o necessário", () => {
    const ts = NOW.getTime();
    const out = provider.verifyWebhook({
      rawBody: body("ABC123"),
      headers: { "x-signature": sign("ABC123", ts), "x-request-id": "req-1" },
      now: NOW,
    });
    expect(out).toMatchObject({
      ok: true,
      event: {
        eventId: "777",
        externalId: "subscription_authorized_payment:ABC123",
        eventType: "subscription_authorized_payment",
      },
    });
    expect(JSON.stringify(out)).not.toContain("segredo-webhook");
  });

  it("recusa: sem segredo, sem assinatura, assinatura ruim, id forjado, evento velho e corpo inválido", () => {
    const ts = NOW.getTime();
    const ok = { "x-signature": sign("ABC123", ts), "x-request-id": "req-1" };
    const semSegredo = new MercadoPagoSaasProvider({
      accessToken: "T",
      fetchFn: http({}).fetchFn,
    });
    expect(
      semSegredo.verifyWebhook({
        rawBody: body("ABC123"),
        headers: ok,
        now: NOW,
      }),
    ).toEqual({ ok: false, reason: "not_configured" });
    expect(
      provider.verifyWebhook({
        rawBody: body("ABC123"),
        headers: {},
        now: NOW,
      }),
    ).toEqual({ ok: false, reason: "missing_signature" });
    expect(
      provider.verifyWebhook({
        rawBody: body("ABC123"),
        headers: { "x-signature": "lixo" },
        now: NOW,
      }),
    ).toEqual({ ok: false, reason: "malformed_signature" });
    expect(
      provider.verifyWebhook({
        rawBody: body("ABC123"),
        headers: {
          "x-signature": sign("ABC123", ts, "req-1", "outro-segredo"),
          "x-request-id": "req-1",
        },
        now: NOW,
      }),
    ).toEqual({ ok: false, reason: "invalid_signature" });
    // corpo com id diferente do assinado
    expect(
      provider.verifyWebhook({ rawBody: body("OUTRO"), headers: ok, now: NOW }),
    ).toEqual({ ok: false, reason: "invalid_signature" });
    const velho = ts - 10 * 60 * 1000;
    expect(
      provider.verifyWebhook({
        rawBody: body("ABC123"),
        headers: {
          "x-signature": sign("ABC123", velho),
          "x-request-id": "req-1",
        },
        now: NOW,
      }),
    ).toEqual({ ok: false, reason: "stale" });
    expect(
      provider.verifyWebhook({ rawBody: "{", headers: ok, now: NOW }),
    ).toEqual({ ok: false, reason: "malformed_body" });
  });
});

describe("MercadoPagoSaasProvider — resolver o evento", () => {
  const event = (externalId: string) => ({
    eventId: "1",
    externalId,
    eventType: "x",
    eventTimestamp: new Date(),
    payloadDigest: "d",
  });

  it("autorização da assinatura vale para a assinatura toda", async () => {
    const { provider } = make({});
    expect(
      await provider.resolveAttemptExternalId!(
        event("subscription_preapproval:PRE12345"),
      ),
    ).toBe("pa:PRE12345:*");
  });

  it("débito vira a ordem do período; tipo desconhecido vira null", async () => {
    const { provider } = make({
      "GET /authorized_payments/12": { id: 12, preapproval_id: "PRE12345" },
      "GET /authorized_payments/search?preapproval_id=PRE12345": {
        results: [
          { id: 11, date_created: "2026-11-01T00:00:00Z" },
          { id: 12, date_created: "2026-12-01T00:00:00Z" },
        ],
      },
    });
    expect(
      await provider.resolveAttemptExternalId!(
        event("subscription_authorized_payment:12"),
      ),
    ).toBe("pa:PRE12345:2");
    expect(
      await provider.resolveAttemptExternalId!(event("payment:999")),
    ).toBeNull();
    expect(
      await provider.resolveAttemptExternalId!(
        event("subscription_preapproval:../x"),
      ),
    ).toBeNull();
  });

  // Bug-030
  it("pagamento da assinatura recorrente cai na preapproval pelo gancho do banco", async () => {
    const { provider } = make({
      "GET /v1/payments/321": { id: 321, external_reference: "subCuid123" },
    });
    const hooks = {
      preapprovalForReference: async (ref: string) =>
        ref === "subCuid123" ? "PRE777" : null,
    };
    expect(
      await provider.resolveAttemptExternalId!(event("payment:321"), hooks),
    ).toBe("pa:PRE777:*");
    // sem o gancho (ou referência desconhecida) não é do SaaS
    expect(
      await provider.resolveAttemptExternalId!(event("payment:321")),
    ).toBeNull();
  });

  it("contestação (chargeback) resolve pelo pagamento contestado", async () => {
    const ref = `lfp_${"a".repeat(36)}`;
    const { provider } = make({
      "GET /v1/chargebacks/CB1": { id: "CB1", payments: [555] },
      "GET /v1/payments/555": { id: 555, external_reference: ref },
    });
    expect(
      await provider.resolveAttemptExternalId!(event("chargebacks:CB1")),
    ).toBe(`ref:${ref}`);
    expect(
      await provider.resolveAttemptExternalId!(
        event("topic_chargebacks_wh:CB1"),
      ),
    ).toBe(`ref:${ref}`);
    // contestação que o MP não conhece: não é do SaaS
    expect(
      await provider.resolveAttemptExternalId!(event("chargebacks:CB404")),
    ).toBeNull();
  });

  it("a rota da agência gera o mesmo eventId que a rota do SaaS", () => {
    const at = new Date();
    const comId = mercadoPagoNotificationEvent({
      body: { id: 99, type: "payment", data: { id: "1" } },
      type: "payment",
      dataId: "1",
      ts: "1800000000",
      eventTimestamp: at,
      rawBody: "{}",
    });
    expect(comId).toMatchObject({
      eventId: "99",
      externalId: "payment:1",
      eventType: "payment",
    });
    expect(
      mercadoPagoNotificationEvent({
        body: { type: "payment" },
        type: "payment",
        dataId: "1",
        ts: "1800000000",
        eventTimestamp: at,
        rawBody: "{}",
      }).eventId,
    ).toBe("payment:1:1800000000");
    expect(
      mercadoPagoSignatureTs(`ts=1800000000,v1=${"a".repeat(64)}`),
    ).toEqual({ ts: "1800000000", at: new Date(1800000000 * 1000) });
    expect(mercadoPagoSignatureTs("v1=abc")).toBeNull();
    expect(SAAS_ONLY_TOPICS.has("subscription_preapproval")).toBe(true);
    expect(SAAS_ONLY_TOPICS.has("payment")).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// Feature-033.A3 — Pix e débito (cobrança avulsa)
// ---------------------------------------------------------------------------

import { attemptReferenceFor } from "../payment-method";
import {
  DEBIT_ONLY_EXCLUDED_TYPES,
  oneOffExternalId,
  parseOneOffExternalId,
} from "./mercadopago";

const KEY = "a".repeat(64);
const REF = attemptReferenceFor(KEY, "pix");
const DEBIT_REF = attemptReferenceFor(KEY, "debit_card");
const oneOffInput = (
  method: "pix" | "debit_card",
  over: Partial<CreateProviderChargeInput> = {},
): CreateProviderChargeInput => ({
  chargeId: "ch1",
  amountCents: 5990,
  currency: "BRL",
  description: "Assinatura LegisPro",
  idempotencyKey: KEY,
  expiresAt: new Date(Date.now() + 2 * 24 * 60 * 60 * 1000),
  method,
  oneOff: {
    reference: REF,
    payerEmail: "comprador@testuser.com",
    backUrl: "https://app.example.com/conta/plano",
  },
  ...over,
});

const SEARCH_KEY = `GET /v1/payments/search?external_reference=${REF}&sort=date_created&criteria=desc&limit=20`;

describe("referência da cobrança avulsa", () => {
  it("é curta (cabe nos 64 do Mercado Pago), estável e reversível", () => {
    expect(REF).toBe(`lfp_${"a".repeat(36)}`);
    expect(DEBIT_REF).toBe(`lfd_${"a".repeat(36)}`);
    expect(REF.length).toBeLessThanOrEqual(64);
    expect(attemptReferenceFor(KEY, "pix")).toBe(REF);
    expect(parseOneOffExternalId(oneOffExternalId(REF))).toBe(REF);
    expect(parseOneOffExternalId("ref:abc")).toBeNull();
    expect(parseOneOffExternalId("pa:PRE12345:1")).toBeNull();
  });
});

describe("MercadoPagoSaasProvider — Pix", () => {
  const payment = (over: Record<string, unknown> = {}) => ({
    id: 987654,
    status: "pending",
    transaction_amount: 59.9,
    external_reference: REF,
    point_of_interaction: {
      transaction_data: { qr_code: "00020126PIX", qr_code_base64: "QkFTRTY0" },
    },
    ...over,
  });

  it("cria o pagamento Pix com o valor da cobrança e guarda QR, copia-e-cola e validade", async () => {
    const { provider, calls } = make({ "POST /v1/payments": payment() });
    const out = await provider.createCharge(oneOffInput("pix"));
    expect(out).toMatchObject({
      externalId: `ref:${REF}`,
      status: "pending",
      amountCents: 5990,
      pix: { qrCode: "00020126PIX", qrCodeBase64: "QkFTRTY0" },
    });
    expect(out.expiresAt).toBeInstanceOf(Date);
    const post = calls.find((c) => c.method === "POST")!;
    expect(post.url).toBe("/v1/payments");
    expect(post.headers["X-Idempotency-Key"]).toBe(KEY);
    expect(post.body).toMatchObject({
      transaction_amount: 59.9,
      payment_method_id: "pix",
      external_reference: REF,
      payer: { email: "comprador@testuser.com" },
    });
    // O Pix não passa pelo /preapproval nem pelo Checkout Pro.
    expect(calls.some((c) => c.url === "/preapproval")).toBe(false);
    expect(calls.some((c) => c.url.includes("preferences"))).toBe(false);
  });

  it("a validade nunca passa de 30 dias nem fica abaixo de 15 minutos", async () => {
    const { provider, calls } = make({ "POST /v1/payments": payment() });
    await provider.createCharge(
      oneOffInput("pix", {
        expiresAt: new Date(Date.now() + 90 * 24 * 60 * 60 * 1000),
      }),
    );
    await provider.createCharge(
      oneOffInput("pix", { expiresAt: new Date(Date.now() - 1000) }),
    );
    const [far, past] = calls
      .filter((c) => c.method === "POST")
      .map((c) =>
        new Date(
          String((c.body as { date_of_expiration: string }).date_of_expiration),
        ).getTime(),
      );
    expect(far! - Date.now()).toBeLessThanOrEqual(
      30 * 24 * 60 * 60 * 1000 + 5000,
    );
    expect(past! - Date.now()).toBeGreaterThanOrEqual(14 * 60 * 1000);
  });

  it("resposta sem código Pix é erro e não vaza corpo nem token", async () => {
    const { provider } = make({
      "POST /v1/payments": payment({ point_of_interaction: {} }),
    });
    const error = await provider
      .createCharge(oneOffInput("pix"))
      .catch((e) => e);
    expect(error).toMatchObject({ code: "PROVIDER_ERROR" });
    expect(String(error.message)).not.toContain("TOKEN-SECRETO");
  });

  it("sem os dados do pagador não chama o provedor", async () => {
    const { provider, calls } = make({});
    await expect(
      provider.createCharge(oneOffInput("pix", { oneOff: undefined })),
    ).rejects.toMatchObject({ code: "PROVIDER_ERROR" });
    expect(calls).toHaveLength(0);
  });
});

describe("MercadoPagoSaasProvider — débito", () => {
  it("cria a preferência só com cartão de débito, sem boleto", async () => {
    const { provider, calls } = make({
      "POST /checkout/preferences": {
        id: "PREF-1",
        init_point:
          "https://www.mercadopago.com.br/checkout/v1/redirect?pref_id=PREF-1",
      },
    });
    const out = await provider.createCharge(oneOffInput("debit_card"));
    expect(out).toMatchObject({
      externalId: `ref:${REF}`,
      status: "pending",
      amountCents: 5990,
      checkoutUrl: expect.stringContaining("mercadopago.com.br"),
    });
    const body = calls.find((c) => c.url === "/checkout/preferences")!.body as {
      external_reference: string;
      items: { unit_price: number; id: string }[];
      payment_methods: {
        excluded_payment_types: { id: string }[];
        installments: number;
      };
    };
    const excluded = body.payment_methods.excluded_payment_types.map(
      (t) => t.id,
    );
    expect(excluded).toContain("ticket"); // boleto fora
    expect(excluded).toContain("credit_card");
    expect(excluded).toContain("bank_transfer"); // Pix só pelo caminho próprio
    expect(excluded).not.toContain("debit_card");
    expect(DEBIT_ONLY_EXCLUDED_TYPES).not.toContain("debit_card");
    expect(body.items[0]!.unit_price).toBe(59.9);
    expect(body.items[0]!.id.length).toBeLessThanOrEqual(30);
    expect(body.external_reference).toBe(REF);
    expect(body.payment_methods.installments).toBe(1);
  });

  it("resposta sem link é erro", async () => {
    const { provider } = make({ "POST /checkout/preferences": { id: "X" } });
    await expect(
      provider.createCharge(oneOffInput("debit_card")),
    ).rejects.toMatchObject({ code: "PROVIDER_ERROR" });
  });
});

describe("MercadoPagoSaasProvider — ler cobrança avulsa", () => {
  const search = (results: unknown[]) => ({ [SEARCH_KEY]: { results } });
  const row = (over: Record<string, unknown>) => ({
    id: 1,
    status: "pending",
    transaction_amount: 59.9,
    transaction_amount_refunded: 0,
    external_reference: REF,
    ...over,
  });
  const read = (results: unknown[]) =>
    make(search(results)).provider.getCharge(`ref:${REF}`);

  it("sem pagamento ainda: pendente, com o valor esperado da tentativa", async () => {
    const { provider } = make(search([]));
    const out = await provider.getCharge(`ref:${REF}`, { amountCents: 5990 });
    expect(out).toMatchObject({ status: "pending", amountCents: 5990 });
    expect(out.paymentRef).toBeUndefined();
  });

  it("aprovado vale mais que um pagamento recusado mais novo", async () => {
    const out = await read([
      row({ id: 3, status: "rejected" }),
      row({ id: 2, status: "approved" }),
    ]);
    expect(out).toMatchObject({
      status: "approved",
      amountCents: 5990,
      paymentRef: "2",
    });
  });

  it("estorno e chargeback chegam como estados próprios", async () => {
    const refunded = await read([
      row({ status: "refunded", transaction_amount_refunded: 59.9 }),
    ]);
    expect(refunded).toMatchObject({ status: "refunded", refundedCents: 5990 });
    expect((await read([row({ status: "charged_back" })])).status).toBe(
      "charged_back",
    );
  });

  it("recusado e cancelado/expirado", async () => {
    expect((await read([row({ status: "rejected" })])).status).toBe("rejected");
    expect((await read([row({ status: "cancelled" })])).status).toBe(
      "cancelled",
    );
  });

  it("ignora pagamento de outra referência devolvido pela busca", async () => {
    const { provider } = make(
      search([
        row({
          external_reference: "lfp_" + "b".repeat(36),
          status: "approved",
        }),
      ]),
    );
    const out = await provider.getCharge(`ref:${REF}`, { amountCents: 5990 });
    expect(out.status).toBe("pending");
  });

  it("o valor lido é o do pagamento, não o esperado (a divergência é pega depois)", async () => {
    const { provider } = make(
      search([row({ status: "approved", transaction_amount: 1 })]),
    );
    const out = await provider.getCharge(`ref:${REF}`, { amountCents: 5990 });
    expect(out.amountCents).toBe(100);
  });
});

describe("MercadoPagoSaasProvider — cancelar e resolver Pix", () => {
  it("cancela o Pix ainda pendente no provedor", async () => {
    const { provider, calls } = make({
      [SEARCH_KEY]: {
        results: [
          {
            id: 77,
            status: "pending",
            transaction_amount: 59.9,
            external_reference: REF,
          },
        ],
      },
      "PUT /v1/payments/77": {},
    });
    await provider.cancelCharge(`ref:${REF}`, "idem-cancel", {
      amountCents: 5990,
    });
    const put = calls.find((c) => c.method === "PUT")!;
    expect(put.body).toEqual({ status: "cancelled" });
  });

  const event = (id: string) => ({
    eventId: "e1",
    externalId: `payment:${id}`,
    eventType: "payment",
    eventTimestamp: new Date(),
    payloadDigest: "x",
  });

  it("evento payment com a nossa referência resolve para a tentativa", async () => {
    const { provider } = make({
      "GET /v1/payments/555": { id: 555, external_reference: REF },
    });
    expect(await provider.resolveAttemptExternalId(event("555"))).toBe(
      `ref:${REF}`,
    );
  });

  it("pagamento de outra origem (ex.: débito da assinatura recorrente) é ignorado", async () => {
    const { provider } = make({
      "GET /v1/payments/556": {
        id: 556,
        external_reference: "ckjx3k2m1000008l4abcd1234",
      },
    });
    expect(await provider.resolveAttemptExternalId(event("556"))).toBeNull();
  });
});
