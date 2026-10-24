import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

vi.mock("@backend/lib/auth-guard", () => ({ requireAuth: vi.fn() }));
vi.mock("@backend/lib/spaces/server", () => ({ getAllowedSpaceIds: vi.fn() }));
vi.mock("@backend/lib/notificacoes/tenant", () => ({
  resolveNotificationTenantId: vi.fn(),
}));
vi.mock("@backend/lib/notificacoes/repository", () => ({
  markNotificationRead: vi.fn(),
}));

import { requireAuth } from "@backend/lib/auth-guard";
import { getAllowedSpaceIds } from "@backend/lib/spaces/server";
import { resolveNotificationTenantId } from "@backend/lib/notificacoes/tenant";
import { markNotificationRead } from "@backend/lib/notificacoes/repository";
import { ForbiddenError } from "@backend/lib/api";
import { NotFoundError } from "@backend/lib/api-errors";
import { POST } from "./route";

const requireAuthMock = requireAuth as unknown as ReturnType<typeof vi.fn>;
const allowedSpacesMock = getAllowedSpaceIds as unknown as ReturnType<
  typeof vi.fn
>;
const tenantMock = resolveNotificationTenantId as unknown as ReturnType<
  typeof vi.fn
>;
const markReadMock = markNotificationRead as unknown as ReturnType<
  typeof vi.fn
>;

function req(): NextRequest {
  return new NextRequest("http://localhost/api/painel/notificacoes/n1/ler", {
    method: "POST",
  });
}

beforeEach(() => {
  requireAuthMock.mockReset();
  allowedSpacesMock.mockReset();
  tenantMock.mockReset();
  markReadMock.mockReset();
  requireAuthMock.mockResolvedValue({ id: "user-1", role: "colaborador" });
  allowedSpacesMock.mockResolvedValue(["marketing"]);
  tenantMock.mockResolvedValue("tenant-do-servidor");
  markReadMock.mockResolvedValue(undefined);
});

describe("POST /api/painel/notificacoes/[id]/ler", () => {
  it("marca como lida com o escopo do SERVIDOR (usuário, tenant e Spaces), nunca um valor do body", async () => {
    const res = await POST(req(), { params: Promise.resolve({ id: "n1" }) });
    expect(markReadMock).toHaveBeenCalledWith("n1", {
      tenantId: "tenant-do-servidor",
      userId: "user-1",
      allowedSpaces: ["marketing"],
    });
    expect(res.status).toBe(200);
  });

  it("notificação de outro usuário, tenant ou Space (ou inexistente) → 404, não vaza existência", async () => {
    markReadMock.mockRejectedValue(new NotFoundError());
    const res = await POST(req(), {
      params: Promise.resolve({ id: "notificacao-de-outro-usuario" }),
    });
    expect(res.status).toBe(404);
  });

  it("sem sessão → erro tratado, nunca marca", async () => {
    requireAuthMock.mockRejectedValue(new Error("Não autenticado"));
    const res = await POST(req(), { params: Promise.resolve({ id: "n1" }) });
    expect(markReadMock).not.toHaveBeenCalled();
    expect(res.status).toBeGreaterThanOrEqual(400);
  });

  it("tenant NÃO provado → 403 e nunca marca (nem descobre se o id existe)", async () => {
    tenantMock.mockRejectedValue(new ForbiddenError());
    const res = await POST(req(), { params: Promise.resolve({ id: "n1" }) });
    expect(res.status).toBe(403);
    expect(markReadMock).not.toHaveBeenCalled();
  });
});
