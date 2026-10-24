import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

vi.mock("@backend/lib/auth-guard", () => ({ requireAuth: vi.fn() }));
vi.mock("@backend/lib/spaces/server", () => ({ getAllowedSpaceIds: vi.fn() }));
vi.mock("@backend/lib/notificacoes/tenant", () => ({
  resolveNotificationTenantId: vi.fn(),
}));
vi.mock("@backend/lib/notificacoes/repository", () => ({
  listNotifications: vi.fn(),
}));

import { requireAuth } from "@backend/lib/auth-guard";
import { ForbiddenError } from "@backend/lib/api";
import { getAllowedSpaceIds } from "@backend/lib/spaces/server";
import { resolveNotificationTenantId } from "@backend/lib/notificacoes/tenant";
import { listNotifications } from "@backend/lib/notificacoes/repository";
import { GET } from "./route";

const requireAuthMock = requireAuth as unknown as ReturnType<typeof vi.fn>;
const allowedSpacesMock = getAllowedSpaceIds as unknown as ReturnType<
  typeof vi.fn
>;
const tenantMock = resolveNotificationTenantId as unknown as ReturnType<
  typeof vi.fn
>;
const listMock = listNotifications as unknown as ReturnType<typeof vi.fn>;

function req(query = ""): NextRequest {
  return new NextRequest(`http://localhost/api/painel/notificacoes${query}`);
}

const ESCOPO = {
  tenantId: "tenant-do-servidor",
  userId: "user-1",
  allowedSpaces: ["marketing"],
};

beforeEach(() => {
  requireAuthMock.mockReset();
  allowedSpacesMock.mockReset();
  tenantMock.mockReset();
  listMock.mockReset();
  requireAuthMock.mockResolvedValue({ id: "user-1", role: "colaborador" });
  allowedSpacesMock.mockResolvedValue(["marketing"]);
  tenantMock.mockResolvedValue("tenant-do-servidor");
  listMock.mockResolvedValue({
    notifications: [],
    total: 0,
    page: 1,
    pageSize: 20,
  });
});

describe("GET /api/painel/notificacoes", () => {
  it("usa o userId da sessão, os Spaces permitidos e o tenant PROVADO no servidor", async () => {
    await GET(req());
    expect(listMock).toHaveBeenCalledWith(ESCOPO, {
      page: undefined,
      pageSize: undefined,
    });
    // O tenant é provado para ESTE usuário — não lido de um valor solto.
    expect(tenantMock).toHaveBeenCalledWith({
      id: "user-1",
      role: "colaborador",
    });
  });

  it("ignora um userId passado na query — sempre o da sessão autenticada", async () => {
    await GET(req("?userId=outro-usuario"));
    expect(listMock).toHaveBeenCalledWith(ESCOPO, expect.anything());
  });

  it("ignora tenantId e space passados na query — o escopo é do servidor", async () => {
    await GET(req("?tenantId=outro-tenant&space=solar&spaces=solar,marketing"));
    expect(listMock).toHaveBeenCalledWith(ESCOPO, expect.anything());
    const [escopo] = listMock.mock.calls[0];
    expect(JSON.stringify(escopo)).not.toContain("outro-tenant");
    expect(escopo.allowedSpaces).toEqual(["marketing"]);
  });

  it("repassa page/pageSize da query pro repositório", async () => {
    await GET(req("?page=2&pageSize=5"));
    expect(listMock).toHaveBeenCalledWith(ESCOPO, {
      page: 2,
      pageSize: 5,
    });
  });

  it("sem sessão → erro tratado, nunca lista", async () => {
    requireAuthMock.mockRejectedValue(new Error("Não autenticado"));
    const res = await GET(req());
    expect(listMock).not.toHaveBeenCalled();
    expect(res.status).toBeGreaterThanOrEqual(400);
  });

  it("tenant NÃO provado (vínculo perdido, claim velha ou forjada) → 403 e nunca lista", async () => {
    tenantMock.mockRejectedValue(new ForbiddenError());
    const res = await GET(req());
    expect(res.status).toBe(403);
    expect(listMock).not.toHaveBeenCalled();
  });

  it("devolve o envelope paginado esperado", async () => {
    listMock.mockResolvedValue({
      notifications: [{ id: "n1", title: "Sem atividade registrada" }],
      total: 1,
      page: 1,
      pageSize: 20,
    });
    const res = await GET(req());
    const body = await res.json();
    expect(body.notifications).toHaveLength(1);
    expect(body.total).toBe(1);
  });
});
