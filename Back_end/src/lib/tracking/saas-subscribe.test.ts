/**
 * Subscribe da assinatura SaaS (Feature-061) com banco falso em memória. A
 * trava única de verdade, a renovação e os estados da cobrança são testados no
 * Postgres em `saas-subscribe.integration.test.ts`. O `fetch` da Graph API é
 * sempre mockado: nenhum teste chama a Meta.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  notifySubscribeAfterSettlement,
  rememberSubscribeAttribution,
  saasSubscribeCustomData,
  saasSubscribeEventId,
  sendSaasSubscribe,
} from "./saas-subscribe";

const NOW = new Date("2032-03-10T15:00:00.000Z");
const PAID_AT = new Date("2032-03-10T14:00:00.000Z");
const FBP = "fb.1.1732540000000.123456789";

interface Row {
  dedupKey: string;
  type: string;
  safeFields: Record<string, unknown>;
  chargeId?: string | null;
}

function fakeDb(input: {
  productKey?: string;
  charge?: Partial<{
    id: string;
    status: string;
    currency: string;
    amountCents: number;
    packageCode: string;
    billingCycle: string;
    paidAt: Date | null;
  }> | null;
  consent?: boolean;
}) {
  const rows: Row[] = [];
  if (input.consent !== false) {
    rows.push({
      dedupKey: "meta:attribution:sub-1",
      type: "meta_attribution",
      safeFields: {
        marketingConsent: true,
        fbp: FBP,
        fbc: null,
        userAgent: "Navegador/1.0",
      },
    });
  }
  const charge =
    input.charge === null
      ? null
      : {
          id: "ch-1",
          status: "paid",
          currency: "BRL",
          amountCents: 38900,
          packageCode: "premium",
          billingCycle: "monthly",
          paidAt: PAID_AT,
          ...input.charge,
        };
  const db = {
    saasSubscription: {
      findUnique: vi.fn(async () => ({
        id: "sub-1",
        product: { key: input.productKey ?? "erp_juridico" },
      })),
    },
    saasCharge: { findFirst: vi.fn(async () => charge) },
    saasBillingEvent: {
      findUnique: vi.fn(
        async ({ where }: { where: { dedupKey: string } }) =>
          rows.find((r) => r.dedupKey === where.dedupKey) ?? null,
      ),
      createMany: vi.fn(
        async ({
          data,
        }: {
          data: Array<Row & { subscriptionId?: string }>;
        }) => {
          let count = 0;
          for (const row of data) {
            if (rows.some((r) => r.dedupKey === row.dedupKey)) continue;
            rows.push(row);
            count += 1;
          }
          return { count };
        },
      ),
    },
  };
  return { db: db as never, rows };
}

const fetchMock = vi.fn();

beforeEach(() => {
  fetchMock.mockReset();
  fetchMock.mockResolvedValue({ ok: true, json: async () => ({}) });
  vi.stubGlobal("fetch", fetchMock);
  vi.stubEnv("NODE_ENV", "production");
  vi.stubEnv("META_CAPI_ACCESS_TOKEN", "token-de-teste");
  vi.stubEnv("META_CAPI_API_VERSION", "v23.0");
  vi.stubEnv("META_CAPI_TEST_EVENT_CODE", "");
  vi.spyOn(console, "info").mockImplementation(() => undefined);
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

function sentRequest() {
  expect(fetchMock).toHaveBeenCalledTimes(1);
  const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
  return { url, body: JSON.parse(String(init.body)) };
}

describe("payload do Subscribe", () => {
  it("valor da cobrança em reais, BRL, produto:plano:ciclo e o produto como categoria", () => {
    expect(
      saasSubscribeCustomData({
        productKey: "erp_juridico",
        packageCode: "premium",
        billingCycle: "yearly",
        amountCents: 38900,
      }),
    ).toEqual({
      value: 389,
      currency: "BRL",
      content_name: "premium",
      content_ids: ["erp_juridico:premium:yearly"],
      content_type: "product",
      content_category: "erp_juridico",
    });
    expect(saasSubscribeEventId("ch-1")).toBe("subscribe:ch-1");
  });

  it("LegisPro vai ao pixel institucional, nunca ao dataset da landing", async () => {
    const { db } = fakeDb({});
    expect(await sendSaasSubscribe(db, "sub-1", NOW)).toBe("sent");
    const { url, body } = sentRequest();
    expect(url).toContain("/1558366032601563/events");
    expect(url).not.toContain("1484249093573500");
    expect(JSON.stringify(body)).not.toContain("1484249093573500");
    const [event] = body.data;
    expect(event).toMatchObject({
      event_name: "Subscribe",
      event_id: "subscribe:ch-1",
      event_time: Math.floor(PAID_AT.getTime() / 1000),
      action_source: "website",
      event_source_url:
        "https://leadforgedigital.com.br/checkout?produto=erp_juridico",
      custom_data: {
        value: 389,
        currency: "BRL",
        content_ids: ["erp_juridico:premium:monthly"],
        content_category: "erp_juridico",
      },
    });
    expect(event.user_data).toEqual({
      fbp: FBP,
      client_user_agent: "Navegador/1.0",
    });
  });

  it("Flow vai ao mesmo pixel institucional, separado pela categoria", async () => {
    const { db } = fakeDb({ productKey: "leadforge_flow" });
    expect(await sendSaasSubscribe(db, "sub-1", NOW)).toBe("sent");
    const { url, body } = sentRequest();
    expect(url).toContain("/1558366032601563/events");
    expect(url).not.toContain("1484249093573500");
    expect(body.data[0].custom_data).toMatchObject({
      content_ids: ["leadforge_flow:premium:monthly"],
      content_category: "leadforge_flow",
    });
    expect(body.data[0].event_source_url).toBe(
      "https://leadforgedigital.com.br/conta/plano?produto=leadforge_flow",
    );
  });

  it("sem e-mail, telefone, nome nem IP no user_data", async () => {
    const { db } = fakeDb({});
    await sendSaasSubscribe(db, "sub-1", NOW);
    const userData = sentRequest().body.data[0].user_data;
    for (const key of ["em", "ph", "fn", "ln", "external_id"]) {
      expect(userData).not.toHaveProperty(key);
    }
    expect(userData).not.toHaveProperty("client_ip_address");
  });
});

describe("quando não envia", () => {
  it.each([
    ["pendente", { status: "open" }],
    ["estornada", { status: "refunded" }],
    ["zero real", { amountCents: 0 }],
    ["outra moeda", { currency: "USD" }],
    ["paga há mais de 7 dias", { paidAt: new Date("2032-03-01T00:00:00Z") }],
  ])("cobrança %s: não chama a Meta", async (_label, charge) => {
    const { db } = fakeDb({ charge });
    expect(await sendSaasSubscribe(db, "sub-1", NOW)).toBe("not_eligible");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("produto fora da lista: não chama a Meta", async () => {
    const { db } = fakeDb({ productKey: "outro_produto" });
    expect(await sendSaasSubscribe(db, "sub-1", NOW)).toBe("not_eligible");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("sem aceite de marketing na contratação: não chama a Meta", async () => {
    const { db, rows } = fakeDb({ consent: false });
    expect(await sendSaasSubscribe(db, "sub-1", NOW)).toBe("no_consent");
    expect(fetchMock).not.toHaveBeenCalled();
    expect(rows.some((r) => r.type === "meta_subscribe")).toBe(false);
  });

  it("sem token: pula e não gasta a reserva (sai quando o token chegar)", async () => {
    vi.stubEnv("META_CAPI_ACCESS_TOKEN", "");
    const { db, rows } = fakeDb({});
    expect(await sendSaasSubscribe(db, "sub-1", NOW)).toBe("skipped");
    expect(fetchMock).not.toHaveBeenCalled();
    expect(rows.some((r) => r.type === "meta_subscribe")).toBe(false);

    vi.stubEnv("META_CAPI_ACCESS_TOKEN", "token-de-teste");
    expect(await sendSaasSubscribe(db, "sub-1", NOW)).toBe("sent");
  });

  it("fora de produção: pula sem chamar a Meta", async () => {
    vi.stubEnv("NODE_ENV", "test");
    const { db } = fakeDb({});
    expect(await sendSaasSubscribe(db, "sub-1", NOW)).toBe("skipped");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("segunda chamada da mesma assinatura: já enviado", async () => {
    const { db, rows } = fakeDb({});
    expect(await sendSaasSubscribe(db, "sub-1", NOW)).toBe("sent");
    expect(await sendSaasSubscribe(db, "sub-1", NOW)).toBe("already_sent");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(rows.find((r) => r.type === "meta_subscribe_result")).toMatchObject({
      safeFields: { status: "sent" },
    });
  });

  it("a Meta recusa: registra falha sem token nem resposta crua", async () => {
    fetchMock.mockResolvedValueOnce({
      ok: false,
      status: 400,
      json: async () => ({ error: { code: 100, message: "Invalid" } }),
    });
    const { db, rows } = fakeDb({});
    expect(await sendSaasSubscribe(db, "sub-1", NOW)).toBe("failed");
    const result = rows.find((r) => r.type === "meta_subscribe_result");
    expect(result?.safeFields).toEqual({ status: "failed", errorCode: 100 });
    expect(JSON.stringify(rows)).not.toContain("token-de-teste");
  });
});

describe("efeito colateral", () => {
  it("notifySubscribeAfterSettlement nunca lança, mesmo com o banco fora", async () => {
    const db = {
      saasSubscription: {
        findUnique: vi.fn(async () => {
          throw new Error("banco fora");
        }),
      },
    } as never;
    expect(() => notifySubscribeAfterSettlement(db, "sub-1")).not.toThrow();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("rememberSubscribeAttribution", () => {
  it("sem aceite, não grava nada", async () => {
    const createMany = vi.fn();
    await rememberSubscribeAttribution(
      { saasBillingEvent: { createMany } } as never,
      {
        subscriptionId: "sub-1",
        marketingConsent: false,
        fbp: FBP,
        fbc: null,
        userAgent: "x",
      },
    );
    expect(createMany).not.toHaveBeenCalled();
  });

  it("com aceite, guarda fbp/fbc válidos e o user-agent, sem IP", async () => {
    const createMany = vi.fn(async () => ({ count: 1 }));
    await rememberSubscribeAttribution(
      { saasBillingEvent: { createMany } } as never,
      {
        subscriptionId: "sub-1",
        marketingConsent: true,
        fbp: FBP,
        fbc: "lixo",
        userAgent: "  Navegador/1.0  ",
      },
    );
    expect(createMany).toHaveBeenCalledWith({
      data: [
        {
          subscriptionId: "sub-1",
          source: "customer",
          dedupKey: "meta:attribution:sub-1",
          type: "meta_attribution",
          safeFields: {
            marketingConsent: true,
            fbp: FBP,
            fbc: null,
            userAgent: "Navegador/1.0",
          },
        },
      ],
      skipDuplicates: true,
    });
  });

  it("falha do banco não sobe para a contratação", async () => {
    const createMany = vi.fn(async () => {
      throw new Error("banco fora");
    });
    await expect(
      rememberSubscribeAttribution(
        { saasBillingEvent: { createMany } } as never,
        {
          subscriptionId: "sub-1",
          marketingConsent: true,
          fbp: null,
          fbc: null,
          userAgent: null,
        },
      ),
    ).resolves.toBeUndefined();
  });
});
