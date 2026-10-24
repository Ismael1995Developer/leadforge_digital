/**
 * GET/POST de departamentos do WhatsApp — permissão própria (`spaces ∩
 * whatsappSpaces`), nunca só acesso geral ao espaço (ver lib/whatsapp/guard.ts).
 * Sem Postgres: `requireAuth`/`requireAdmin` e o repositório são mockados.
 */

import { describe, expect, it, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

// Escrita de configuração passou a exigir o dono da conta (ver
// tenant/ownership, com suíte própria). Aqui o guard é simulado: este arquivo
// testa a ROTA, não a autorização.
vi.mock("@backend/lib/tenant/ownership", () => ({
  requireTenantAdmin: vi.fn(),
}));
import { requireTenantAdmin } from "@backend/lib/tenant/ownership";

vi.mock("@backend/lib/auth-guard", () => ({
  requireAuth: vi.fn(),
}));
vi.mock("@backend/lib/spaces/server", () => ({
  getActiveSpaceId: vi.fn().mockResolvedValue("marketing"),
}));
vi.mock("@backend/lib/whatsapp/departments/repository", () => ({
  listDepartments: vi.fn().mockResolvedValue([]),
  createDepartment: vi.fn().mockResolvedValue({ id: "dept-1" }),
}));

import { requireAuth, type AuthUser } from "@backend/lib/auth-guard";
import { getActiveSpaceId } from "@backend/lib/spaces/server";
import {
  listDepartments,
  createDepartment,
} from "@backend/lib/whatsapp/departments/repository";
import { GET, POST } from "./route";

const requireAuthMock = requireAuth as unknown as ReturnType<typeof vi.fn>;
const requireAdminMock = requireTenantAdmin as unknown as ReturnType<
  typeof vi.fn
>;

/** Contexto que `requireTenantAdmin` devolve, a partir de um AuthUser. */
function acesso(user: AuthUser) {
  return {
    user,
    tenantId: "leadforge",
    master: false,
    owner: true,
    crossTenant: false,
  };
}
const listDepartmentsMock = listDepartments as unknown as ReturnType<
  typeof vi.fn
>;
const createDepartmentMock = createDepartment as unknown as ReturnType<
  typeof vi.fn
>;
const getActiveSpaceIdMock = getActiveSpaceId as unknown as ReturnType<
  typeof vi.fn
>;

function collaborator(overrides: Partial<AuthUser> = {}): AuthUser {
  return {
    id: "u1",
    role: "colaborador",
    spaces: ["marketing", "myfamily"],
    whatsappSpaces: ["marketing"], // sem myfamily aqui de propósito
    ...overrides,
  };
}

function req(url: string): NextRequest {
  return new NextRequest(`http://localhost${url}`);
}

beforeEach(() => {
  requireAuthMock.mockReset();
  requireAdminMock.mockReset();
  listDepartmentsMock.mockReset().mockResolvedValue([]);
  createDepartmentMock.mockReset().mockResolvedValue({ id: "dept-1" });
  getActiveSpaceIdMock.mockReset().mockResolvedValue("marketing");
});

describe("GET /api/painel/whatsapp/departments — acesso geral ao espaço não basta sozinho", () => {
  it("colaborador com acesso geral a myfamily mas SEM whatsappSpaces pra myfamily → 403, nunca chama o repositório", async () => {
    requireAuthMock.mockResolvedValue(collaborator());

    const response = await GET(
      req("/api/painel/whatsapp/departments?space=myfamily"),
    );

    expect(response.status).toBe(403);
    expect(listDepartmentsMock).not.toHaveBeenCalled();
  });

  it("colaborador COM whatsappSpaces pro espaço pedido → 200, repositório chamado com o space validado", async () => {
    requireAuthMock.mockResolvedValue(collaborator());

    const response = await GET(
      req("/api/painel/whatsapp/departments?space=marketing"),
    );

    expect(response.status).toBe(200);
    expect(listDepartmentsMock).toHaveBeenCalledWith(
      "marketing",
      expect.anything(),
    );
  });

  it("sem ?space=, cai no espaço ativo — mas só se o usuário tiver whatsappSpaces pra ele (não só acesso geral)", async () => {
    requireAuthMock.mockResolvedValue(collaborator());
    getActiveSpaceIdMock.mockResolvedValue("myfamily"); // ativo geral, mas sem whatsappSpaces

    const response = await GET(req("/api/painel/whatsapp/departments"));

    expect(response.status).toBe(403);
    expect(listDepartmentsMock).not.toHaveBeenCalled();
  });

  it("admin vê qualquer espaço, mesmo sem whatsappSpaces explícito", async () => {
    requireAuthMock.mockResolvedValue(
      collaborator({ role: "admin", spaces: [], whatsappSpaces: [] }),
    );

    const response = await GET(
      req("/api/painel/whatsapp/departments?space=particular"),
    );

    expect(response.status).toBe(200);
    expect(listDepartmentsMock).toHaveBeenCalledWith(
      "particular",
      expect.anything(),
    );
  });

  it("resposta de 403 nunca inclui dado do espaço pedido", async () => {
    requireAuthMock.mockResolvedValue(collaborator());

    const response = await GET(
      req("/api/painel/whatsapp/departments?space=myfamily"),
    );
    const body = await response.json();

    expect(JSON.stringify(body)).not.toContain("myfamily");
  });
});

describe("POST /api/painel/whatsapp/departments — mesma regra pra escrita", () => {
  it("admin sem whatsappSpaces pro espaço do payload → ainda permitido (admin vê tudo)", async () => {
    requireAdminMock.mockResolvedValue(
      acesso(collaborator({ role: "admin", spaces: [], whatsappSpaces: [] })),
    );

    const response = await POST(
      new NextRequest("http://localhost/api/painel/whatsapp/departments", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          space: "myfamily",
          name: "Suporte",
          slug: "suporte",
        }),
      }),
    );

    expect(response.status).toBe(201);
    expect(createDepartmentMock).toHaveBeenCalledWith(
      "myfamily",
      expect.objectContaining({ space: "myfamily" }),
    );
  });

  it("não-admin (requireAdmin rejeita) → 403, nunca chega ao repositório", async () => {
    // POST é admin-only; confirma que rejeição de role barra ANTES de
    // qualquer checagem de espaço ou chamada ao repositório.
    const { ForbiddenError } = await import("@backend/lib/api");
    requireAdminMock.mockRejectedValue(
      new ForbiddenError("Ação restrita a administradores."),
    );

    const response = await POST(
      new NextRequest("http://localhost/api/painel/whatsapp/departments", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          space: "marketing",
          name: "Suporte",
          slug: "suporte",
        }),
      }),
    );

    expect(response.status).toBe(403);
    expect(createDepartmentMock).not.toHaveBeenCalled();
  });
});
