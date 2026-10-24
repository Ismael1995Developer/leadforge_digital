import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

vi.mock("@backend/lib/auth-guard", () => ({
  requireAuth: vi.fn(),
}));
vi.mock("@backend/lib/tarefas/repository", () => ({
  createManualTimeEntry: vi.fn(),
}));

import { requireAuth } from "@backend/lib/auth-guard";
import { createManualTimeEntry } from "@backend/lib/tarefas/repository";
import { POST } from "./route";

const requireAuthMock = requireAuth as unknown as ReturnType<typeof vi.fn>;
const createManualMock = createManualTimeEntry as unknown as ReturnType<
  typeof vi.fn
>;

function req(body: unknown): NextRequest {
  return new NextRequest(
    "http://localhost/api/painel/tarefas/task-1/tempo/manual",
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    },
  );
}

const validBody = {
  startedAt: "2026-03-10T10:00:00.000Z",
  endedAt: "2026-03-10T11:00:00.000Z",
  justification: "Trabalho executado offline",
};

beforeEach(() => {
  requireAuthMock.mockReset();
  createManualMock.mockReset();
  vi.spyOn(console, "error").mockImplementation(() => {});
  requireAuthMock.mockResolvedValue({ id: "user-1", role: "colaborador" });
  createManualMock.mockResolvedValue({
    entryId: "entry-1",
    seconds: 3600,
    regularSeconds: 3600,
    overtimeSeconds: 0,
    trackedSeconds: 3600,
  });
});

describe("POST /api/painel/tarefas/[id]/tempo/manual", () => {
  it("passa userId/isAdmin da sessão autenticada pro repositório, nunca do corpo", async () => {
    await POST(req({ ...validBody, isAdmin: true, userId: "outro-forjado" }), {
      params: Promise.resolve({ id: "task-1" }),
    });

    expect(createManualMock).toHaveBeenCalledWith(
      "task-1",
      expect.objectContaining(validBody),
      { userId: "user-1", isAdmin: false },
    );
  });

  it("colaborador (role !== admin) sempre chega ao repositório com isAdmin: false", async () => {
    requireAuthMock.mockResolvedValue({ id: "user-2", role: "colaborador" });
    await POST(req(validBody), { params: Promise.resolve({ id: "task-1" }) });
    expect(createManualMock).toHaveBeenCalledWith("task-1", expect.anything(), {
      userId: "user-2",
      isAdmin: false,
    });
  });

  it("admin chega ao repositório com isAdmin: true", async () => {
    requireAuthMock.mockResolvedValue({ id: "admin-1", role: "admin" });
    await POST(req(validBody), { params: Promise.resolve({ id: "task-1" }) });
    expect(createManualMock).toHaveBeenCalledWith("task-1", expect.anything(), {
      userId: "admin-1",
      isAdmin: true,
    });
  });

  it("ignora seconds/regularSeconds/overtimeSeconds/space enviados pelo client — não chegam ao repositório", async () => {
    await POST(
      req({
        ...validBody,
        seconds: 999999,
        regularSeconds: 999999,
        overtimeSeconds: 0,
        space: "solar",
      }),
      { params: Promise.resolve({ id: "task-1" }) },
    );

    const [, input] = createManualMock.mock.calls[0];
    expect(input).not.toHaveProperty("seconds");
    expect(input).not.toHaveProperty("regularSeconds");
    expect(input).not.toHaveProperty("overtimeSeconds");
    expect(input).not.toHaveProperty("space");
  });

  it("sem sessão autenticada → erro tratado, não chama o repositório", async () => {
    requireAuthMock.mockRejectedValue(new Error("Não autenticado"));

    const res = await POST(req(validBody), {
      params: Promise.resolve({ id: "task-1" }),
    });

    expect(createManualMock).not.toHaveBeenCalled();
    expect(res.status).toBeGreaterThanOrEqual(400);
  });

  it("justificativa vazia → 400, sem chamar o repositório", async () => {
    const res = await POST(req({ ...validBody, justification: "" }), {
      params: Promise.resolve({ id: "task-1" }),
    });

    expect(res.status).toBe(400);
    expect(createManualMock).not.toHaveBeenCalled();
  });

  it("devolve seconds/regularSeconds/overtimeSeconds calculados no corpo da resposta", async () => {
    const res = await POST(req(validBody), {
      params: Promise.resolve({ id: "task-1" }),
    });
    const body = await res.json();

    expect(res.status).toBe(201);
    expect(body).toMatchObject({
      ok: true,
      seconds: 3600,
      regularSeconds: 3600,
      overtimeSeconds: 0,
    });
  });
});

describe("POST /api/painel/tarefas/[id]/tempo/manual — chave de agente", () => {
  it("recusa com 403 e não grava nada", async () => {
    requireAuthMock.mockResolvedValue({
      id: "agente-1",
      role: "colaborador",
      via: "api-key",
    });
    const res = await POST(req(validBody), {
      params: Promise.resolve({ id: "task-1" }),
    });
    expect(res.status).toBe(403);
    expect(createManualMock).not.toHaveBeenCalled();
  });
});
