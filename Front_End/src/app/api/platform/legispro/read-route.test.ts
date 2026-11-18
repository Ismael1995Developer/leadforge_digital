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

import { z } from "zod";
import { legisproReadRoute, legisproWriteRoute } from "./read-route";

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

describe("legisproWriteRoute (Feature-044)", () => {
  const schema = z.object({ title: z.string().min(3) }).strict();
  const write = (body: unknown) =>
    new NextRequest(
      "http://lf.test/api/platform/legispro/sugestoes?tenantSlug=org-abc123",
      {
        method: "POST",
        headers: { "x-platform-secret": "certo" },
        body: JSON.stringify(body),
      },
    );

  it("corpo inválido ou com campo a mais: 400 e nada é gravado", async () => {
    const run = vi.fn();
    expect(
      (await legisproWriteRoute(write({ title: "x" }), "s", schema, run))
        .status,
    ).toBe(400);
    expect(
      (
        await legisproWriteRoute(
          write({ title: "boa", org: "outra" }),
          "s",
          schema,
          run,
        )
      ).status,
    ).toBe(400);
    expect(run).not.toHaveBeenCalled();
  });

  it("grava para a organização do slug e devolve o resultado", async () => {
    const run = vi.fn(async () => ({ id: "i1" }));
    const res = await legisproWriteRoute(
      write({ title: "boa" }),
      "s",
      schema,
      run,
    );
    expect(res.status).toBe(200);
    expect(run).toHaveBeenCalledWith({ marker: "db" }, "abc123", {
      title: "boa",
    });
    expect(await res.json()).toEqual({ id: "i1" });
  });

  it("erro de domínio volta com o status e a mensagem dele; o resto é 503 genérico", async () => {
    const limited = Object.assign(
      new Error("Limite de sugestões por dia atingido."),
      {
        status: 429,
      },
    );
    const r1 = await legisproWriteRoute(
      write({ title: "boa" }),
      "s",
      schema,
      async () => {
        throw limited;
      },
    );
    expect(r1.status).toBe(429);
    expect((await r1.json()).error).toBe(
      "Limite de sugestões por dia atingido.",
    );
    const r2 = await legisproWriteRoute(
      write({ title: "boa" }),
      "s",
      schema,
      async () => {
        throw new Error("detalhe interno do banco");
      },
    );
    expect(r2.status).toBe(503);
    expect(JSON.stringify(await r2.json())).not.toContain("detalhe interno");
  });
});
