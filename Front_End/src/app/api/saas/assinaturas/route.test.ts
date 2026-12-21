/**
 * Borda HTTP das rotas de assinatura SaaS (Feature-015.4): sessão, CSRF e
 * mapeamento de erros. O serviço é simulado; a regra de negócio é testada em
 * `self-service.integration.test.ts`.
 */

import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const requireSessionAuth = vi.fn();
const subscribe = vi.fn();
const getStatus = vi.fn();
const getQuote = vi.fn();
const simulatePayment = vi.fn();
const refreshCheckout = vi.fn();
const rememberSubscribeAttribution = vi.fn(async () => undefined);
const assertRegistrationDataComplete = vi.fn(async () => undefined);

vi.mock("@backend/lib/saas-signup/registration-data-repository", () => ({
  assertRegistrationDataComplete: (...args: unknown[]) =>
    assertRegistrationDataComplete(...(args as [])),
}));

vi.mock("@backend/lib/tracking/saas-subscribe", () => ({
  rememberSubscribeAttribution: (...args: unknown[]) =>
    rememberSubscribeAttribution(...(args as [])),
}));

vi.mock("@backend/lib/auth-guard", () => ({
  requireSessionAuth: () => requireSessionAuth(),
}));
vi.mock("@backend/lib/saas-billing/self-service", async () => {
  const actual = await vi.importActual<
    typeof import("@backend/lib/saas-billing/self-service")
  >("@backend/lib/saas-billing/self-service");
  return {
    ...actual,
    subscribe: (...args: unknown[]) => subscribe(...args),
    getStatus: (...args: unknown[]) => getStatus(...args),
    getQuote: (...args: unknown[]) => getQuote(...args),
    simulatePayment: (...args: unknown[]) => simulatePayment(...args),
    refreshCheckout: (...args: unknown[]) => refreshCheckout(...args),
  };
});

import { UnauthorizedError } from "@backend/lib/api";
import { SaasBillingError } from "@backend/lib/saas-billing/types";
import { GET as quoteGet } from "./cotacao/route";
import { GET, POST } from "./route";
import { POST as simulatePost } from "./simulacao/route";
import { POST as refreshPost } from "./pagamento/atualizar/route";
import { HolderError } from "@backend/lib/saas-billing/holder";
import { RegistrationDataPendingError } from "@backend/lib/saas-signup/registration-data";

const ORIGIN = "http://localhost:3000";

function post(
  url: string,
  body: unknown,
  headers: Record<string, string> = {},
): NextRequest {
  return new NextRequest(`${ORIGIN}${url}`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      origin: ORIGIN,
      "sec-fetch-site": "same-origin",
      "idempotency-key": "chave-de-teste-0001",
      ...headers,
    },
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  requireSessionAuth.mockResolvedValue({ id: "user-1", via: "session" });
});

describe("POST /api/saas/assinaturas", () => {
  it("Feature-077: dados cadastrais pendentes = 409 com os campos, sem contratar", async () => {
    assertRegistrationDataComplete.mockRejectedValueOnce(
      new RegistrationDataPendingError(["cpfCnpj", "birthDate"]),
    );
    const res = await POST(post("/api/saas/assinaturas", {}));
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({
      error: "Complete seus dados para concluir a assinatura.",
      code: "DADOS_CADASTRAIS_PENDENTES",
      missingFields: ["cpfCnpj", "birthDate"],
    });
    expect(subscribe).not.toHaveBeenCalled();
  });

  it("sem sessão responde 401 e não chama o serviço", async () => {
    requireSessionAuth.mockRejectedValue(new UnauthorizedError());
    const res = await POST(post("/api/saas/assinaturas", {}));
    expect(res.status).toBe(401);
    expect(subscribe).not.toHaveBeenCalled();
  });

  it("recusa pedido cross-site, sem Origin ou sem JSON antes de olhar a sessão", async () => {
    const cases: Record<string, string>[] = [
      { "sec-fetch-site": "cross-site" },
      { origin: "https://mal.example.test" },
      { "content-type": "text/plain" },
    ];
    for (const headers of cases) {
      const res = await POST(post("/api/saas/assinaturas", {}, headers));
      expect(res.status).toBe(403);
    }
    const noOrigin = new NextRequest(`${ORIGIN}/api/saas/assinaturas`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{}",
    });
    expect((await POST(noOrigin)).status).toBe(403);
    expect(requireSessionAuth).not.toHaveBeenCalled();
    expect(subscribe).not.toHaveBeenCalled();
  });

  it("repassa corpo e Idempotency-Key; 201 ao criar, 200 ao repetir, sem cache", async () => {
    subscribe.mockResolvedValueOnce({
      created: true,
      subscription: { id: "s" },
    });
    const created = await POST(post("/api/saas/assinaturas", { a: 1 }));
    expect(created.status).toBe(201);
    expect(created.headers.get("cache-control")).toBe("no-store");
    expect(subscribe).toHaveBeenCalledWith(
      "user-1",
      { body: { a: 1 }, idempotencyKey: "chave-de-teste-0001" },
      expect.objectContaining({ now: expect.any(Date) }),
    );
    subscribe.mockResolvedValueOnce({
      created: false,
      subscription: { id: "s" },
    });
    expect((await POST(post("/api/saas/assinaturas", { a: 1 }))).status).toBe(
      200,
    );
  });

  it("Feature-061: guarda o aceite da landing, fbp/fbc e o user-agent da contratação", async () => {
    subscribe.mockResolvedValueOnce({
      created: true,
      subscription: { id: "sub-1" },
    });
    const attr = encodeURIComponent(
      JSON.stringify({ fbp: "fb.1.1732540000000.123456789" }),
    );
    await POST(
      post(
        "/api/saas/assinaturas",
        { a: 1 },
        {
          cookie: `lp_mkt_consent=granted; lp_meta_attr=${attr}; _fbc=fb.1.1732540000000.AbCd`,
          "user-agent": "Navegador/1.0",
        },
      ),
    );
    expect(rememberSubscribeAttribution).toHaveBeenCalledWith(
      expect.anything(),
      {
        subscriptionId: "sub-1",
        marketingConsent: true,
        fbp: "fb.1.1732540000000.123456789",
        fbc: "fb.1.1732540000000.AbCd",
        userAgent: "Navegador/1.0",
      },
    );
  });

  it("Feature-061: sem aceite de marketing, a decisão vai como recusa", async () => {
    subscribe.mockResolvedValueOnce({
      created: true,
      subscription: { id: "sub-2" },
    });
    await POST(post("/api/saas/assinaturas", { a: 1 }));
    expect(rememberSubscribeAttribution).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        subscriptionId: "sub-2",
        marketingConsent: false,
      }),
    );
  });

  it("traduz os erros do serviço sem vazar detalhe", async () => {
    subscribe.mockRejectedValueOnce(
      new SaasBillingError("QUOTE_EXPIRED", "a cotação venceu"),
    );
    const expired = await POST(post("/api/saas/assinaturas", {}));
    expect(expired.status).toBe(410);
    expect(await expired.json()).toEqual({
      error: "a cotação venceu",
      code: "QUOTE_EXPIRED",
    });

    subscribe.mockRejectedValueOnce(
      new SaasBillingError("BILLING_DISABLED", "x"),
    );
    const off = await POST(post("/api/saas/assinaturas", {}));
    expect(off.status).toBe(404);
    expect(await off.json()).toEqual({
      error: "Não encontrado.",
      code: "NOT_FOUND",
    });

    subscribe.mockRejectedValueOnce(new Error("senha do banco: abc123"));
    const boom = await POST(post("/api/saas/assinaturas", {}));
    expect(boom.status).toBe(500);
    expect(JSON.stringify(await boom.json())).not.toContain("abc123");
  });
});

describe("GET e simulação", () => {
  it("GET de status e cotação exigem sessão", async () => {
    requireSessionAuth.mockRejectedValue(new UnauthorizedError());
    expect((await GET()).status).toBe(401);
    const res = await quoteGet(
      new NextRequest(`${ORIGIN}/api/saas/assinaturas/cotacao?productKey=x`),
    );
    expect(res.status).toBe(401);
    expect(getStatus).not.toHaveBeenCalled();
    expect(getQuote).not.toHaveBeenCalled();
  });

  it("a cotação repassa só os três parâmetros e o cupom (null se ausente ou inválido)", async () => {
    getQuote.mockResolvedValueOnce({ quote: {}, quoteHash: "h" });
    const res = await quoteGet(
      new NextRequest(
        `${ORIGIN}/api/saas/assinaturas/cotacao?productKey=leadforge_flow&packageCode=plus&billingCycle=monthly&organizationId=outra&amountCents=1`,
      ),
    );
    expect(res.status).toBe(200);
    expect(getQuote).toHaveBeenCalledWith(
      "user-1",
      {
        productKey: "leadforge_flow",
        packageCode: "plus",
        billingCycle: "monthly",
      },
      expect.anything(),
      null,
    );
  });

  it("a cotação repassa o cupom de formato válido e descarta o inválido", async () => {
    getQuote.mockResolvedValue({ quote: {}, quoteHash: "h" });
    const base = `${ORIGIN}/api/saas/assinaturas/cotacao?productKey=leadforge_flow&packageCode=plus&billingCycle=monthly`;
    await quoteGet(new NextRequest(`${base}&cupom=BF2026`));
    expect(getQuote).toHaveBeenLastCalledWith(
      "user-1",
      expect.anything(),
      expect.anything(),
      "BF2026",
    );
    await quoteGet(new NextRequest(`${base}&cupom=a%20b%3B--`));
    expect(getQuote).toHaveBeenLastCalledWith(
      "user-1",
      expect.anything(),
      expect.anything(),
      null,
    );
  });

  it("a simulação também passa pelo CSRF e pela sessão", async () => {
    const cross = await simulatePost(
      post(
        "/api/saas/assinaturas/simulacao",
        {},
        { "sec-fetch-site": "cross-site" },
      ),
    );
    expect(cross.status).toBe(403);
    expect(simulatePayment).not.toHaveBeenCalled();
    simulatePayment.mockResolvedValueOnce({ outcome: "pending" });
    const ok = await simulatePost(
      post("/api/saas/assinaturas/simulacao", {
        subscriptionId: "abcdefgh12",
        result: "pending",
      }),
    );
    expect(ok.status).toBe(200);
  });
});

describe("consulta do pagamento pendente (Bug-030)", () => {
  it("429 do limite diz quando tentar de novo (Retry-After)", async () => {
    refreshCheckout.mockRejectedValue(
      new HolderError("RATE_LIMITED", "Muitas tentativas.", {
        retryAfterSeconds: 17,
      }),
    );
    const res = await refreshPost(
      post("/api/saas/assinaturas/pagamento/atualizar", {
        subscriptionId: "sub-1",
      }),
    );
    expect(res.status).toBe(429);
    expect(res.headers.get("Retry-After")).toBe("17");
  });

  it("outros erros não ganham Retry-After", async () => {
    refreshCheckout.mockRejectedValue(
      new HolderError("NOT_HOLDER", "Não é o titular."),
    );
    const res = await refreshPost(
      post("/api/saas/assinaturas/pagamento/atualizar", {
        subscriptionId: "sub-1",
      }),
    );
    expect(res.status).toBe(403);
    expect(res.headers.get("Retry-After")).toBeNull();
  });
});
