import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@/auth", () => ({ auth: vi.fn() }));
// Bug-021 (I.2): o classificador lê o banco; aqui a identidade é da agência.
vi.mock("@backend/lib/tenant/actor-tenancy", () => ({
  resolveActorTenancy: vi.fn(async () => ({
    kind: "agency",
    tenantId: "leadforge",
    basis: "agency_membership",
  })),
}));
vi.mock("@backend/lib/prisma", () => ({
  prisma: {
    user: {
      findUnique: vi.fn(),
    },
  },
}));

import { auth } from "@/auth";
import { prisma } from "@backend/lib/prisma";
import { UnauthorizedError, ForbiddenError } from "@backend/lib/api-errors";
import {
  requireAuth,
  requireAdmin,
  requireMasterAdmin,
  isMasterAdmin,
} from "./auth-guard";

const authMock = auth as unknown as ReturnType<typeof vi.fn>;
const findUnique = prisma.user.findUnique as unknown as ReturnType<
  typeof vi.fn
>;

function session(overrides: Record<string, unknown> = {}) {
  return { user: { id: "user-1", role: "admin", ...overrides } };
}

beforeEach(() => {
  authMock.mockReset();
  findUnique.mockReset();
});

describe("requireAuth", () => {
  it("lança UnauthorizedError sem sessão", async () => {
    authMock.mockResolvedValue(null);
    await expect(requireAuth()).rejects.toBeInstanceOf(UnauthorizedError);
  });

  it("retorna o usuário com sessão válida", async () => {
    authMock.mockResolvedValue(session());
    const user = await requireAuth();
    expect(user.id).toBe("user-1");
  });
});

describe("requireAdmin", () => {
  it("colaborador → ForbiddenError", async () => {
    authMock.mockResolvedValue(session({ role: "colaborador" }));
    await expect(requireAdmin()).rejects.toBeInstanceOf(ForbiddenError);
  });

  it("admin → passa", async () => {
    authMock.mockResolvedValue(session({ role: "admin" }));
    await expect(requireAdmin()).resolves.toMatchObject({ id: "user-1" });
  });
});

describe("requireMasterAdmin — matriz de segurança (Fase 7.6)", () => {
  it("sem sessão → UnauthorizedError (nunca chega a consultar o banco)", async () => {
    authMock.mockResolvedValue(null);
    await expect(requireMasterAdmin()).rejects.toBeInstanceOf(
      UnauthorizedError,
    );
    expect(findUnique).not.toHaveBeenCalled();
  });

  it("colaborador → ForbiddenError (403)", async () => {
    authMock.mockResolvedValue(session({ role: "colaborador" }));
    findUnique.mockResolvedValue({
      role: "colaborador",
      active: true,
      isMasterAdmin: false,
    });
    await expect(requireMasterAdmin()).rejects.toBeInstanceOf(ForbiddenError);
  });

  it("admin comum (sem flag master) → ForbiddenError (403)", async () => {
    authMock.mockResolvedValue(session({ role: "admin" }));
    findUnique.mockResolvedValue({
      role: "admin",
      active: true,
      isMasterAdmin: false,
    });
    await expect(requireMasterAdmin()).rejects.toBeInstanceOf(ForbiddenError);
  });

  it("master admin ativo → acesso concedido", async () => {
    authMock.mockResolvedValue(session({ role: "admin" }));
    findUnique.mockResolvedValue({
      role: "admin",
      active: true,
      isMasterAdmin: true,
      twoFactorEnabled: true,
    });
    await expect(requireMasterAdmin()).resolves.toMatchObject({
      id: "user-1",
    });
  });

  it("master ativo sem 2FA → 403 e não recebe dado de rota master", async () => {
    authMock.mockResolvedValue(session({ role: "admin" }));
    findUnique.mockResolvedValue({
      role: "admin",
      active: true,
      isMasterAdmin: true,
      twoFactorEnabled: false,
    });
    await expect(requireMasterAdmin()).rejects.toThrow(
      "Ative a verificação em duas etapas para continuar.",
    );
  });

  it("usuário INATIVO com flag master → ForbiddenError (403)", async () => {
    authMock.mockResolvedValue(session({ role: "admin" }));
    findUnique.mockResolvedValue({
      role: "admin",
      active: false,
      isMasterAdmin: true,
    });
    await expect(requireMasterAdmin()).rejects.toBeInstanceOf(ForbiddenError);
  });

  it("registro de usuário sumiu do banco entre o login e a checagem → ForbiddenError", async () => {
    authMock.mockResolvedValue(session({ role: "admin" }));
    findUnique.mockResolvedValue(null);
    await expect(requireMasterAdmin()).rejects.toBeInstanceOf(ForbiddenError);
  });

  it("nunca confia no `role`/flag do JWT da sessão — sempre relê do banco", async () => {
    // Sessão (JWT) diz "admin", mas o banco (fonte da verdade) já revogou —
    // prova que a decisão vem de `findUnique`, não do objeto de sessão.
    authMock.mockResolvedValue(session({ role: "admin" }));
    findUnique.mockResolvedValue({
      role: "colaborador",
      active: true,
      isMasterAdmin: false,
    });
    await expect(requireMasterAdmin()).rejects.toBeInstanceOf(ForbiddenError);
    expect(findUnique).toHaveBeenCalledWith({
      where: { id: "user-1" },
      select: {
        role: true,
        active: true,
        isMasterAdmin: true,
        twoFactorEnabled: true,
      },
    });
  });
});

describe("isMasterAdmin — checagem sem lançar (para decidir o que renderizar)", () => {
  it("true só quando ativo, role admin e flag master", async () => {
    findUnique.mockResolvedValue({
      role: "admin",
      active: true,
      isMasterAdmin: true,
    });
    expect(await isMasterAdmin("user-1")).toBe(true);
  });

  it("false para colaborador, admin sem flag, inativo ou inexistente — nunca lança", async () => {
    findUnique.mockResolvedValue({
      role: "colaborador",
      active: true,
      isMasterAdmin: false,
    });
    expect(await isMasterAdmin("user-1")).toBe(false);

    findUnique.mockResolvedValue({
      role: "admin",
      active: false,
      isMasterAdmin: true,
    });
    expect(await isMasterAdmin("user-1")).toBe(false);

    findUnique.mockResolvedValue(null);
    await expect(isMasterAdmin("user-1")).resolves.toBe(false);
  });
});
