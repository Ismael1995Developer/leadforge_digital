import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@backend/lib/prisma", () => ({
  prisma: {
    technicalLogEvent: {
      findMany: vi.fn(),
      findUnique: vi.fn(),
      count: vi.fn(),
      groupBy: vi.fn(),
    },
  },
}));

import { prisma } from "@backend/lib/prisma";
import { BadRequestError } from "@backend/lib/api-errors";
import {
  listTechnicalLogs,
  getTechnicalLogDetail,
  exportTechnicalLogsFromDb,
} from "./repository";

const findMany = prisma.technicalLogEvent.findMany as unknown as ReturnType<
  typeof vi.fn
>;
const findUnique = prisma.technicalLogEvent.findUnique as unknown as ReturnType<
  typeof vi.fn
>;
const count = prisma.technicalLogEvent.count as unknown as ReturnType<
  typeof vi.fn
>;
const groupBy = prisma.technicalLogEvent.groupBy as unknown as ReturnType<
  typeof vi.fn
>;

function row(overrides: Record<string, unknown> = {}) {
  return {
    id: "log-1",
    level: "ERROR",
    scope: "api",
    action: "unhandled-error",
    message: "falha",
    errorName: "Error",
    sanitizedStack: "Error: falha\n    at x (/app/x.ts:1:1)",
    requestId: "req-1",
    path: "/api/painel/leads",
    method: "GET",
    statusCode: 500,
    tenantId: "leadforge",
    space: "marketing",
    userId: "user-1",
    metadata: { note: "algo" },
    createdAt: new Date("2026-08-18T12:00:00.000Z"),
    ...overrides,
  };
}

beforeEach(() => {
  findMany.mockReset();
  findUnique.mockReset();
  count.mockReset();
  groupBy.mockReset();
  findMany.mockResolvedValue([]);
  count.mockResolvedValue(0);
  groupBy.mockResolvedValue([]);
});

describe("listTechnicalLogs — paginação", () => {
  it("usa page/pageSize default quando não informados", async () => {
    await listTechnicalLogs({});
    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({ skip: 0, take: 20 }),
    );
  });

  it("calcula skip a partir da página pedida", async () => {
    await listTechnicalLogs({ page: 3, pageSize: 10 });
    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({ skip: 20, take: 10 }),
    );
  });

  it("limita pageSize a 100 mesmo pedindo mais", async () => {
    await listTechnicalLogs({ pageSize: 99_999 });
    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({ take: 100 }),
    );
  });

  it("nunca deixa page/pageSize caírem abaixo de 1", async () => {
    await listTechnicalLogs({ page: -5, pageSize: 0 });
    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({ skip: 0, take: 1 }),
    );
  });

  it("ordena por createdAt desc", async () => {
    await listTechnicalLogs({});
    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({ orderBy: { createdAt: "desc" } }),
    );
  });
});

describe("listTechnicalLogs — filtros", () => {
  it("monta where com level/scope/action/requestId", async () => {
    await listTechnicalLogs({
      level: "ERROR",
      scope: "api",
      action: "unhandled-error",
      requestId: "req-1",
    });
    const call = findMany.mock.calls[0][0];
    expect(call.where).toMatchObject({
      level: "ERROR",
      scope: "api",
      action: "unhandled-error",
      requestId: "req-1",
    });
  });

  it("filtra message por contains case-insensitive", async () => {
    await listTechnicalLogs({ message: "timeout" });
    const call = findMany.mock.calls[0][0];
    expect(call.where.message).toEqual({
      contains: "timeout",
      mode: "insensitive",
    });
  });

  it("monta intervalo de datas a partir de from/to", async () => {
    await listTechnicalLogs({ from: "2026-08-01", to: "2026-08-18" });
    const call = findMany.mock.calls[0][0];
    expect(call.where.createdAt.gte.toISOString()).toBe(
      "2026-08-01T00:00:00.000Z",
    );
    expect(call.where.createdAt.lte.toISOString()).toBe(
      "2026-08-18T23:59:59.999Z",
    );
  });

  it("rejeita level inválido com BadRequestError", async () => {
    await expect(
      listTechnicalLogs({ level: "NOT_A_LEVEL" }),
    ).rejects.toBeInstanceOf(BadRequestError);
    expect(findMany).not.toHaveBeenCalled();
  });

  it("rejeita data em formato inválido", async () => {
    await expect(
      listTechnicalLogs({ from: "18/08/2026" }),
    ).rejects.toBeInstanceOf(BadRequestError);
  });

  it("rejeita from depois de to", async () => {
    await expect(
      listTechnicalLogs({ from: "2026-08-18", to: "2026-08-01" }),
    ).rejects.toBeInstanceOf(BadRequestError);
  });

  it("não filtra por tenant/space — visão global de Master Admin por design", async () => {
    // Política deliberada (Fase 7.6): tenantId/space não estão na lista de
    // filtros permitidos e não são usados como fronteira de acesso — Master
    // Admin é um nível acima de tenant, não um papel por tenant.
    findMany.mockResolvedValue([
      row({ id: "a", tenantId: "leadforge" }),
      row({ id: "b", tenantId: "outro-tenant" }),
      row({ id: "c", tenantId: null, space: null }),
    ]);
    const result = await listTechnicalLogs({});
    const call = findMany.mock.calls[0][0];
    expect(call.where.tenantId).toBeUndefined();
    expect(call.where.space).toBeUndefined();
    expect(result.logs.map((l) => l.id)).toEqual(["a", "b", "c"]);
  });
});

describe("listTechnicalLogs — contadores", () => {
  it("agrega CRITICAL/ERROR/WARN e soma em total", async () => {
    groupBy.mockResolvedValue([
      { level: "CRITICAL", _count: { _all: 2 } },
      { level: "ERROR", _count: { _all: 5 } },
      { level: "WARN", _count: { _all: 3 } },
    ]);
    const result = await listTechnicalLogs({});
    expect(result.counters).toEqual({
      critical: 2,
      error: 5,
      warn: 3,
      total: 10,
    });
  });

  it("contadores usam os filtros MENOS level (não variam por level selecionado)", async () => {
    await listTechnicalLogs({ level: "ERROR", scope: "api" });
    const countersCall = groupBy.mock.calls[0][0];
    expect(countersCall.where.level).toBeUndefined();
    expect(countersCall.where.scope).toBe("api");
  });
});

describe("getTechnicalLogDetail", () => {
  it("retorna null quando o id não existe", async () => {
    findUnique.mockResolvedValue(null);
    expect(await getTechnicalLogDetail("nao-existe")).toBeNull();
  });

  it("inclui sanitizedStack e metadata no detalhe (ausentes na listagem)", async () => {
    findUnique.mockResolvedValue(row());
    const detail = await getTechnicalLogDetail("log-1");
    expect(detail?.sanitizedStack).toContain("Error: falha");
    expect(detail?.metadata).toEqual({ note: "algo" });
  });

  it("nunca busca dado adicional de User/Client — só o que já foi persistido", async () => {
    findUnique.mockResolvedValue(row());
    await getTechnicalLogDetail("log-1");
    expect(findUnique).toHaveBeenCalledTimes(1);
    expect(findUnique).toHaveBeenCalledWith({ where: { id: "log-1" } });
  });
});

describe("requestId — mesma origem da listagem e do detalhe", () => {
  it("o requestId da linha da listagem é o mesmo do detalhe do mesmo registro", async () => {
    findMany.mockResolvedValue([row({ requestId: "req-xyz" })]);
    findUnique.mockResolvedValue(row({ requestId: "req-xyz" }));

    const list = await listTechnicalLogs({});
    const detail = await getTechnicalLogDetail("log-1");

    expect(list.logs[0].requestId).toBe("req-xyz");
    expect(detail?.requestId).toBe("req-xyz");
  });
});

describe("exportTechnicalLogsFromDb — visão persistida", () => {
  it("reaproveita os mesmos filtros da listagem", async () => {
    findMany.mockResolvedValue([row()]);
    await exportTechnicalLogsFromDb({ scope: "api", level: "ERROR" });
    const call = findMany.mock.calls[0][0];
    expect(call.where).toMatchObject({ scope: "api", level: "ERROR" });
  });

  it("produz NDJSON válido com o detalhe completo por linha", async () => {
    findMany.mockResolvedValue([row({ id: "a" }), row({ id: "b" })]);
    const result = await exportTechnicalLogsFromDb({});
    expect(result.contentType).toBe("application/x-ndjson");
    const lines = result.content
      .trim()
      .split("\n")
      .map((l) => JSON.parse(l));
    expect(lines.map((l) => l.id)).toEqual(["a", "b"]);
    expect(lines[0].sanitizedStack).toBeDefined();
  });

  it("rejeita quando excede o limite de linhas", async () => {
    const many = Array.from({ length: 5_001 }, (_, i) => row({ id: `r${i}` }));
    findMany.mockResolvedValue(many);
    await expect(exportTechnicalLogsFromDb({})).rejects.toBeInstanceOf(
      BadRequestError,
    );
  });
});
