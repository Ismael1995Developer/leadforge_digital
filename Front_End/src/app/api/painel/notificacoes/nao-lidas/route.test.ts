import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@backend/lib/auth-guard", () => ({ requireAuth: vi.fn() }));
vi.mock("@backend/lib/spaces/server", () => ({ getAllowedSpaceIds: vi.fn() }));
vi.mock("@backend/lib/notificacoes/tenant", () => ({
  resolveNotificationTenantId: vi.fn(),
}));
vi.mock("@backend/lib/notificacoes/repository", () => ({
  countUnreadNotifications: vi.fn(),
}));

import { requireAuth } from "@backend/lib/auth-guard";
import { ForbiddenError } from "@backend/lib/api";
import { getAllowedSpaceIds } from "@backend/lib/spaces/server";
import { resolveNotificationTenantId } from "@backend/lib/notificacoes/tenant";
import { countUnreadNotifications } from "@backend/lib/notificacoes/repository";
import { GET } from "./route";

const requireAuthMock = requireAuth as unknown as ReturnType<typeof vi.fn>;
const allowedSpacesMock = getAllowedSpaceIds as unknown as ReturnType<
  typeof vi.fn
>;
const tenantMock = resolveNotificationTenantId as unknown as ReturnType<
  typeof vi.fn
>;
const countMock = countUnreadNotifications as unknown as ReturnType<
  typeof vi.fn
>;

beforeEach(() => {
  requireAuthMock.mockReset();
  allowedSpacesMock.mockReset();
  tenantMock.mockReset();
  countMock.mockReset();
  requireAuthMock.mockResolvedValue({ id: "user-1", role: "colaborador" });
  allowedSpacesMock.mockResolvedValue(["marketing"]);
  tenantMock.mockResolvedValue("tenant-do-servidor");
  countMock.mockResolvedValue(0);
});

describe("GET /api/painel/notificacoes/nao-lidas", () => {
  it("conta pro usuário autenticado, no SEU tenant e nos Spaces permitidos", async () => {
    countMock.mockResolvedValue(3);
    const res = await GET();
    const body = await res.json();
    expect(countMock).toHaveBeenCalledWith({
      tenantId: "tenant-do-servidor",
      userId: "user-1",
      allowedSpaces: ["marketing"],
    });
    expect(body).toEqual({ count: 3 });
  });

  it("sem sessão → erro tratado, nunca conta", async () => {
    requireAuthMock.mockRejectedValue(new Error("Não autenticado"));
    const res = await GET();
    expect(countMock).not.toHaveBeenCalled();
    expect(res.status).toBeGreaterThanOrEqual(400);
  });

  it("tenant NÃO provado → 403 e nunca conta (o sino não exibe contador de tenant alheio)", async () => {
    tenantMock.mockRejectedValue(new ForbiddenError());
    const res = await GET();
    expect(res.status).toBe(403);
    expect(countMock).not.toHaveBeenCalled();
  });
});
