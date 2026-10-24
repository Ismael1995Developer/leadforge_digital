import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

vi.mock("@backend/lib/auth-guard", () => ({
  requireAuth: vi.fn(),
}));
vi.mock("@backend/lib/tarefas/repository", () => ({
  stopTimerSession: vi.fn(),
}));

import { requireAuth } from "@backend/lib/auth-guard";
import { stopTimerSession } from "@backend/lib/tarefas/repository";
import { POST } from "./route";

const requireAuthMock = requireAuth as unknown as ReturnType<typeof vi.fn>;
const stopMock = stopTimerSession as unknown as ReturnType<typeof vi.fn>;

function req(body?: unknown): NextRequest {
  return new NextRequest(
    "http://localhost/api/painel/tarefas/task-1/timer/stop",
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    },
  );
}

beforeEach(() => {
  requireAuthMock.mockReset();
  stopMock.mockReset();
  vi.spyOn(console, "error").mockImplementation(() => {});
  requireAuthMock.mockResolvedValue({ id: "user-1", role: "colaborador" });
  stopMock.mockResolvedValue({
    taskId: "task-1",
    stopped: true,
    seconds: 42,
    trackedSeconds: 42,
  });
});

describe("POST /api/painel/tarefas/[id]/timer/stop", () => {
  it("chama o repositório só com taskId + userId da sessão — nenhuma duração/tempo vem do corpo", async () => {
    await POST(req({ seconds: 999999, endedAt: "2099-01-01T00:00:00.000Z" }), {
      params: Promise.resolve({ id: "task-1" }),
    });

    expect(stopMock).toHaveBeenCalledWith("task-1", "user-1");
    expect(stopMock.mock.calls[0]).toHaveLength(2);
  });

  it("devolve stopped/seconds/trackedSeconds calculados pelo servidor", async () => {
    const res = await POST(req(), {
      params: Promise.resolve({ id: "task-1" }),
    });
    const body = await res.json();

    expect(body).toEqual({
      ok: true,
      taskId: "task-1",
      stopped: true,
      seconds: 42,
      trackedSeconds: 42,
    });
  });

  it("Stop duplicado (sem sessão ativa) devolve stopped:false, sem lançar", async () => {
    stopMock.mockResolvedValue({
      taskId: "task-1",
      stopped: false,
      seconds: 0,
      trackedSeconds: 42,
    });

    const res = await POST(req(), {
      params: Promise.resolve({ id: "task-1" }),
    });

    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.stopped).toBe(false);
  });

  it("sem sessão autenticada → erro tratado, não chama o repositório", async () => {
    requireAuthMock.mockRejectedValue(new Error("Não autenticado"));

    const res = await POST(req(), {
      params: Promise.resolve({ id: "task-1" }),
    });

    expect(stopMock).not.toHaveBeenCalled();
    expect(res.status).toBeGreaterThanOrEqual(400);
  });
});
