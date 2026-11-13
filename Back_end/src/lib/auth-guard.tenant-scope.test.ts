/**
 * Bug-021, I.3 — `requireTenantAuth`, `withTenantScope` e o escopo lido por
 * tenant e espaço (decisões T1, T2, T4 e T5 da Feature-017, seção 14.12).
 * Unitário: principal e classificador dublados; o caminho real (banco, Nest)
 * está em `saas-signup/isolation.tenant-scope.integration.test.ts`.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/auth", () => ({ auth: vi.fn() }));
vi.mock("@backend/lib/prisma", () => ({ prisma: {} }));
vi.mock("next/headers", () => ({
  // Cookie e header forjados: o escopo tem de ignorá-los.
  cookies: vi.fn(async () => ({ get: () => ({ value: "solar" }) })),
  headers: vi.fn(async () => new Headers({ "x-leadforge-space": "myfamily" })),
}));
vi.mock("@backend/lib/auth/request-principal", () => ({
  API_SPACE_HEADER: "x-leadforge-space",
  getRequestPrincipal: vi.fn(),
  readRequestHeader: vi.fn(async () => "myfamily"),
}));
vi.mock("@backend/lib/tenant/actor-tenancy", () => ({
  resolveActorTenancy: vi.fn(),
}));
// Feature-030: sessão de suporte do Master (por padrão, nenhuma).
vi.mock("@backend/lib/saas-master-access/session", () => ({
  currentFlowSupport: vi.fn(async () => null),
}));

import { ForbiddenError, UnauthorizedError } from "@backend/lib/api-errors";
import { getRequestPrincipal } from "@backend/lib/auth/request-principal";
import { resolveActorTenancy } from "@backend/lib/tenant/actor-tenancy";
import { currentFlowSupport } from "@backend/lib/saas-master-access/session";
import { getCurrentTenantId } from "@backend/lib/tenant/context";
import {
  activeTenantScope,
  markTenantScope,
  runInTenantScope,
  tenantScopeFor,
} from "@backend/lib/tenant/scope-store";
import {
  getActiveSpaceId,
  getAllowedSpaceIds,
} from "@backend/lib/spaces/server";
import {
  requireAdmin,
  requireAuth,
  requireMasterAdmin,
  requireTenantAuth,
  SAAS_API_KEY_BLOCKED_MESSAGE,
  withTenantScope,
} from "./auth-guard";

const principal = getRequestPrincipal as unknown as ReturnType<typeof vi.fn>;
const tenancy = resolveActorTenancy as unknown as ReturnType<typeof vi.fn>;

const AGENCIA = { kind: "agency", tenantId: "leadforge", basis: "master" };
const TENANT_A = {
  kind: "tenant",
  tenantId: "org-a",
  basis: "single_membership",
};

/** Sessão com claims forjados: tenantId e papel do JWT não são autoridade. */
function sessao(id = "user-a") {
  return { id, via: "session", role: "admin", tenantId: "leadforge" };
}

beforeEach(() => {
  principal.mockReset();
  tenancy.mockReset();
});

describe("requireTenantAuth", () => {
  it("sem identidade → 401", async () => {
    principal.mockResolvedValue(null);
    await expect(requireTenantAuth()).rejects.toBeInstanceOf(UnauthorizedError);
  });

  it("agência → kind agency, sem escopo", async () => {
    principal.mockResolvedValue(sessao("master"));
    tenancy.mockResolvedValue(AGENCIA);
    await expect(requireTenantAuth()).resolves.toMatchObject({
      kind: "agency",
      user: { id: "master" },
    });
  });

  it("tenant por sessão → escopo com o tenant do CLASSIFICADOR e marketing (D37)", async () => {
    principal.mockResolvedValue(sessao());
    tenancy.mockResolvedValue(TENANT_A);
    const auth = await requireTenantAuth();
    expect(auth.kind).toBe("tenant");
    if (auth.kind !== "tenant") return;
    // O JWT dizia leadforge: ignorado.
    expect(auth.scope).toEqual({
      userId: "user-a",
      tenantId: "org-a",
      space: "marketing",
    });
  });

  it("tenant por chave de API → 403 (T4)", async () => {
    principal.mockResolvedValue({
      id: "agente",
      via: "api-key",
      tenantId: "org-a",
    });
    tenancy.mockResolvedValue({ ...TENANT_A, basis: "api_key" });
    await expect(requireTenantAuth()).rejects.toThrow(
      SAAS_API_KEY_BLOCKED_MESSAGE,
    );
  });

  it.each([
    "no_membership",
    "membership_revoked",
    "multiple_memberships",
    "user_inactive",
    "signup_not_provisioned",
    "draft_with_agency_membership",
    "tenant_not_linked",
  ])("denied (%s) → 403", async (reason) => {
    principal.mockResolvedValue(sessao());
    tenancy.mockResolvedValue({ kind: "denied", reason });
    await expect(requireTenantAuth()).rejects.toBeInstanceOf(ForbiddenError);
  });

  it("falha de leitura do classificador → erro comum (500), nunca acesso", async () => {
    principal.mockResolvedValue(sessao());
    tenancy.mockResolvedValue({ kind: "denied", reason: "lookup_failed" });
    const erro = await requireTenantAuth().catch((e: unknown) => e);
    expect(erro).toBeInstanceOf(Error);
    expect(erro).not.toBeInstanceOf(ForbiddenError);
  });
});

describe("withTenantScope", () => {
  it("tenant: dentro do handler, tenant e espaço vêm do escopo; cookie, header e JWT ignorados", async () => {
    principal.mockResolvedValue(sessao());
    tenancy.mockResolvedValue(TENANT_A);
    const visto = await withTenantScope(async () => ({
      tenant: await getCurrentTenantId(),
      espaco: await getActiveSpaceId(),
      espacos: await getAllowedSpaceIds(),
    }));
    expect(visto).toEqual({
      tenant: "org-a",
      espaco: "marketing",
      espacos: ["marketing"],
    });
    expect(activeTenantScope()).toBeNull();
  });

  it("tenant: fora do handler, as mesmas funções voltam a negar (I.2)", async () => {
    principal.mockResolvedValue(sessao());
    tenancy.mockResolvedValue(TENANT_A);
    await withTenantScope(async () => undefined);
    await expect(getCurrentTenantId()).rejects.toBeInstanceOf(ForbiddenError);
    await expect(getActiveSpaceId()).rejects.toBeInstanceOf(ForbiddenError);
  });

  it("a liberação não concede privilégio: requireAuth, requireAdmin e requireMasterAdmin negam tenant dentro do escopo (T5)", async () => {
    principal.mockResolvedValue(sessao());
    tenancy.mockResolvedValue(TENANT_A);
    await withTenantScope(async () => {
      await expect(requireAuth()).rejects.toBeInstanceOf(ForbiddenError);
      await expect(requireAdmin()).rejects.toBeInstanceOf(ForbiddenError);
      await expect(requireMasterAdmin()).rejects.toBeInstanceOf(ForbiddenError);
    });
  });

  it("agência: o handler roda sem escopo; tenant e espaço seguem o caminho atual", async () => {
    principal.mockResolvedValue(sessao("master"));
    tenancy.mockResolvedValue(AGENCIA);
    const visto = await withTenantScope(async (auth) => ({
      kind: auth.kind,
      escopo: activeTenantScope(),
      tenant: await getCurrentTenantId(),
    }));
    expect(visto).toEqual({
      kind: "agency",
      escopo: null,
      tenant: "leadforge",
    });
  });

  it("duas requisições concorrentes não misturam o escopo", async () => {
    tenancy.mockImplementation(async (p: { id: string }) =>
      p.id === "user-a"
        ? TENANT_A
        : { kind: "tenant", tenantId: "org-b", basis: "single_membership" },
    );
    const rodar = (id: string, atraso: number) =>
      runInTenantScope(
        { userId: id, tenantId: `escopo-de-${id}`, space: "marketing" },
        async () => {
          await new Promise((r) => setTimeout(r, atraso));
          return activeTenantScope()?.tenantId;
        },
      );
    const [a, b] = await Promise.all([rodar("user-a", 20), rodar("user-b", 5)]);
    expect([a, b]).toEqual(["escopo-de-user-a", "escopo-de-user-b"]);
  });
});

describe("escopo × principal", () => {
  it("escopo de outro usuário → erro (falha fechada), nunca o tenant dele", async () => {
    await runInTenantScope(
      { userId: "outro", tenantId: "org-x", space: "marketing" },
      async () => {
        expect(() => tenantScopeFor({ id: "user-a", via: "session" })).toThrow(
          /divergente/,
        );
        principal.mockResolvedValue(sessao("user-a"));
        await expect(getCurrentTenantId()).rejects.toThrow(/divergente/);
      },
    );
  });

  it("escopo nunca vale para chave de API, mesmo do mesmo id", () => {
    runInTenantScope(
      { userId: "agente", tenantId: "org-a", space: "marketing" },
      () => {
        expect(() => tenantScopeFor({ id: "agente", via: "api-key" })).toThrow(
          /divergente/,
        );
      },
    );
  });

  it("markTenantScope fora de um contexto de requisição lança", () => {
    expect(() =>
      markTenantScope({ userId: "u", tenantId: "t", space: "marketing" }),
    ).toThrow(/contexto/);
  });

  it("o escopo gravado é imutável", () => {
    runInTenantScope({ userId: "u", tenantId: "t", space: "marketing" }, () => {
      const s = activeTenantScope()!;
      expect(Object.isFrozen(s)).toBe(true);
    });
  });
});

describe("requireTenantAuth — modo suporte do Master (Feature-030)", () => {
  const support = currentFlowSupport as unknown as ReturnType<typeof vi.fn>;

  it("Master com sessão de suporte válida lê o tenant escolhido, marcado support", async () => {
    principal.mockResolvedValue(sessao("master"));
    tenancy.mockResolvedValue(AGENCIA);
    support.mockResolvedValueOnce({
      sessionId: "s1",
      organizationId: "org-x",
      organizationName: "X",
      tenantId: "tenant-x",
      expiresAt: new Date(Date.now() + 60_000),
    });
    await expect(requireTenantAuth()).resolves.toMatchObject({
      kind: "tenant",
      support: true,
      scope: { tenantId: "tenant-x", userId: "master" },
    });
    expect(support).toHaveBeenCalledWith("master");
  });

  it("sem sessão de suporte a agência segue agência", async () => {
    principal.mockResolvedValue(sessao("master"));
    tenancy.mockResolvedValue(AGENCIA);
    support.mockResolvedValueOnce(null);
    await expect(requireTenantAuth()).resolves.toMatchObject({
      kind: "agency",
    });
  });

  it("chave de API nunca entra em modo suporte", async () => {
    principal.mockResolvedValue({ ...sessao("master"), via: "api-key" });
    tenancy.mockResolvedValue(AGENCIA);
    support.mockClear();
    await expect(requireTenantAuth()).resolves.toMatchObject({
      kind: "agency",
    });
    expect(support).not.toHaveBeenCalled();
  });

  it("tenant comum não consulta suporte", async () => {
    principal.mockResolvedValue(sessao("user-a"));
    tenancy.mockResolvedValue(TENANT_A);
    support.mockClear();
    await requireTenantAuth();
    expect(support).not.toHaveBeenCalled();
  });
});
