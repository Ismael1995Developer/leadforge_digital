/**
 * Guards × agente de IA por chave de API. O principal é simulado aqui (a
 * resolução da chave tem suíte própria com Postgres real em
 * `auth/request-principal.integration.test.ts`); o que se prova é que
 * nenhum guard administrativo nem de conta deixa a chave passar.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@backend/lib/auth/request-principal", () => ({
  getRequestPrincipal: vi.fn(),
}));
// Bug-021 (I.2): o classificador lê o banco; aqui a identidade é da agência.
vi.mock("@backend/lib/tenant/actor-tenancy", () => ({
  resolveActorTenancy: vi.fn(async () => ({
    kind: "agency",
    tenantId: "leadforge",
    basis: "agency_membership",
  })),
}));
vi.mock("@backend/lib/prisma", () => ({
  prisma: { user: { findUnique: vi.fn() } },
}));

import { getRequestPrincipal } from "@backend/lib/auth/request-principal";
import { prisma } from "@backend/lib/prisma";
import { ForbiddenError, UnauthorizedError } from "@backend/lib/api-errors";
import {
  requireAdmin,
  requireAuth,
  requireMasterAdmin,
  requireSessionAuth,
} from "./auth-guard";

const principalMock = getRequestPrincipal as unknown as ReturnType<
  typeof vi.fn
>;
const findUnique = prisma.user.findUnique as unknown as ReturnType<
  typeof vi.fn
>;

function agente(overrides: Record<string, unknown> = {}) {
  return {
    id: "agente-1",
    role: "colaborador",
    tenantId: "tenant-a",
    spaces: ["marketing"],
    via: "api-key",
    ...overrides,
  };
}

beforeEach(() => {
  principalMock.mockReset();
  findUnique.mockReset();
});

describe("requireAuth com chave de API", () => {
  it("aceita o agente e conta o uso da chave", async () => {
    principalMock.mockResolvedValue(agente());
    await expect(requireAuth()).resolves.toMatchObject({
      id: "agente-1",
      via: "api-key",
    });
    expect(principalMock).toHaveBeenCalledWith({ countUsage: true });
  });

  it("chave inválida (ninguém) → 401", async () => {
    principalMock.mockResolvedValue(null);
    await expect(requireAuth()).rejects.toBeInstanceOf(UnauthorizedError);
  });
});

describe("guards que a chave NUNCA atravessa", () => {
  it("requireAdmin recusa a chave mesmo com role admin no principal", async () => {
    principalMock.mockResolvedValue(agente({ role: "admin" }));
    await expect(requireAdmin()).rejects.toBeInstanceOf(ForbiddenError);
  });

  it("requireMasterAdmin recusa a chave sem nem consultar o banco", async () => {
    principalMock.mockResolvedValue(agente({ role: "admin" }));
    findUnique.mockResolvedValue({
      role: "admin",
      active: true,
      isMasterAdmin: true,
    });
    await expect(requireMasterAdmin()).rejects.toBeInstanceOf(ForbiddenError);
    expect(findUnique).not.toHaveBeenCalled();
  });

  it("requireSessionAuth (2FA, Telegram pessoal) recusa a chave", async () => {
    principalMock.mockResolvedValue(agente());
    await expect(requireSessionAuth()).rejects.toBeInstanceOf(ForbiddenError);
  });

  it("requireSessionAuth deixa passar quem entrou pelo login", async () => {
    principalMock.mockResolvedValue({
      id: "pessoa-1",
      role: "colaborador",
      via: "session",
    });
    await expect(requireSessionAuth()).resolves.toMatchObject({
      id: "pessoa-1",
    });
  });
});
