import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { NextRequest } from "next/server";
import { promises as fs } from "fs";
import os from "os";
import path from "path";

vi.mock("@/auth", () => ({ auth: vi.fn() }));
vi.mock("@backend/lib/prisma", () => ({
  prisma: {
    user: { findUnique: vi.fn() },
    technicalLogEvent: { findMany: vi.fn() },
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
const logFindMany = prisma.technicalLogEvent.findMany as unknown as ReturnType<
  typeof vi.fn
>;

let tmpDir: string;
const originalLogDir = process.env.LOG_DIR;

function req(query = ""): NextRequest {
  return new NextRequest(
    `http://localhost/api/painel/observabilidade/logs/export${query}`,
  );
}

function mockMasterAdmin() {
  authMock.mockResolvedValue({ user: { id: "user-1", role: "admin" } });
  userFindUnique.mockResolvedValue({
    role: "admin",
    active: true,
    isMasterAdmin: true,
  });
}

function mockColaborador() {
  authMock.mockResolvedValue({ user: { id: "u", role: "colaborador" } });
  userFindUnique.mockResolvedValue({
    role: "colaborador",
    active: true,
    isMasterAdmin: false,
  });
}

beforeEach(async () => {
  tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "leadforge-export-route-"));
  process.env.LOG_DIR = tmpDir;
  authMock.mockReset();
  userFindUnique.mockReset();
  logFindMany.mockReset();
  logFindMany.mockResolvedValue([]);
});

afterEach(async () => {
  await fs.rm(tmpDir, { recursive: true, force: true });
  if (originalLogDir === undefined) delete process.env.LOG_DIR;
  else process.env.LOG_DIR = originalLogDir;
});

describe("GET .../logs/export — autorização", () => {
  it("sem sessão (sem autenticação) → bloqueado (401)", async () => {
    authMock.mockResolvedValue(null);
    const res = await GET(req("?from=2026-08-01&to=2026-08-01"));
    expect(res.status).toBe(401);
  });

  it("colaborador → 403", async () => {
    mockColaborador();
    const res = await GET(req("?from=2026-08-01&to=2026-08-01"));
    expect(res.status).toBe(403);
  });
});

describe("GET .../logs/export — arquivo (source=file, default)", () => {
  beforeEach(() => mockMasterAdmin());

  it("master admin → NDJSON como anexo com headers corretos", async () => {
    await fs.writeFile(
      path.join(tmpDir, "app-2026-08-01.jsonl"),
      JSON.stringify({ level: "ERROR", scope: "api", requestId: "r1" }) + "\n",
    );

    const res = await GET(req("?from=2026-08-01&to=2026-08-01"));
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toBe("application/x-ndjson");
    expect(res.headers.get("Content-Disposition")).toBe(
      'attachment; filename="leadforge-logs-2026-08-01-2026-08-01.jsonl"',
    );
    const body = await res.text();
    expect(body).toContain("r1");
  });

  it("path traversal via 'from' é impossível — rejeitado com erro controlado", async () => {
    const res = await GET(req("?from=../../../etc/passwd&to=2026-08-01"));
    expect(res.status).toBe(400);
  });

  it("intervalo excessivo de exportação → erro controlado, não crash", async () => {
    const res = await GET(req("?from=2020-01-01&to=2020-12-31"));
    expect(res.status).toBe(400);
  });
});

describe("GET .../logs/export — visão persistida (source=db)", () => {
  beforeEach(() => mockMasterAdmin());

  it("exporta a partir do banco reaproveitando os filtros da listagem", async () => {
    logFindMany.mockResolvedValue([
      {
        id: "log-1",
        level: "ERROR",
        scope: "api",
        action: null,
        message: "falha",
        errorName: null,
        sanitizedStack: null,
        requestId: "req-db-1",
        path: null,
        method: null,
        statusCode: null,
        tenantId: null,
        space: null,
        userId: null,
        metadata: null,
        createdAt: new Date("2026-08-18T12:00:00.000Z"),
      },
    ]);

    const res = await GET(req("?source=db&scope=api"));
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toBe("application/x-ndjson");
    const body = await res.text();
    expect(body).toContain("req-db-1");
  });
});
