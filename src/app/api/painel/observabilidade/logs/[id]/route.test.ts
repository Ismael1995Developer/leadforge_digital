import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

vi.mock("@/auth", () => ({ auth: vi.fn() }));
vi.mock("@backend/lib/prisma", () => ({
  prisma: {
    user: { findUnique: vi.fn() },
    technicalLogEvent: { findUnique: vi.fn() },
  },
}));
vi.mock("@backend/lib/observability/logger", () => ({ logError: vi.fn() }));

import { auth } from "@/auth";
import { prisma } from "@backend/lib/prisma";
import { GET } from "./route";

const authMock = auth as unknown as ReturnType<typeof vi.fn>;
const userFindUnique = prisma.user.findUnique as unknown as ReturnType<
  typeof vi.fn
>;
const logFindUnique = prisma.technicalLogEvent
  .findUnique as unknown as ReturnType<typeof vi.fn>;

function req(): NextRequest {
  return new NextRequest(
    "http://localhost/api/painel/observabilidade/logs/log-1",
  );
}

function ctx(id: string) {
  return { params: Promise.resolve({ id }) };
}

function mockMasterAdmin() {
  authMock.mockResolvedValue({ user: { id: "user-1", role: "admin" } });
  userFindUnique.mockResolvedValue({
    role: "admin",
    active: true,
    isMasterAdmin: true,
  });
}

beforeEach(() => {
  authMock.mockReset();
  userFindUnique.mockReset();
  logFindUnique.mockReset();
});

describe("GET /api/painel/observabilidade/logs/[id]", () => {
  it("colaborador → 403", async () => {
    authMock.mockResolvedValue({ user: { id: "u", role: "colaborador" } });
    userFindUnique.mockResolvedValue({
      role: "colaborador",
      active: true,
      isMasterAdmin: false,
    });
    const res = await GET(req(), ctx("log-1"));
    expect(res.status).toBe(403);
  });

  it("master admin → retorna o detalhe já persistido", async () => {
    mockMasterAdmin();
    logFindUnique.mockResolvedValue({
      id: "log-1",
      level: "ERROR",
      scope: "api",
      action: "unhandled-error",
      message: "falha",
      errorName: "Error",
      sanitizedStack: "Error: falha",
      requestId: "req-1",
      path: "/api/x",
      method: "GET",
      statusCode: 500,
      tenantId: "leadforge",
      space: "marketing",
      userId: "user-2",
      metadata: { note: "algo" },
      createdAt: new Date("2026-08-18T12:00:00.000Z"),
    });

    const res = await GET(req(), ctx("log-1"));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.log.id).toBe("log-1");
    expect(body.log.sanitizedStack).toBe("Error: falha");
  });

  it("master admin, id inexistente → 404", async () => {
    mockMasterAdmin();
    logFindUnique.mockResolvedValue(null);
    const res = await GET(req(), ctx("nao-existe"));
    expect(res.status).toBe(404);
  });

  it("nunca busca dado adicional de User/Client para enriquecer a resposta", async () => {
    mockMasterAdmin();
    logFindUnique.mockResolvedValue({
      id: "log-1",
      level: "WARN",
      scope: "api",
      action: null,
      message: "aviso",
      errorName: null,
      sanitizedStack: null,
      requestId: null,
      path: null,
      method: null,
      statusCode: null,
      tenantId: null,
      space: null,
      userId: "user-2",
      metadata: null,
      createdAt: new Date("2026-08-18T12:00:00.000Z"),
    });
    await GET(req(), ctx("log-1"));
    // Só a query do próprio TechnicalLogEvent — nenhuma outra tabela.
    expect(logFindUnique).toHaveBeenCalledTimes(1);
  });
});
