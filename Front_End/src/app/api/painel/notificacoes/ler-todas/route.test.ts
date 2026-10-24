import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@backend/lib/auth-guard", () => ({ requireAuth: vi.fn() }));
vi.mock("@backend/lib/spaces/server", () => ({ getAllowedSpaceIds: vi.fn() }));
vi.mock("@backend/lib/notificacoes/tenant", () => ({
  resolveNotificationTenantId: vi.fn(),
}));
vi.mock("@backend/lib/notificacoes/repository", () => ({
  markAllNotificationsRead: vi.fn(),
}));

import { requireAuth } from "@backend/lib/auth-guard";
import { ForbiddenError } from "@backend/lib/api";
import { getAllowedSpaceIds } from "@backend/lib/spaces/server";
import { resolveNotificationTenantId } from "@backend/lib/notificacoes/tenant";
import { markAllNotificationsRead } from "@backend/lib/notificacoes/repository";
import { POST } from "./route";

const requireAuthMock = requireAuth as unknown as ReturnType<typeof vi.fn>;
const allowedSpacesMock = getAllowedSpaceIds as unknown as ReturnType<
  typeof vi.fn
>;
const tenantMock = resolveNotificationTenantId as unknown as ReturnType<
  typeof vi.fn
>;
const markAllMock = markAllNotificationsRead as unknown as ReturnType<
  typeof vi.fn
>;

beforeEach(() => {
  requireAuthMock.mockReset();
  allowedSpacesMock.mockReset();
  tenantMock.mockReset();
  markAllMock.mockReset();
  requireAuthMock.mockResolvedValue({ id: "user-1", role: "colaborador" });
  allowedSpacesMock.mockResolvedValue(["marketing", "solar"]);
  tenantMock.mockResolvedValue("tenant-do-servidor");
  markAllMock.mockResolvedValue({ count: 0 });
});

describe("POST /api/painel/notificacoes/ler-todas", () => {
  it("marca todas do usuário autenticado, no SEU tenant e nos Spaces permitidos", async () => {
    markAllMock.mockResolvedValue({ count: 4 });
    const res = await POST();
    const body = await res.json();
    expect(markAllMock).toHaveBeenCalledWith({
      tenantId: "tenant-do-servidor",
      userId: "user-1",
      allowedSpaces: ["marketing", "solar"],
    });
    expect(body).toEqual({ count: 4 });
  });

  it("sem sessão → erro tratado, nunca marca", async () => {
    requireAuthMock.mockRejectedValue(new Error("Não autenticado"));
    const res = await POST();
    expect(markAllMock).not.toHaveBeenCalled();
    expect(res.status).toBeGreaterThanOrEqual(400);
  });

  it("tenant NÃO provado → 403 e nunca marca nada como lido", async () => {
    tenantMock.mockRejectedValue(new ForbiddenError());
    const res = await POST();
    expect(res.status).toBe(403);
    expect(markAllMock).not.toHaveBeenCalled();
  });
});
