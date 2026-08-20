import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@/lib/auth-guard", () => ({ requireAuth: vi.fn() }));
vi.mock("@/lib/spaces/server", () => ({ getAllowedSpaceIds: vi.fn() }));
vi.mock("@/lib/notificacoes/repository", () => ({
  countUnreadNotifications: vi.fn(),
}));

import { requireAuth } from "@/lib/auth-guard";
import { getAllowedSpaceIds } from "@/lib/spaces/server";
import { countUnreadNotifications } from "@/lib/notificacoes/repository";
import { GET } from "./route";

const requireAuthMock = requireAuth as unknown as ReturnType<typeof vi.fn>;
const allowedSpacesMock = getAllowedSpaceIds as unknown as ReturnType<
  typeof vi.fn
>;
const countMock = countUnreadNotifications as unknown as ReturnType<
  typeof vi.fn
>;

beforeEach(() => {
  requireAuthMock.mockReset();
  allowedSpacesMock.mockReset();
  countMock.mockReset();
  requireAuthMock.mockResolvedValue({ id: "user-1", role: "colaborador" });
  allowedSpacesMock.mockResolvedValue(["marketing"]);
  countMock.mockResolvedValue(0);
});

describe("GET /api/painel/notificacoes/nao-lidas", () => {
  it("conta pro usuário autenticado, escopado aos Spaces permitidos", async () => {
    countMock.mockResolvedValue(3);
    const res = await GET();
    const body = await res.json();
    expect(countMock).toHaveBeenCalledWith("user-1", ["marketing"]);
    expect(body).toEqual({ count: 3 });
  });

  it("sem sessão → erro tratado, nunca conta", async () => {
    requireAuthMock.mockRejectedValue(new Error("Não autenticado"));
    const res = await GET();
    expect(countMock).not.toHaveBeenCalled();
    expect(res.status).toBeGreaterThanOrEqual(400);
  });
});
