/**
 * GET/POST de fluxos automáticos do WhatsApp — mesma permissão do resto do
 * módulo (`spaces ∩ whatsappSpaces`), nunca só acesso geral ao espaço.
 * Sem Postgres: `requireAdmin` e o repositório são mockados.
 */

import { describe, expect, it, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

// Escrita de configuração passou a exigir o dono da conta (ver
// tenant/ownership, com suíte própria). Aqui o guard é simulado: este arquivo
// testa a ROTA, não a autorização.
// `@backend/lib/auth-guard` continua mockado (mesmo que a rota não o use direto):
// `whatsapp/guard` o importa, e o módulo real arrasta o NextAuth para dentro
// do teste.
vi.mock("@backend/lib/auth-guard", () => ({
  requireAuth: vi.fn(),
}));
vi.mock("@backend/lib/tenant/ownership", () => ({
  requireTenantAdmin: vi.fn(),
}));
import { requireTenantAdmin } from "@backend/lib/tenant/ownership";

vi.mock("@backend/lib/spaces/server", () => ({
  getActiveSpaceId: vi.fn().mockResolvedValue("marketing"),
}));
vi.mock("@backend/lib/whatsapp/flows/repository", () => ({
  listFlows: vi.fn().mockResolvedValue([]),
  createFlow: vi.fn().mockResolvedValue({ id: "flow-1" }),
}));

import type { AuthUser } from "@backend/lib/auth-guard";
import { getActiveSpaceId } from "@backend/lib/spaces/server";
import { listFlows, createFlow } from "@backend/lib/whatsapp/flows/repository";
import { GET, POST } from "./route";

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
const listFlowsMock = listFlows as unknown as ReturnType<typeof vi.fn>;
const createFlowMock = createFlow as unknown as ReturnType<typeof vi.fn>;
const getActiveSpaceIdMock = getActiveSpaceId as unknown as ReturnType<
  typeof vi.fn
>;

function adminScopedTo(spaces: string[]): AuthUser {
  // Só existe pra provar a checagem em si — admin de verdade sempre vê tudo
  // (role: "admin" ignora spaces/whatsappSpaces em getAllowedWhatsAppSpaceIds).
  // Aqui simulamos um role NÃO-admin só pra exercitar o branch de interseção;
  // a rota em si continua exigindo requireAdmin() pra passar.
  return { id: "u1", role: "colaborador", spaces, whatsappSpaces: spaces };
}

function req(url: string): NextRequest {
  return new NextRequest(`http://localhost${url}`);
}

beforeEach(() => {
  requireAdminMock.mockReset();
  listFlowsMock.mockReset().mockResolvedValue([]);
  createFlowMock.mockReset().mockResolvedValue({ id: "flow-1" });
  getActiveSpaceIdMock.mockReset().mockResolvedValue("marketing");
});

describe("GET /api/painel/whatsapp/flows", () => {
  it("admin de verdade vê qualquer espaço, mesmo sem whatsappSpaces explícito", async () => {
    requireAdminMock.mockResolvedValue(
      acesso({
        id: "u1",
        role: "admin",
        spaces: [],
        whatsappSpaces: [],
      }),
    );

    const response = await GET(
      req("/api/painel/whatsapp/flows?space=myfamily"),
    );

    expect(response.status).toBe(200);
    expect(listFlowsMock).toHaveBeenCalledWith("myfamily");
  });

  it("espaço fora da interseção spaces∩whatsappSpaces do usuário autenticado → 403, nunca chama o repositório", async () => {
    requireAdminMock.mockResolvedValue(acesso(adminScopedTo(["marketing"])));

    const response = await GET(
      req("/api/painel/whatsapp/flows?space=myfamily"),
    );

    expect(response.status).toBe(403);
    expect(listFlowsMock).not.toHaveBeenCalled();
  });

  it("sem ?space=, cai no ativo — mas só se estiver na interseção permitida", async () => {
    requireAdminMock.mockResolvedValue(acesso(adminScopedTo(["marketing"])));
    getActiveSpaceIdMock.mockResolvedValue("myfamily");

    const response = await GET(req("/api/painel/whatsapp/flows"));

    expect(response.status).toBe(403);
    expect(listFlowsMock).not.toHaveBeenCalled();
  });
});

describe("POST /api/painel/whatsapp/flows", () => {
  it("espaço do payload fora da permissão → 403, nunca chama o repositório", async () => {
    requireAdminMock.mockResolvedValue(acesso(adminScopedTo(["marketing"])));

    const response = await POST(
      new NextRequest("http://localhost/api/painel/whatsapp/flows", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          space: "myfamily",
          name: "Boas-vindas",
          steps: [{ text: "Olá!", waitMinutes: 0 }],
        }),
      }),
    );

    expect(response.status).toBe(403);
    expect(createFlowMock).not.toHaveBeenCalled();
  });

  it("admin de verdade cria fluxo em qualquer espaço", async () => {
    requireAdminMock.mockResolvedValue(
      acesso({
        id: "u1",
        role: "admin",
        spaces: [],
        whatsappSpaces: [],
      }),
    );

    const response = await POST(
      new NextRequest("http://localhost/api/painel/whatsapp/flows", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          space: "particular",
          name: "Boas-vindas",
          steps: [{ text: "Olá!", waitMinutes: 0 }],
        }),
      }),
    );

    expect(response.status).toBe(201);
    expect(createFlowMock).toHaveBeenCalled();
  });
});
