/**
 * Testes do guard de acesso às contas de WhatsApp (isolamento por Space —
 * reorganização do Atendimento). Sem Postgres: `getAllowedWhatsAppSpaceIds`
 * é pura, e `assertAccountAccess` só depende de `requireAuth()` (mockado).
 */
import { describe, expect, it, vi } from "vitest";
import { ForbiddenError } from "@backend/lib/api";

vi.mock("@backend/lib/auth-guard", () => ({
  requireAuth: vi.fn(),
}));

import { requireAuth, type AuthUser } from "@backend/lib/auth-guard";
import { assertAccountAccess, getAllowedWhatsAppSpaceIds } from "./guard";

const requireAuthMock = requireAuth as unknown as ReturnType<typeof vi.fn>;

function testUser(overrides: Partial<AuthUser>): AuthUser {
  return { id: "u1", ...overrides };
}

describe("getAllowedWhatsAppSpaceIds — permissão própria do WhatsApp, à parte do acesso geral ao espaço", () => {
  it("admin vê todas as contas, mesmo sem whatsappSpaces configurado", () => {
    const allowed = getAllowedWhatsAppSpaceIds(
      testUser({ role: "admin", spaces: [], whatsappSpaces: [] }),
    );
    expect(allowed).toContain("marketing");
    expect(allowed).toContain("myfamily");
    expect(allowed).toContain("particular");
  });

  it("colaborador só vê a INTERSEÇÃO de spaces × whatsappSpaces — acesso geral ao espaço não basta sozinho", () => {
    const allowed = getAllowedWhatsAppSpaceIds(
      testUser({
        role: "colaborador",
        spaces: ["marketing", "myfamily"],
        whatsappSpaces: ["marketing"], // sem myfamily aqui
      }),
    );
    expect(allowed).toEqual(["marketing"]);
  });

  it("colaborador com whatsappSpaces vazio não vê conta nenhuma, mesmo com spaces amplo", () => {
    const allowed = getAllowedWhatsAppSpaceIds(
      testUser({
        role: "colaborador",
        spaces: ["marketing", "myfamily", "particular"],
        whatsappSpaces: [],
      }),
    );
    expect(allowed).toEqual([]);
  });
});

describe("assertAccountAccess — 'conta de outro space não pode ser selecionada via API'", () => {
  it("colaborador sem whatsappSpaces pro Space pedido → ForbiddenError (nunca revela dado do outro space)", async () => {
    requireAuthMock.mockResolvedValue({
      id: "u1",
      role: "colaborador",
      spaces: ["marketing", "myfamily"],
      whatsappSpaces: ["marketing"],
    });

    await expect(assertAccountAccess("myfamily")).rejects.toBeInstanceOf(
      ForbiddenError,
    );
  });

  it("colaborador COM whatsappSpaces pro Space pedido → passa, devolve o account validado", async () => {
    requireAuthMock.mockResolvedValue({
      id: "u1",
      role: "colaborador",
      spaces: ["marketing"],
      whatsappSpaces: ["marketing"],
    });

    const ctx = await assertAccountAccess("marketing");
    expect(ctx.account).toBe("marketing");
  });

  it("string que não é um SpaceId válido → ForbiddenError, nunca chega a consultar permissão", async () => {
    requireAuthMock.mockResolvedValue({
      id: "u1",
      role: "admin",
      spaces: [],
      whatsappSpaces: [],
    });

    await expect(
      assertAccountAccess("../../etc/passwd"),
    ).rejects.toBeInstanceOf(ForbiddenError);
  });

  it("opts.admin exige role admin mesmo com acesso à conta", async () => {
    requireAuthMock.mockResolvedValue({
      id: "u1",
      role: "colaborador",
      spaces: ["marketing"],
      whatsappSpaces: ["marketing"],
    });

    await expect(
      assertAccountAccess("marketing", { admin: true }),
    ).rejects.toBeInstanceOf(ForbiddenError);
  });

  it("particular isolado: acesso a marketing/myfamily não dá acesso a particular", async () => {
    requireAuthMock.mockResolvedValue({
      id: "u1",
      role: "colaborador",
      spaces: ["marketing", "myfamily"],
      whatsappSpaces: ["marketing", "myfamily"],
    });

    await expect(assertAccountAccess("particular")).rejects.toBeInstanceOf(
      ForbiddenError,
    );
  });
});
