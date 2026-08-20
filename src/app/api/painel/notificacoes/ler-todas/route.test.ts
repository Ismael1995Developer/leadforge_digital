import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@/lib/auth-guard", () => ({ requireAuth: vi.fn() }));
vi.mock("@/lib/spaces/server", () => ({ getAllowedSpaceIds: vi.fn() }));
vi.mock("@/lib/notificacoes/repository", () => ({
  markAllNotificationsRead: vi.fn(),
}));

import { requireAuth } from "@/lib/auth-guard";
import { getAllowedSpaceIds } from "@/lib/spaces/server";
import { markAllNotificationsRead } from "@/lib/notificacoes/repository";
import { POST } from "./route";

const requireAuthMock = requireAuth as unknown as ReturnType<typeof vi.fn>;
const allowedSpacesMock = getAllowedSpaceIds as unknown as ReturnType<
  typeof vi.fn
>;
const markAllMock = markAllNotificationsRead as unknown as ReturnType<
  typeof vi.fn
>;

beforeEach(() => {
  requireAuthMock.mockReset();
  allowedSpacesMock.mockReset();
  markAllMock.mockReset();
  requireAuthMock.mockResolvedValue({ id: "user-1", role: "colaborador" });
  allowedSpacesMock.mockResolvedValue(["marketing", "solar"]);
  markAllMock.mockResolvedValue({ count: 0 });
});

describe("POST /api/painel/notificacoes/ler-todas", () => {
  it("marca todas do usuário autenticado, escopado aos Spaces permitidos", async () => {
    markAllMock.mockResolvedValue({ count: 4 });
    const res = await POST();
    const body = await res.json();
    expect(markAllMock).toHaveBeenCalledWith("user-1", ["marketing", "solar"]);
    expect(body).toEqual({ count: 4 });
  });

  it("sem sessão → erro tratado, nunca marca", async () => {
    requireAuthMock.mockRejectedValue(new Error("Não autenticado"));
    const res = await POST();
    expect(markAllMock).not.toHaveBeenCalled();
    expect(res.status).toBeGreaterThanOrEqual(400);
  });
});
