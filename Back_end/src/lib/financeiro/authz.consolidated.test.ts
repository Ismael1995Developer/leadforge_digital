/**
 * `requireConsolidatedFinance` (Feature-005): a matriz de quem vê os totais
 * somados dos espaços da empresa. Sessão, tenant e concessões stubados — a
 * prova com Postgres está na integração do serviço consolidado.
 */

import { beforeEach, describe, expect, it, vi } from "vitest";
import { ForbiddenError, UnauthorizedError } from "@backend/lib/api";

vi.mock("@backend/lib/auth-guard", () => ({ requireAuth: vi.fn() }));
vi.mock("@backend/lib/spaces/server", () => ({ getActiveSpace: vi.fn() }));
vi.mock("@backend/lib/tenant/ownership", () => ({ getAdminAccess: vi.fn() }));
vi.mock("./tenant", () => ({
  assertFinanceTenantId: vi.fn(async (c: { tenantId: string }) => c.tenantId),
}));
vi.mock("@backend/lib/auditoria/repository", () => ({
  recordActivity: vi.fn(),
}));
vi.mock("./access-grants", () => ({
  activeFinanceGrants: vi.fn(),
  hasConsolidatedGrant: vi.fn(),
}));

import { requireAuth } from "@backend/lib/auth-guard";
import { getAdminAccess } from "@backend/lib/tenant/ownership";
import { recordActivity } from "@backend/lib/auditoria/repository";
import { hasConsolidatedGrant } from "./access-grants";
import {
  canViewConsolidatedFinance,
  requireConsolidatedFinance,
} from "./authz";

function agente(opts: { tenantId?: string; concessao: boolean }) {
  vi.mocked(requireAuth).mockResolvedValue({
    id: "agente",
    role: "colaborador",
    via: "api-key",
    tenantId: opts.tenantId,
  });
  vi.mocked(hasConsolidatedGrant).mockResolvedValue(opts.concessao);
}

function pessoa(
  role: "admin" | "colaborador",
  extra: { owner?: boolean; master?: boolean } = {},
) {
  const user = { id: `p-${role}`, role, via: "session" as const };
  vi.mocked(requireAuth).mockResolvedValue(user);
  vi.mocked(getAdminAccess).mockResolvedValue({
    user,
    tenantId: "t1",
    master: extra.master ?? false,
    owner: extra.owner ?? false,
    crossTenant: false,
  });
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("pessoas, pela sessão", () => {
  it("dono da conta vê, com folha e lucro nos totais", async () => {
    pessoa("admin", { owner: true });
    const access = await requireConsolidatedFinance();
    expect(access).toMatchObject({ tenantId: "t1", canSeeSensitive: true });
    expect(recordActivity).not.toHaveBeenCalled();
  });

  it("Master vê", async () => {
    pessoa("admin", { master: true });
    await expect(requireConsolidatedFinance()).resolves.toMatchObject({
      canSeeSensitive: true,
    });
  });

  it("administrador operacional NÃO vê, e a recusa vai para a trilha", async () => {
    pessoa("admin");
    await expect(requireConsolidatedFinance()).rejects.toThrow(
      /restrita ao responsável/,
    );
    const evento = vi.mocked(recordActivity).mock.calls[0][0];
    expect(evento).toMatchObject({
      result: "DENIED",
      space: "marketing",
      entity: "Financeiro consolidado",
    });
  });

  it("colaborador NÃO vê — concessão de leitura por espaço não abre a soma", async () => {
    pessoa("colaborador");
    await expect(requireConsolidatedFinance()).rejects.toBeInstanceOf(
      ForbiddenError,
    );
    // Pela sessão, a concessão nem é consultada: só o papel decide.
    expect(hasConsolidatedGrant).not.toHaveBeenCalled();
  });

  it("sem sessão é 401, sem trilha", async () => {
    vi.mocked(requireAuth).mockRejectedValue(new UnauthorizedError());
    await expect(requireConsolidatedFinance()).rejects.toBeInstanceOf(
      UnauthorizedError,
    );
    expect(recordActivity).not.toHaveBeenCalled();
  });
});

describe("agente de IA, pela chave", () => {
  it("com a concessão CONSOLIDATED vê, sem folha nem lucro", async () => {
    agente({ tenantId: "t1", concessao: true });
    const access = await requireConsolidatedFinance();
    expect(access).toMatchObject({ tenantId: "t1", canSeeSensitive: false });
    expect(hasConsolidatedGrant).toHaveBeenCalledWith("t1", "agente");
    // Pela chave, papel nunca vale.
    expect(getAdminAccess).not.toHaveBeenCalled();
  });

  it("sem a concessão (ou revogada) é 403 com trilha", async () => {
    agente({ tenantId: "t1", concessao: false });
    await expect(requireConsolidatedFinance()).rejects.toThrow(
      /não tem a visão consolidada/,
    );
    expect(vi.mocked(recordActivity).mock.calls[0][0].changes).toContainEqual({
      field: "via",
      from: null,
      to: "api-key",
    });
  });

  it("chave sem tenant é recusada antes de consultar concessão", async () => {
    agente({ concessao: true });
    await expect(requireConsolidatedFinance()).rejects.toBeInstanceOf(
      ForbiddenError,
    );
    expect(hasConsolidatedGrant).not.toHaveBeenCalled();
  });
});

describe("canViewConsolidatedFinance (só esconde o atalho)", () => {
  it("responde sem lançar e sem gravar trilha", async () => {
    pessoa("admin", { owner: true });
    await expect(canViewConsolidatedFinance()).resolves.toBe(true);
    pessoa("admin");
    await expect(canViewConsolidatedFinance()).resolves.toBe(false);
    vi.mocked(requireAuth).mockRejectedValue(new UnauthorizedError());
    await expect(canViewConsolidatedFinance()).resolves.toBe(false);
    expect(recordActivity).not.toHaveBeenCalled();
  });
});
