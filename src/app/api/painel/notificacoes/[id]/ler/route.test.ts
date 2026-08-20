import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

vi.mock("@/lib/auth-guard", () => ({ requireAuth: vi.fn() }));
vi.mock("@/lib/notificacoes/repository", () => ({
  markNotificationRead: vi.fn(),
}));

import { requireAuth } from "@/lib/auth-guard";
import { markNotificationRead } from "@/lib/notificacoes/repository";
import { NotFoundError } from "@/lib/api-errors";
import { POST } from "./route";

const requireAuthMock = requireAuth as unknown as ReturnType<typeof vi.fn>;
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
  markReadMock.mockReset();
  requireAuthMock.mockResolvedValue({ id: "user-1", role: "colaborador" });
  markReadMock.mockResolvedValue(undefined);
});

describe("POST /api/painel/notificacoes/[id]/ler", () => {
  it("marca como lida usando o userId da sessão, nunca um valor do body", async () => {
    const res = await POST(req(), { params: Promise.resolve({ id: "n1" }) });
    expect(markReadMock).toHaveBeenCalledWith("n1", "user-1");
    expect(res.status).toBe(200);
  });

  it("notificação de outro usuário (ou inexistente) → 404, não vaza existência", async () => {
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
});
