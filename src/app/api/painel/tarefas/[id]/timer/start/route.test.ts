import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

vi.mock("@backend/lib/auth-guard", () => ({
  requireAuth: vi.fn(),
}));
vi.mock("@backend/lib/tarefas/repository", () => ({
  startTimerSession: vi.fn(),
}));

import { requireAuth } from "@backend/lib/auth-guard";
import { startTimerSession } from "@backend/lib/tarefas/repository";
import { POST } from "./route";

const requireAuthMock = requireAuth as unknown as ReturnType<typeof vi.fn>;
const startMock = startTimerSession as unknown as ReturnType<typeof vi.fn>;

function req(body: unknown): NextRequest {
  return new NextRequest(
    "http://localhost/api/painel/tarefas/task-1/timer/start",
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    },
  );
}

beforeEach(() => {
  requireAuthMock.mockReset();
  startMock.mockReset();
  vi.spyOn(console, "error").mockImplementation(() => {});
  requireAuthMock.mockResolvedValue({ id: "user-1", role: "colaborador" });
  startMock.mockResolvedValue({
    taskId: "task-1",
    executor: "HUMAN",
    startedAt: "2026-08-19T12:00:00.000Z",
    baseSeconds: 0,
    preempted: null,
  });
});

describe("POST /api/painel/tarefas/[id]/timer/start", () => {
  it("passa userId da sessão autenticada, nunca do corpo", async () => {
    await POST(req({ executor: "HUMAN", userId: "outro-usuario-forjado" }), {
      params: Promise.resolve({ id: "task-1" }),
    });

    expect(startMock).toHaveBeenCalledWith("task-1", "user-1", "HUMAN");
  });

  it("ignora startedAt/seconds enviados pelo client — não fazem parte do schema aceito", async () => {
    await POST(
      req({
        executor: "HUMAN",
        startedAt: "2000-01-01T00:00:00.000Z",
        seconds: 999999,
      }),
      { params: Promise.resolve({ id: "task-1" }) },
    );

    // A função de repositório só recebe (taskId, userId, executor) — nada
    // vindo do corpo além do executor chega até ela.
    expect(startMock).toHaveBeenCalledWith("task-1", "user-1", "HUMAN");
    expect(startMock.mock.calls[0]).toHaveLength(3);
  });

  it("sem sessão autenticada → erro tratado por handleApiError, não chama o repositório", async () => {
    requireAuthMock.mockRejectedValue(new Error("Não autenticado"));

    const res = await POST(req({}), {
      params: Promise.resolve({ id: "task-1" }),
    });

    expect(startMock).not.toHaveBeenCalled();
    expect(res.status).toBeGreaterThanOrEqual(400);
  });

  it("executor inválido → 400, sem chamar o repositório", async () => {
    const res = await POST(req({ executor: "ROBOT" }), {
      params: Promise.resolve({ id: "task-1" }),
    });

    expect(res.status).toBe(400);
    expect(startMock).not.toHaveBeenCalled();
  });

  it("devolve a sessão + eventual preempção no corpo da resposta", async () => {
    startMock.mockResolvedValue({
      taskId: "task-1",
      executor: "HUMAN",
      startedAt: "2026-08-19T12:00:00.000Z",
      baseSeconds: 30,
      preempted: { taskId: "task-0", trackedSeconds: 120, seconds: 90 },
    });

    const res = await POST(req({}), {
      params: Promise.resolve({ id: "task-1" }),
    });
    const body = await res.json();

    expect(body.ok).toBe(true);
    expect(body.preempted).toEqual({
      taskId: "task-0",
      trackedSeconds: 120,
      seconds: 90,
    });
  });
});

describe("POST /api/painel/tarefas/[id]/timer/start — executor pelo servidor", () => {
  it("chave de agente grava AI mesmo pedindo HUMAN", async () => {
    requireAuthMock.mockResolvedValue({
      id: "agente-1",
      role: "colaborador",
      via: "api-key",
    });
    await POST(req({ executor: "HUMAN" }), {
      params: Promise.resolve({ id: "task-1" }),
    });
    expect(startMock).toHaveBeenCalledWith("task-1", "agente-1", "AI");
  });

  it("chave de agente sem executor também grava AI", async () => {
    requireAuthMock.mockResolvedValue({
      id: "agente-1",
      role: "colaborador",
      via: "api-key",
    });
    await POST(req({}), { params: Promise.resolve({ id: "task-1" }) });
    expect(startMock).toHaveBeenCalledWith("task-1", "agente-1", "AI");
  });
});
