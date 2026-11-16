import { createHmac } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";

const findOrg = vi.fn();
const findUser = vi.fn();
vi.mock("@backend/lib/prisma", () => ({
  prisma: {
    saasOrganization: { findUnique: (...a: unknown[]) => findOrg(...a) },
    user: { findUnique: (...a: unknown[]) => findUser(...a) },
  },
}));
const resolveHolder = vi.fn();
vi.mock("../saas-billing/holder", () => ({
  resolveHolder: (...a: unknown[]) => resolveHolder(...a),
}));
const consume = vi.fn();
vi.mock("@backend/lib/rate-limit-store", () => ({
  consumeSharedRateLimit: (...a: unknown[]) => consume(...a),
}));
const logEvent = vi.fn();
vi.mock("@backend/lib/comercial/eventos", () => ({
  logCommercialEvent: (...a: unknown[]) => logEvent(...a),
}));

import { organizationTenantSlug } from "../saas-signup/organization-tenant";
import {
  buildLegisproOwnerEntry,
  legisproPublicUrl,
  LEGISPRO_PRODUCTION_URL,
  OWNER_TOKEN_TTL_S,
  signOwnerToken,
} from "./owner-entry";

const SECRET = "segredo-da-plataforma-ficticio";
const ENV = {
  LEGISPRO_PLATFORM_SECRET: SECRET,
  LEGISPRO_PUBLIC_URL: "https://legispro.example.test/",
  LEGISPRO_BRIDGE_URL: "https://legispro-interno.example.test",
};
const NOW = new Date("2032-03-10T15:00:00.000Z");
const ORG = "orgcuid1234567890abcdef";

const run = (over: Record<string, unknown> = {}) =>
  buildLegisproOwnerEntry("user1", {
    env: ENV,
    now: () => NOW,
    sync: (async () => ({ kind: "synced", ownerCreated: false })) as never,
    ...over,
  });

beforeEach(() => {
  findOrg.mockReset().mockResolvedValue({
    id: ORG,
    tenantId: "tenant1",
    products: [{ id: "p1" }],
  });
  findUser.mockReset().mockResolvedValue({ email: "Dona@Escritorio.TEST" });
  resolveHolder.mockReset().mockResolvedValue({ organizationId: ORG });
  consume.mockReset().mockResolvedValue({ ok: true });
  logEvent.mockReset().mockResolvedValue(undefined);
});

describe("legisproPublicUrl", () => {
  it("só https (ou http em loopback), sem barra final", () => {
    expect(legisproPublicUrl({ LEGISPRO_PUBLIC_URL: "https://a.test/" })).toBe(
      "https://a.test",
    );
    expect(
      legisproPublicUrl({ LEGISPRO_PUBLIC_URL: "http://localhost:3300" }),
    ).toBe("http://localhost:3300");
    for (const bad of ["http://a.test", "javascript:alert(1)", "lixo", ""]) {
      expect(legisproPublicUrl({ LEGISPRO_PUBLIC_URL: bad })).toBeNull();
    }
    expect(legisproPublicUrl({})).toBeNull();
  });

  it("Bug-032: em produção nunca manda o cliente para endereço local", () => {
    const prod = (value?: string) =>
      legisproPublicUrl({ NODE_ENV: "production", LEGISPRO_PUBLIC_URL: value });
    for (const local of [
      "http://localhost:3300",
      "http://127.0.0.1:3000",
      "https://localhost",
      "http://legispro.test",
      "lixo",
      "",
      undefined,
    ]) {
      expect(prod(local)).toBe(LEGISPRO_PRODUCTION_URL);
    }
    expect(prod("https://legispro.leadforgedigital.com.br/")).toBe(
      "https://legispro.leadforgedigital.com.br",
    );
    expect(LEGISPRO_PRODUCTION_URL).toBe(
      "https://legispro.leadforgedigital.com.br",
    );
  });
});

describe("buildLegisproOwnerEntry (033.D2)", () => {
  it("sem segredo ou URL pública: desabilitado, e nada é consultado", async () => {
    expect(await run({ env: {} })).toEqual({ ok: false, reason: "disabled" });
    expect(await run({ env: { LEGISPRO_PLATFORM_SECRET: SECRET } })).toEqual({
      ok: false,
      reason: "disabled",
    });
    expect(resolveHolder).not.toHaveBeenCalled();
  });

  it("emite o link com token de 5 minutos, amarrado ao usuário e ao escritório", async () => {
    const result = await run();
    if (!result.ok) throw new Error(result.reason);
    const url = new URL(result.url);
    expect(url.origin).toBe("https://legispro.example.test");
    expect(url.pathname).toBe("/api/platform/owner/enter");
    const token = url.searchParams.get("token")!;
    expect(result.url).not.toContain(SECRET);
    const [body, sig] = token.split(".") as [string, string];
    const payload = JSON.parse(Buffer.from(body, "base64url").toString("utf8"));
    expect(payload).toMatchObject({
      aud: "owner",
      tenantSlug: organizationTenantSlug(ORG),
      userEmail: "dona@escritorio.test",
      iat: Math.floor(NOW.getTime() / 1000),
    });
    expect(payload.exp - payload.iat).toBe(OWNER_TOKEN_TTL_S);
    expect(OWNER_TOKEN_TTL_S).toBe(300);
    expect(payload.jti).toMatch(/^[A-Za-z0-9_-]{20,}$/);
    // assinatura com a chave derivada `:owner`; a chave pura (suporte) não serve
    const good = createHmac("sha256", `${SECRET}:owner`)
      .update(body)
      .digest("base64url");
    const supportKey = createHmac("sha256", SECRET)
      .update(body)
      .digest("base64url");
    expect(sig).toBe(good);
    expect(sig).not.toBe(supportKey);
  });

  it("cada pedido tem um jti novo (uso único por token)", async () => {
    const a = await run();
    const b = await run();
    if (!a.ok || !b.ok) throw new Error("falhou");
    const jti = (u: string) =>
      JSON.parse(
        Buffer.from(
          new URL(u).searchParams.get("token")!.split(".")[0]!,
          "base64url",
        ).toString("utf8"),
      ).jti;
    expect(jti(a.url)).not.toBe(jti(b.url));
  });

  it("organização sem o LegisPro, sem escritório ou com a sincronização falhando", async () => {
    findOrg.mockResolvedValueOnce({ id: ORG, tenantId: "t", products: [] });
    expect(await run()).toEqual({ ok: false, reason: "no_product" });
    findOrg.mockResolvedValueOnce({
      id: ORG,
      tenantId: null,
      products: [{ id: "p" }],
    });
    expect(await run()).toEqual({ ok: false, reason: "not_provisioned" });
    expect(
      await run({
        sync: async () => ({ kind: "failed", reason: "unreachable" }),
      }),
    ).toEqual({ ok: false, reason: "legispro_unavailable" });
  });

  it("sincroniza o escritório antes de emitir (ponte que esteve inerte)", async () => {
    const sync = vi.fn(async () => ({ kind: "synced", ownerCreated: true }));
    await run({ sync });
    expect(sync).toHaveBeenCalledWith(ORG);
  });

  it("limite por usuário e erro do titular propagam", async () => {
    consume.mockResolvedValueOnce({ ok: false });
    expect(await run()).toEqual({ ok: false, reason: "rate_limited" });
    resolveHolder.mockRejectedValueOnce(
      Object.assign(new Error("Acesso negado."), { status: 403 }),
    );
    await expect(run()).rejects.toThrow("Acesso negado.");
  });

  it("a trilha não guarda e-mail nem token", async () => {
    await run();
    const serialized = JSON.stringify(logEvent.mock.calls);
    expect(serialized).not.toContain("escritorio.test");
    expect(serialized).not.toContain("token=");
  });
});

describe("signOwnerToken", () => {
  it("é determinístico para o mesmo conteúdo e muda com a chave", () => {
    const payload = {
      aud: "owner" as const,
      jti: "j".repeat(24),
      tenantSlug: "org-abc",
      userEmail: "a@b.test",
      iat: 1,
      exp: 301,
    };
    expect(signOwnerToken(payload, "k1")).toBe(signOwnerToken(payload, "k1"));
    expect(signOwnerToken(payload, "k1")).not.toBe(
      signOwnerToken(payload, "k2"),
    );
  });
});
