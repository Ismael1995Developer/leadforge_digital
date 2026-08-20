import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

vi.mock("@/lib/auth-guard", () => ({ requireAuth: vi.fn() }));
vi.mock("@/lib/spaces/server", () => ({ getAllowedSpaceIds: vi.fn() }));
vi.mock("@/lib/notificacoes/repository", () => ({
  listNotifications: vi.fn(),
}));

import { requireAuth } from "@/lib/auth-guard";
import { getAllowedSpaceIds } from "@/lib/spaces/server";
import { listNotifications } from "@/lib/notificacoes/repository";
import { GET } from "./route";

const requireAuthMock = requireAuth as unknown as ReturnType<typeof vi.fn>;
const allowedSpacesMock = getAllowedSpaceIds as unknown as ReturnType<
  typeof vi.fn
>;
const listMock = listNotifications as unknown as ReturnType<typeof vi.fn>;

function req(query = ""): NextRequest {
  return new NextRequest(`http://localhost/api/painel/notificacoes${query}`);
}

beforeEach(() => {
  requireAuthMock.mockReset();
  allowedSpacesMock.mockReset();
  listMock.mockReset();
  requireAuthMock.mockResolvedValue({ id: "user-1", role: "colaborador" });
  allowedSpacesMock.mockResolvedValue(["marketing"]);
  listMock.mockResolvedValue({
    notifications: [],
    total: 0,
    page: 1,
    pageSize: 20,
  });
});

describe("GET /api/painel/notificacoes", () => {
  it("usa o userId da sessão (nunca query string/body) e os Spaces permitidos", async () => {
    await GET(req());
    expect(listMock).toHaveBeenCalledWith("user-1", ["marketing"], {
      page: undefined,
      pageSize: undefined,
    });
  });

  it("ignora um userId passado na query — sempre o da sessão autenticada", async () => {
    await GET(req("?userId=outro-usuario"));
    expect(listMock).toHaveBeenCalledWith(
      "user-1",
      ["marketing"],
      expect.anything(),
    );
  });

  it("repassa page/pageSize da query pro repositório", async () => {
    await GET(req("?page=2&pageSize=5"));
    expect(listMock).toHaveBeenCalledWith("user-1", ["marketing"], {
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
