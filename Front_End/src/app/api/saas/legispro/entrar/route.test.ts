import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Feature-076.8 — "Continuar com o Google" no LegisPro passa por aqui.

const { auth, build } = vi.hoisted(() => ({
  auth: vi.fn(),
  build: vi.fn(),
}));
vi.mock("@/auth", () => ({ auth }));
vi.mock("@backend/lib/public-origin", () => ({
  authorizedRedirectOrigin: () => "https://painel.exemplo.test",
}));
vi.mock("@backend/lib/saas-legispro-bridge/owner-entry", () => ({
  buildLegisproOwnerEntry: build,
}));

import { GET } from "./route";

const KEYS = [
  "SOCIAL_LOGIN_GOOGLE_ENABLED",
  "AUTH_GOOGLE_ID",
  "AUTH_GOOGLE_SECRET",
  "SOCIAL_LOGIN_MICROSOFT_ENABLED",
  "AUTH_MICROSOFT_ENTRA_ID_ID",
  "AUTH_MICROSOFT_ENTRA_ID_SECRET",
] as const;
const saved = Object.fromEntries(KEYS.map((k) => [k, process.env[k]]));

function googleOn() {
  process.env.SOCIAL_LOGIN_GOOGLE_ENABLED = "true";
  process.env.AUTH_GOOGLE_ID = "google-client-exemplo";
  process.env.AUTH_GOOGLE_SECRET = "s".repeat(24);
}

async function go(query = "") {
  const res = await GET(
    new NextRequest(
      `https://painel.exemplo.test/api/saas/legispro/entrar${query}`,
    ),
  );
  return {
    status: res.status,
    location: new URL(res.headers.get("location")!),
  };
}

beforeEach(() => {
  for (const k of KEYS) delete process.env[k];
  auth.mockReset();
  build.mockReset();
});
afterEach(() => {
  for (const k of KEYS) {
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
  }
});

describe("ponte do LegisPro com `via` (076.8)", () => {
  it("sem sessão e Google ligado: vai ao login com o destino da ponte e via=google", async () => {
    googleOn();
    auth.mockResolvedValue(null);
    const { status, location } = await go("?via=google");
    expect(status).toBe(303);
    expect(location.pathname).toBe("/login");
    expect(location.searchParams.get("next")).toBe("/api/saas/legispro/entrar");
    expect(location.searchParams.get("via")).toBe("google");
  });

  it("`via` fora da lista ou de provedor desligado é ignorado", async () => {
    googleOn();
    auth.mockResolvedValue(null);
    for (const via of [
      "microsoft",
      "https://evil.test",
      "Google",
      "google&next=//evil.test",
    ]) {
      const { location } = await go(`?via=${encodeURIComponent(via)}`);
      expect(location.origin).toBe("https://painel.exemplo.test");
      expect(location.pathname).toBe("/login");
      expect(location.searchParams.get("via")).toBeNull();
      expect(location.searchParams.get("next")).toBe(
        "/api/saas/legispro/entrar",
      );
    }
  });

  it("Google desligado aqui: login normal, sem via", async () => {
    auth.mockResolvedValue(null);
    const { location } = await go("?via=google");
    expect(location.searchParams.get("via")).toBeNull();
  });

  it("com sessão, `via` não muda nada: o acesso do titular sai direto", async () => {
    googleOn();
    auth.mockResolvedValue({ user: { id: "u1" } });
    build.mockResolvedValue({
      ok: true,
      url: "https://legispro.exemplo.test/api/platform/owner/enter?token=x",
    });
    const { location } = await go("?via=google");
    expect(build).toHaveBeenCalledWith("u1");
    expect(location.origin).toBe("https://legispro.exemplo.test");
  });

  it("quem não é titular vai à página do plano, nunca ao LegisPro", async () => {
    googleOn();
    auth.mockResolvedValue({ user: { id: "u2" } });
    build.mockRejectedValue(new Error("HolderError"));
    const { location } = await go("?via=google");
    expect(location.origin).toBe("https://painel.exemplo.test");
    expect(location.pathname).toBe("/conta/plano");
  });
});
