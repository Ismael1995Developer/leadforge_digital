/**
 * GET/POST de atalhos de mensagem rápida do WhatsApp — este é o caso com
 * efeito prático real: GET era acessível a QUALQUER colaborador com acesso
 * geral ao espaço, mesmo sem `whatsappSpaces` liberado. Agora exige a mesma
 * interseção do resto do módulo (ver lib/whatsapp/guard.ts).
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
vi.mock("@backend/lib/whatsapp/quick-replies/repository", () => ({
  listQuickReplies: vi.fn().mockResolvedValue([]),
  createQuickReply: vi.fn().mockResolvedValue({ id: "qr-1" }),
}));

import { requireAuth, type AuthUser } from "@backend/lib/auth-guard";
import { getActiveSpaceId } from "@backend/lib/spaces/server";
import {
  listQuickReplies,
  createQuickReply,
} from "@backend/lib/whatsapp/quick-replies/repository";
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
const listQuickRepliesMock = listQuickReplies as unknown as ReturnType<
  typeof vi.fn
>;
const createQuickReplyMock = createQuickReply as unknown as ReturnType<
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
    whatsappSpaces: ["marketing"], // acesso geral aos dois, WhatsApp só em marketing
    ...overrides,
  };
}

function req(url: string): NextRequest {
  return new NextRequest(`http://localhost${url}`);
}

beforeEach(() => {
  requireAuthMock.mockReset();
  requireAdminMock.mockReset();
  listQuickRepliesMock.mockReset().mockResolvedValue([]);
  createQuickReplyMock.mockReset().mockResolvedValue({ id: "qr-1" });
  getActiveSpaceIdMock.mockReset().mockResolvedValue("marketing");
});

describe("GET /api/painel/whatsapp/quick-replies — o caso real: acesso geral ao espaço não bastava sozinho", () => {
  it("colaborador com acesso geral a myfamily mas SEM whatsappSpaces pra myfamily → 403, nunca vê os atalhos", async () => {
    requireAuthMock.mockResolvedValue(collaborator());

    const response = await GET(
      req("/api/painel/whatsapp/quick-replies?space=myfamily"),
    );

    expect(response.status).toBe(403);
    expect(listQuickRepliesMock).not.toHaveBeenCalled();
  });

  it("colaborador COM whatsappSpaces pro espaço pedido → 200", async () => {
    requireAuthMock.mockResolvedValue(collaborator());

    const response = await GET(
      req("/api/painel/whatsapp/quick-replies?space=marketing"),
    );

    expect(response.status).toBe(200);
    expect(listQuickRepliesMock).toHaveBeenCalledWith("marketing");
  });

  it("sem ?space=, o espaço ativo geral (myfamily) sem whatsappSpaces → 403, mesmo sendo o espaço 'ativo'", async () => {
    requireAuthMock.mockResolvedValue(collaborator());
    getActiveSpaceIdMock.mockResolvedValue("myfamily");

    const response = await GET(req("/api/painel/whatsapp/quick-replies"));

    expect(response.status).toBe(403);
    expect(listQuickRepliesMock).not.toHaveBeenCalled();
  });

  it("admin vê qualquer espaço, mesmo sem whatsappSpaces explícito", async () => {
    requireAuthMock.mockResolvedValue({
      id: "u1",
      role: "admin",
      spaces: [],
      whatsappSpaces: [],
    });

    const response = await GET(
      req("/api/painel/whatsapp/quick-replies?space=particular"),
    );

    expect(response.status).toBe(200);
    expect(listQuickRepliesMock).toHaveBeenCalledWith("particular");
  });

  it("resposta de 403 nunca inclui dado do espaço pedido", async () => {
    requireAuthMock.mockResolvedValue(collaborator());

    const response = await GET(
      req("/api/painel/whatsapp/quick-replies?space=myfamily"),
    );
    const body = await response.json();

    expect(JSON.stringify(body)).not.toContain("myfamily");
  });
});

describe("POST /api/painel/whatsapp/quick-replies", () => {
  it("admin cria atalho em qualquer espaço", async () => {
    requireAdminMock.mockResolvedValue(
      acesso({
        id: "u1",
        role: "admin",
        spaces: [],
        whatsappSpaces: [],
      }),
    );

    const response = await POST(
      new NextRequest("http://localhost/api/painel/whatsapp/quick-replies", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          space: "myfamily",
          title: "Saudação",
          text: "Olá, tudo bem?",
        }),
      }),
    );

    expect(response.status).toBe(201);
    expect(createQuickReplyMock).toHaveBeenCalled();
  });
});
