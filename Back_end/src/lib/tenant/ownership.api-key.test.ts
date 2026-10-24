/**
 * Dono da conta / Master × agente de IA por chave de API: a chave nunca
 * administra nada — nem se o agente for vinculado como "owner" direto no
 * banco. A prova de dono com Postgres real fica em
 * `ownership.integration.test.ts`; aqui só a recusa da chave.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@backend/lib/auth-guard", () => ({
  requireAuth: vi.fn(),
  isMasterAdmin: vi.fn(),
}));
vi.mock("@backend/lib/prisma", () => ({
  prisma: {
    tenantMembership: { findFirst: vi.fn() },
    tenant: { findFirst: vi.fn() },
  },
}));

import { isMasterAdmin, requireAuth } from "@backend/lib/auth-guard";
import { ForbiddenError } from "@backend/lib/api-errors";
import { getAdminAccess, requireTenantAdmin } from "./ownership";

const requireAuthMock = requireAuth as unknown as ReturnType<typeof vi.fn>;
const masterMock = isMasterAdmin as unknown as ReturnType<typeof vi.fn>;

const AGENTE = {
  id: "agente-1",
  role: "colaborador",
  tenantId: "tenant-a",
  via: "api-key",
};

beforeEach(() => {
  requireAuthMock.mockReset();
  masterMock.mockReset();
  masterMock.mockResolvedValue(true);
});

describe("ownership × chave de API", () => {
  it("requireTenantAdmin recusa a chave antes de qualquer prova de dono", async () => {
    requireAuthMock.mockResolvedValue(AGENTE);
    await expect(requireTenantAdmin()).rejects.toBeInstanceOf(ForbiddenError);
    expect(masterMock).not.toHaveBeenCalled();
  });

  it("getAdminAccess: a chave não tem acesso administrativo nenhum", async () => {
    requireAuthMock.mockResolvedValue(AGENTE);
    expect(await getAdminAccess()).toBeNull();
    expect(masterMock).not.toHaveBeenCalled();
  });
});
