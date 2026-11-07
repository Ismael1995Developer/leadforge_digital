/**
 * Borda HTTP das rotas de mudança de plano e complementos (Feature-015.5):
 * sessão, CSRF e mapeamento de erros. O serviço é simulado; as regras estão em
 * `self-service.integration.test.ts`.
 */

import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const requireSessionAuth = vi.fn();
const requestChange = vi.fn();
const getChangeQuote = vi.fn();

vi.mock("@backend/lib/auth-guard", () => ({
  requireSessionAuth: () => requireSessionAuth(),
}));
vi.mock("@backend/lib/saas-billing/change-service", () => ({
  requestChange: (...args: unknown[]) => requestChange(...args),
  getChangeQuote: (...args: unknown[]) => getChangeQuote(...args),
}));

import { UnauthorizedError } from "@backend/lib/api";
import { SaasBillingError } from "@backend/lib/saas-billing/types";
import { GET as quoteGet } from "./cotacao/route";
import { POST } from "./route";

const ORIGIN = "http://localhost:3000";

function post(body: unknown, headers: Record<string, string> = {}) {
  return new NextRequest(`${ORIGIN}/api/saas/assinaturas/alteracoes`, {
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

describe("POST /api/saas/assinaturas/alteracoes", () => {
  it("recusa pedido cross-site, sem Origin ou sem JSON antes de olhar a sessão", async () => {
    const refused: Record<string, string>[] = [
      { "sec-fetch-site": "cross-site" },
      { origin: "https://mal.example.test" },
      { "content-type": "text/plain" },
    ];
    for (const headers of refused) {
      expect((await POST(post({}, headers))).status).toBe(403);
    }
    expect(requireSessionAuth).not.toHaveBeenCalled();
    expect(requestChange).not.toHaveBeenCalled();
  });

  it("sem sessão responde 401", async () => {
    requireSessionAuth.mockRejectedValue(new UnauthorizedError());
    expect((await POST(post({}))).status).toBe(401);
    expect(requestChange).not.toHaveBeenCalled();
  });

  it("repassa corpo e Idempotency-Key; 201 ao criar e 200 ao repetir, sem cache", async () => {
    requestChange.mockResolvedValueOnce({ created: true, changeId: "c" });
    const created = await POST(post({ action: "plan_change_cancel" }));
    expect(created.status).toBe(201);
    expect(created.headers.get("cache-control")).toBe("no-store");
    expect(requestChange).toHaveBeenCalledWith(
      "user-1",
      {
        body: { action: "plan_change_cancel" },
        idempotencyKey: "chave-de-teste-0001",
      },
      expect.objectContaining({ now: expect.any(Date) }),
    );
    requestChange.mockResolvedValueOnce({ created: false, changeId: "c" });
    expect((await POST(post({}))).status).toBe(200);
  });

  it("traduz os erros sem vazar detalhe", async () => {
    for (const [code, status] of [
      ["CHANGE_LOCKED", 409],
      ["ADDON_INCOMPATIBLE", 409],
      ["QUOTE_EXPIRED", 410],
      ["SUBSCRIPTION_NOT_FOUND", 404],
      ["BILLING_DISABLED", 404],
    ] as const) {
      requestChange.mockRejectedValueOnce(new SaasBillingError(code, "x"));
      expect((await POST(post({}))).status).toBe(status);
    }
    requestChange.mockRejectedValueOnce(new Error("senha do banco: abc123"));
    const boom = await POST(post({}));
    expect(boom.status).toBe(500);
    expect(JSON.stringify(await boom.json())).not.toContain("abc123");
  });
});

describe("GET /api/saas/assinaturas/alteracoes/cotacao", () => {
  it("exige sessão e repassa só os três parâmetros", async () => {
    requireSessionAuth.mockRejectedValueOnce(new UnauthorizedError());
    const url = `${ORIGIN}/api/saas/assinaturas/alteracoes/cotacao?subscriptionId=abcdefgh12&action=plan_change&target=premium&organizationId=outra&amountCents=1`;
    expect((await quoteGet(new NextRequest(url))).status).toBe(401);
    expect(getChangeQuote).not.toHaveBeenCalled();

    getChangeQuote.mockResolvedValueOnce({ quote: {}, quoteHash: "h" });
    expect((await quoteGet(new NextRequest(url))).status).toBe(200);
    expect(getChangeQuote).toHaveBeenCalledWith(
      "user-1",
      {
        subscriptionId: "abcdefgh12",
        action: "plan_change",
        target: "premium",
      },
      expect.anything(),
    );
  });
});
