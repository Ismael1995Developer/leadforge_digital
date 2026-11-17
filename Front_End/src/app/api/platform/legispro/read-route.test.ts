import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const platformSecretValid = vi.fn();
const organizationFor = vi.fn();
const rateLimit = vi.fn();

vi.mock("@backend/lib/prisma", () => ({ prisma: { marker: "db" } }));
vi.mock("@backend/lib/saas-legispro-bridge/platform-auth", () => ({
  platformSecretValid: (v: unknown) => platformSecretValid(v),
}));
vi.mock("@backend/lib/saas-legispro-bridge/organization", () => ({
  legisproOrganizationForSlug: (_db: unknown, slug: unknown) =>
    organizationFor(slug),
}));
vi.mock("@backend/lib/rate-limit-store", () => ({
  consumeSharedRateLimit: () => rateLimit(),
}));
vi.mock("@backend/lib/observability/logger", () => ({
  logWarn: vi.fn(async () => undefined),
}));

import { legisproReadRoute } from "./read-route";

const req = (slug = "org-abc123", secret = "certo") =>
  new NextRequest(
    `http://lf.test/api/platform/legispro/plano?tenantSlug=${slug}`,
    { headers: { "x-platform-secret": secret } },
  );

beforeEach(() => {
  platformSecretValid.mockReset().mockReturnValue(true);
  organizationFor.mockReset().mockResolvedValue("abc123");
  rateLimit.mockReset().mockResolvedValue({ ok: true });
});

describe("legisproReadRoute", () => {
  it("segredo errado: 401 e nada é lido", async () => {
    platformSecretValid.mockReturnValue(false);
    const load = vi.fn();
    const res = await legisproReadRoute(
      req("org-abc123", "errado"),
      "plano",
      load,
    );
    expect(res.status).toBe(401);
    expect(load).not.toHaveBeenCalled();
    expect(organizationFor).not.toHaveBeenCalled();
  });

  it("slug sem organização do Legispro: 404 sem dados", async () => {
    organizationFor.mockResolvedValue(null);
    const load = vi.fn();
    const res = await legisproReadRoute(req("org-outra"), "plano", load);
    expect(res.status).toBe(404);
    expect(load).not.toHaveBeenCalled();
  });

  it("lê só a organização resolvida pelo slug, sem cache", async () => {
    const load = vi.fn(async () => ({ invoices: [] }));
    const res = await legisproReadRoute(req(), "plano", load);
    expect(res.status).toBe(200);
    expect(load).toHaveBeenCalledWith({ marker: "db" }, "abc123");
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(await res.json()).toEqual({ invoices: [] });
  });

  it("teto de chamadas: 429", async () => {
    rateLimit.mockResolvedValue({ ok: false });
    const res = await legisproReadRoute(req(), "plano", vi.fn());
    expect(res.status).toBe(429);
  });

  it("falha na leitura: 503 genérico, sem detalhe do erro", async () => {
    const res = await legisproReadRoute(req(), "plano", async () => {
      throw new Error("detalhe interno do banco");
    });
    expect(res.status).toBe(503);
    expect(JSON.stringify(await res.json())).not.toContain("detalhe interno");
  });
});
