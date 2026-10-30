/**
 * `requireFinance` traduzindo papel + concessão (2026-10-08). Regras puras,
 * com sessão, espaço e concessões stubados. A prova ponta a ponta pelas rotas
 * Next saiu com elas na Fase 11 (Feature-003.1); hoje o Postgres de verdade
 * cobre as concessões em `access-grants.consolidated.integration.test.ts` e o
 * 401 das rotas Nest em `financeiro/financeiro.contract.integration.test.ts`.
 */

import { beforeEach, describe, expect, it, vi } from "vitest";
import { ForbiddenError } from "@backend/lib/api";
import { SPACES } from "@backend/lib/spaces/config";

vi.mock("@backend/lib/auth-guard", () => ({ requireAuth: vi.fn() }));
vi.mock("@backend/lib/spaces/server", () => ({ getActiveSpace: vi.fn() }));
vi.mock("@backend/lib/tenant/ownership", () => ({ getAdminAccess: vi.fn() }));
vi.mock("./tenant", () => ({
  assertFinanceTenantId: vi.fn(async (c: { tenantId: string }) => c.tenantId),
}));
vi.mock("@backend/lib/auditoria/repository", () => ({
  recordActivity: vi.fn(),
}));
vi.mock("./access-grants", () => ({ activeFinanceGrants: vi.fn() }));

import { requireAuth } from "@backend/lib/auth-guard";
import { getActiveSpace } from "@backend/lib/spaces/server";
import { getAdminAccess } from "@backend/lib/tenant/ownership";
import { recordActivity } from "@backend/lib/auditoria/repository";
import { activeFinanceGrants } from "./access-grants";
import { requireFinance } from "./authz";

type Cap = "READ" | "WRITE" | "SENSITIVE";

function concede(...caps: Cap[]) {
  vi.mocked(activeFinanceGrants).mockResolvedValue(new Set(caps));
}

function agente() {
  vi.mocked(requireAuth).mockResolvedValue({
    id: "agente",
    role: "colaborador",
    via: "api-key",
    tenantId: "t1",
  });
}

function pessoa(role: "admin" | "colaborador", owner = false) {
  const user = { id: `p-${role}`, role, via: "session" as const };
  vi.mocked(requireAuth).mockResolvedValue(user);
  vi.mocked(getAdminAccess).mockResolvedValue({
    user,
    tenantId: "t1",
    master: false,
    owner,
    crossTenant: false,
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(getActiveSpace).mockResolvedValue(SPACES.marketing);
  concede();
});

describe("chave de API do agente", () => {
  it("rota que não aceita chave recusa mesmo com concessão total", async () => {
    agente();
    concede("READ", "WRITE", "SENSITIVE");
    await expect(requireFinance("read")).rejects.toThrow(/não aceita chave/);
    // A recusa entra na trilha dizendo por onde veio.
    const evento = vi.mocked(recordActivity).mock.calls[0][0];
    expect(evento.result).toBe("DENIED");
    expect(evento.changes).toContainEqual({
      field: "via",
      from: null,
      to: "api-key",
    });
  });

  it("sem concessão: 403, mesmo em rota que aceita chave", async () => {
    agente();
    await expect(requireFinance("read", { apiKey: true })).rejects.toThrow(
      ForbiddenError,
    );
  });

  it("leitura concedida: lê, não escreve", async () => {
    agente();
    concede("READ");
    await expect(
      requireFinance("read", { apiKey: true }),
    ).resolves.toBeTruthy();
    await expect(requireFinance("write", { apiKey: true })).rejects.toThrow(
      ForbiddenError,
    );
  });

  it("escrita concedida: escreve; salário só com a permissão sensível", async () => {
    agente();
    concede("READ", "WRITE");
    const acesso = await requireFinance("write", { apiKey: true });
    expect(acesso.sensitive).toBe(false);
    expect(acesso.owner).toBe(false);
    await expect(requireFinance("sensitive", { apiKey: true })).rejects.toThrow(
      /concedida a este agente/,
    );

    concede("READ", "WRITE", "SENSITIVE");
    const comSalario = await requireFinance("sensitive", { apiKey: true });
    expect(comSalario.sensitive).toBe(true);
  });

  it("o tenant é o da chave e o papel nunca vale", async () => {
    agente();
    concede("READ");
    const acesso = await requireFinance("read", { apiKey: true });
    expect(acesso.tenantId).toBe("t1");
    expect(getAdminAccess).not.toHaveBeenCalled();
  });
});

describe("pessoa com login", () => {
  it("colaborador entra só por concessão", async () => {
    pessoa("colaborador");
    await expect(requireFinance("read")).rejects.toThrow(ForbiddenError);
    concede("READ");
    await expect(requireFinance("read")).resolves.toBeTruthy();
    await expect(requireFinance("write")).rejects.toThrow(ForbiddenError);
  });

  it("administrador opera pelo papel, mas salário só com a permissão", async () => {
    pessoa("admin");
    await expect(requireFinance("write")).resolves.toBeTruthy();
    await expect(requireFinance("sensitive")).rejects.toThrow(
      /quem ele liberar/,
    );
    concede("READ", "SENSITIVE");
    expect((await requireFinance("sensitive")).sensitive).toBe(true);
  });

  it("dono vê tudo sem concessão nenhuma", async () => {
    pessoa("admin", true);
    expect((await requireFinance("sensitive")).sensitive).toBe(true);
  });
});
