import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

vi.mock("@/lib/auth-guard", () => ({
  requireAuth: vi.fn(),
}));
vi.mock("@/lib/usuarios/repository", () => ({
  getSchedule: vi.fn(),
  upsertSchedule: vi.fn(),
}));
vi.mock("@/lib/spaces/server", () => ({
  getActiveSpaceId: vi.fn(),
}));

import { requireAuth } from "@/lib/auth-guard";
import { getSchedule, upsertSchedule } from "@/lib/usuarios/repository";
import { getActiveSpaceId } from "@/lib/spaces/server";
import { GET, PUT } from "./route";

const requireAuthMock = requireAuth as unknown as ReturnType<typeof vi.fn>;
const getScheduleMock = getSchedule as unknown as ReturnType<typeof vi.fn>;
const upsertScheduleMock = upsertSchedule as unknown as ReturnType<
  typeof vi.fn
>;
const getActiveSpaceIdMock = getActiveSpaceId as unknown as ReturnType<
  typeof vi.fn
>;

const params = { params: Promise.resolve({ id: "user-1" }) };

function putReq(body: unknown): NextRequest {
  return new NextRequest(
    "http://localhost/api/painel/usuarios/user-1/horario",
    {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    },
  );
}

function validBody(overrides: Record<string, unknown> = {}) {
  return {
    workDays: [1, 2, 3, 4, 5],
    workStart: "08:00",
    workEnd: "18:00",
    breaks: [],
    autoPause: true,
    autoCloseAtEnd: true,
    ...overrides,
  };
}

beforeEach(() => {
  requireAuthMock.mockReset();
  getScheduleMock.mockReset();
  upsertScheduleMock.mockReset();
  getActiveSpaceIdMock.mockReset();
  vi.spyOn(console, "error").mockImplementation(() => {});
  requireAuthMock.mockResolvedValue({ id: "user-1", role: "colaborador" });
  getActiveSpaceIdMock.mockResolvedValue("marketing");
  getScheduleMock.mockResolvedValue({ userId: "user-1", space: "marketing" });
  upsertScheduleMock.mockResolvedValue({
    userId: "user-1",
    space: "marketing",
  });
});

describe("GET /api/painel/usuarios/[id]/horario", () => {
  it("busca o horário no espaço resolvido pelo contexto autenticado, não por parâmetro do client", async () => {
    await GET(new NextRequest("http://localhost/x"), params);

    expect(getActiveSpaceIdMock).toHaveBeenCalled();
    expect(getScheduleMock).toHaveBeenCalledWith("user-1", "marketing");
  });

  it("colaborador não pode ver horário de outro usuário", async () => {
    requireAuthMock.mockResolvedValue({
      id: "outro-user",
      role: "colaborador",
    });

    const res = await GET(new NextRequest("http://localhost/x"), params);

    expect(res.status).toBeGreaterThanOrEqual(400);
    expect(getScheduleMock).not.toHaveBeenCalled();
  });

  it("admin pode ver horário de qualquer usuário", async () => {
    requireAuthMock.mockResolvedValue({ id: "admin-1", role: "admin" });

    await GET(new NextRequest("http://localhost/x"), params);

    expect(getScheduleMock).toHaveBeenCalledWith("user-1", "marketing");
  });
});

describe("PUT /api/painel/usuarios/[id]/horario", () => {
  it("6. ignora um Space forjado no corpo — o espaço usado é sempre o do contexto autenticado", async () => {
    getActiveSpaceIdMock.mockResolvedValue("marketing");

    await PUT(
      putReq({ ...validBody(), space: "solar" }), // tentativa cross-Space via body
      params,
    );

    expect(upsertScheduleMock).toHaveBeenCalledTimes(1);
    // 2º argumento é sempre o space resolvido no servidor — nunca "solar".
    expect(upsertScheduleMock).toHaveBeenCalledWith(
      "user-1",
      "marketing",
      expect.not.objectContaining({ space: "solar" }),
    );
  });

  it("troca de espaço ativo (cookie) muda o espaço usado no upsert, sem o client informar nada", async () => {
    getActiveSpaceIdMock.mockResolvedValue("solar");

    await PUT(putReq(validBody()), params);

    expect(upsertScheduleMock).toHaveBeenCalledWith(
      "user-1",
      "solar",
      expect.anything(),
    );
  });

  it("colaborador não pode editar horário de outro usuário", async () => {
    requireAuthMock.mockResolvedValue({
      id: "outro-user",
      role: "colaborador",
    });

    const res = await PUT(putReq(validBody()), params);

    expect(res.status).toBeGreaterThanOrEqual(400);
    expect(upsertScheduleMock).not.toHaveBeenCalled();
  });

  it("corpo inválido → 400, sem chamar o repositório", async () => {
    const res = await PUT(
      putReq({ workDays: [1], workStart: "25:99" }),
      params,
    );

    expect(res.status).toBe(400);
    expect(upsertScheduleMock).not.toHaveBeenCalled();
  });

  it("timezone fora do padrão IANA → 400", async () => {
    const res = await PUT(
      putReq(validBody({ timezone: "Não/Existe" })),
      params,
    );

    expect(res.status).toBe(400);
    expect(upsertScheduleMock).not.toHaveBeenCalled();
  });
});
