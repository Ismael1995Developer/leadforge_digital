/**
 * Borda HTTP das rotas administrativas de versão (Feature-015.6.2) e do aceite
 * do titular: sessão Master, CSRF, produção fechada e mapeamento de erros. Os
 * serviços são simulados; as regras estão nos testes de integração.
 */

import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const requireMasterAdmin = vi.fn();
const requireSessionAuth = vi.fn();
const adminTransitions = vi.fn();
const adminReleases = vi.fn();
const acceptTransitionConsent = vi.fn();

vi.mock("@backend/lib/auth-guard", () => ({
  requireMasterAdmin: () => requireMasterAdmin(),
  requireSessionAuth: () => requireSessionAuth(),
}));
vi.mock("@backend/lib/saas-billing/version-admin", () => ({
  adminTransitions: (...args: unknown[]) => adminTransitions(...args),
  adminReleases: (...args: unknown[]) => adminReleases(...args),
}));
vi.mock("@backend/lib/saas-billing/version-consent", () => ({
  acceptTransitionConsent: (...args: unknown[]) =>
    acceptTransitionConsent(...args),
}));

import { ForbiddenError, UnauthorizedError } from "@backend/lib/api";
import { SaasBillingError } from "@backend/lib/saas-billing/types";
import { POST as consent } from "../assinaturas/transicao/consentir/route";
import { POST as releases } from "./liberacoes/route";
import { POST as transitions } from "./transicoes/route";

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
  requireMasterAdmin.mockResolvedValue({ id: "master-1", via: "session" });
  requireSessionAuth.mockResolvedValue({ id: "user-1", via: "session" });
});
afterEach(() => vi.unstubAllEnvs());

describe("POST /api/saas/admin/transicoes", () => {
  const url = "/api/saas/admin/transicoes";

  it("recusa pedido cross-site, sem Origin ou sem JSON antes de olhar a sessão", async () => {
    const refused: Record<string, string>[] = [
      { "sec-fetch-site": "cross-site" },
      { origin: "https://mal.example.test" },
      { "content-type": "text/plain" },
    ];
    for (const headers of refused) {
      expect((await transitions(post(url, {}, headers))).status).toBe(403);
    }
    expect(requireMasterAdmin).not.toHaveBeenCalled();
    expect(adminTransitions).not.toHaveBeenCalled();
  });

  it("sem sessão responde 401 e quem não é Master responde 403, sem chamar o serviço", async () => {
    requireMasterAdmin.mockRejectedValueOnce(new UnauthorizedError());
    expect((await transitions(post(url, {}))).status).toBe(401);
    requireMasterAdmin.mockRejectedValueOnce(new ForbiddenError());
    expect((await transitions(post(url, {}))).status).toBe(403);
    expect(adminTransitions).not.toHaveBeenCalled();
  });

  it("repassa corpo, autor e Idempotency-Key; erros saem sem detalhe interno", async () => {
    adminTransitions.mockResolvedValueOnce({ action: "simulate", results: [] });
    const res = await transitions(post(url, { action: "simulate" }));
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(adminTransitions).toHaveBeenCalledWith(
      "master-1",
      { body: { action: "simulate" }, idempotencyKey: "chave-de-teste-0001" },
      expect.objectContaining({ now: expect.any(Date) }),
    );

    adminTransitions.mockRejectedValueOnce(
      new SaasBillingError("TRANSITION_BLOCKED", "x", {
        blockers: [{ code: "promotion_active", detail: "interno" }],
      }),
    );
    const blocked = await transitions(post(url, {}));
    expect(blocked.status).toBe(409);
    expect(await blocked.json()).toMatchObject({
      code: "TRANSITION_BLOCKED",
      blockers: ["promotion_active"],
    });
    adminTransitions.mockRejectedValueOnce(new Error("senha do banco: abc123"));
    const boom = await transitions(post(url, {}));
    expect(boom.status).toBe(500);
    expect(JSON.stringify(await boom.json())).not.toContain("abc123");
  });
});

describe("POST /api/saas/admin/liberacoes", () => {
  const url = "/api/saas/admin/liberacoes";

  it("em produção responde 404 antes de olhar a sessão e sem chamar o serviço", async () => {
    vi.stubEnv("NODE_ENV", "production");
    const res = await releases(post(url, { action: "release" }));
    expect(res.status).toBe(404);
    expect(requireMasterAdmin).not.toHaveBeenCalled();
    expect(adminReleases).not.toHaveBeenCalled();
  });

  it("fora de produção exige CSRF e Master; repassa o corpo", async () => {
    expect(
      (await releases(post(url, {}, { "sec-fetch-site": "cross-site" })))
        .status,
    ).toBe(403);
    requireMasterAdmin.mockRejectedValueOnce(new ForbiddenError());
    expect((await releases(post(url, {}))).status).toBe(403);
    adminReleases.mockResolvedValueOnce({ action: "release", seq: 1 });
    expect((await releases(post(url, { action: "release" }))).status).toBe(200);
    expect(adminReleases).toHaveBeenCalledWith("master-1", {
      body: { action: "release" },
    });
  });
});

describe("POST /api/saas/assinaturas/transicao/consentir", () => {
  const url = "/api/saas/assinaturas/transicao/consentir";

  it("exige CSRF e sessão; devolve os erros do serviço", async () => {
    expect(
      (await consent(post(url, {}, { "sec-fetch-site": "cross-site" }))).status,
    ).toBe(403);
    requireSessionAuth.mockRejectedValueOnce(new UnauthorizedError());
    expect((await consent(post(url, {}))).status).toBe(401);
    expect(acceptTransitionConsent).not.toHaveBeenCalled();

    acceptTransitionConsent.mockRejectedValueOnce(
      new SaasBillingError("TRANSITION_STALE", "o plano mudou"),
    );
    expect((await consent(post(url, {}))).status).toBe(409);
    acceptTransitionConsent.mockRejectedValueOnce(
      new SaasBillingError("TRANSITION_EXPIRED", "venceu"),
    );
    expect((await consent(post(url, {}))).status).toBe(410);
    acceptTransitionConsent.mockRejectedValueOnce(
      new SaasBillingError("BILLING_DISABLED", "x"),
    );
    expect((await consent(post(url, {}))).status).toBe(404);
    acceptTransitionConsent.mockResolvedValueOnce({ accepted: true });
    expect((await consent(post(url, { a: 1 }))).status).toBe(200);
    expect(acceptTransitionConsent).toHaveBeenLastCalledWith(
      "user-1",
      { a: 1 },
      expect.objectContaining({ now: expect.any(Date) }),
    );
  });
});
