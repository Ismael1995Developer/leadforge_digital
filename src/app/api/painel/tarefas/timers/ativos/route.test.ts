import { describe, it, expect, vi, beforeEach } from "vitest";
import { GET } from "./route";

vi.mock("@backend/lib/auth-guard", () => ({
  requireAuth: vi.fn(),
}));
vi.mock("@backend/lib/tarefas/repository", () => ({
  listActiveSessions: vi.fn(),
}));

import { requireAuth } from "@backend/lib/auth-guard";
import { listActiveSessions } from "@backend/lib/tarefas/repository";

const requireAuthMock = requireAuth as unknown as ReturnType<typeof vi.fn>;
const listMock = listActiveSessions as unknown as ReturnType<typeof vi.fn>;

beforeEach(() => {
  requireAuthMock.mockReset();
  listMock.mockReset();
  vi.spyOn(console, "error").mockImplementation(() => {});
  requireAuthMock.mockResolvedValue({ id: "user-1", role: "colaborador" });
  listMock.mockResolvedValue([]);
});

describe("GET /api/painel/tarefas/timers/ativos", () => {
  it("consulta as sessões do usuário autenticado (nunca um id vindo de fora)", async () => {
    await GET();
    expect(listMock).toHaveBeenCalledWith("user-1");
  });

  it("devolve a lista de sessões no envelope esperado", async () => {
    listMock.mockResolvedValue([
      {
        taskId: "task-1",
        taskTitle: "Tarefa 1",
        executor: "HUMAN",
        startedAt: "2026-08-19T12:00:00.000Z",
        baseSeconds: 30,
      },
    ]);

    const res = await GET();
    const body = await res.json();

    expect(body.sessions).toHaveLength(1);
    expect(body.sessions[0].taskId).toBe("task-1");
  });

  it("sem sessão autenticada → erro tratado, não chama o repositório", async () => {
    requireAuthMock.mockRejectedValue(new Error("Não autenticado"));

    const res = await GET();

    expect(listMock).not.toHaveBeenCalled();
    expect(res.status).toBeGreaterThanOrEqual(400);
  });
});
