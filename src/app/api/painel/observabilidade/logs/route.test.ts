import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

vi.mock("@/auth", () => ({ auth: vi.fn() }));
vi.mock("@backend/lib/prisma", () => ({
  prisma: {
    user: { findUnique: vi.fn() },
    technicalLogEvent: {
      findMany: vi.fn(),
      count: vi.fn(),
      groupBy: vi.fn(),
    },
  },
}));
// `handleApiError` chama `logError` no branch de erro 500 — mockado aqui pra
// este teste de rota não tocar o logger real (Prisma/filesystem de verdade).
vi.mock("@backend/lib/observability/logger", () => ({ logError: vi.fn() }));

import { auth } from "@/auth";
import { prisma } from "@backend/lib/prisma";
import { GET } from "./route";

const authMock = auth as unknown as ReturnType<typeof vi.fn>;
const userFindUnique = prisma.user.findUnique as unknown as ReturnType<
  typeof vi.fn
>;
const findMany = prisma.technicalLogEvent.findMany as unknown as ReturnType<
  typeof vi.fn
>;
const count = prisma.technicalLogEvent.count as unknown as ReturnType<
  typeof vi.fn
>;
const groupBy = prisma.technicalLogEvent.groupBy as unknown as ReturnType<
  typeof vi.fn
>;

function req(query = ""): NextRequest {
  return new NextRequest(
    `http://localhost/api/painel/observabilidade/logs${query}`,
  );
}

function mockSession(role: string | null) {
  if (role === null) {
    authMock.mockResolvedValue(null);
    return;
  }
  authMock.mockResolvedValue({ user: { id: "user-1", role } });
}

beforeEach(() => {
  authMock.mockReset();
  userFindUnique.mockReset();
  findMany.mockReset();
  count.mockReset();
  groupBy.mockReset();
  findMany.mockResolvedValue([]);
  count.mockResolvedValue(0);
  groupBy.mockResolvedValue([]);
});

describe("GET /api/painel/observabilidade/logs — autorização", () => {
  it("sem sessão → 401", async () => {
    mockSession(null);
    const res = await GET(req());
    expect(res.status).toBe(401);
  });

  it("colaborador → 403", async () => {
    mockSession("colaborador");
    userFindUnique.mockResolvedValue({
      role: "colaborador",
      active: true,
      isMasterAdmin: false,
    });
    const res = await GET(req());
    expect(res.status).toBe(403);
  });

  it("admin comum (sem flag master) → 403", async () => {
    mockSession("admin");
    userFindUnique.mockResolvedValue({
      role: "admin",
      active: true,
      isMasterAdmin: false,
    });
    const res = await GET(req());
    expect(res.status).toBe(403);
  });

  it("master admin ativo → 200 com o formato esperado", async () => {
    mockSession("admin");
    userFindUnique.mockResolvedValue({
      role: "admin",
      active: true,
      isMasterAdmin: true,
    });
    const res = await GET(req());
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toHaveProperty("logs");
    expect(body).toHaveProperty("counters");
    expect(body).toHaveProperty("page");
    expect(body).toHaveProperty("pageSize");
  });
});

describe("GET /api/painel/observabilidade/logs — pageSize", () => {
  beforeEach(() => {
    mockSession("admin");
    userFindUnique.mockResolvedValue({
      role: "admin",
      active: true,
      isMasterAdmin: true,
    });
  });

  it("pageSize excessivo é limitado a 100, nunca retorna milhares de registros", async () => {
    const res = await GET(req("?pageSize=999999"));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.pageSize).toBe(100);
    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({ take: 100 }),
    );
  });
});

describe("GET /api/painel/observabilidade/logs — filtros inválidos e erro interno", () => {
  beforeEach(() => {
    mockSession("admin");
    userFindUnique.mockResolvedValue({
      role: "admin",
      active: true,
      isMasterAdmin: true,
    });
  });

  it("level inválido → 400 (não 500, não repassa cru pro Prisma)", async () => {
    const res = await GET(req("?level=NAO_EXISTE"));
    expect(res.status).toBe(400);
  });

  it("erro inesperado do repositório → handleApiError (500 genérico)", async () => {
    findMany.mockRejectedValue(new Error("conexão com o banco caiu"));
    const res = await GET(req());
    expect(res.status).toBe(500);
    const body = await res.json();
    expect(body.error).toBe("Erro interno do servidor.");
  });

  it("não aceita filtro Prisma arbitrário via query string", async () => {
    // "where" não é um filtro reconhecido — a rota só lê os campos nomeados
    // (level/scope/action/requestId/from/to/message/page/pageSize).
    const res = await GET(req('?where={"id":{"not":null}}'));
    expect(res.status).toBe(200);
    const call = findMany.mock.calls[0][0];
    expect(call.where).not.toHaveProperty("id");
  });
});
