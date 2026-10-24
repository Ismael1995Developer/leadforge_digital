/**
 * Leitura de `TechnicalLogEvent` (Fase 7.6) — listagem paginada, detalhe e
 * exportação pequena baseada na visão persistida (WARN/ERROR/CRITICAL). Só
 * leitura: quem grava é `logger.ts`.
 *
 * Acesso é de Administrador Master (`requireMasterAdmin()`, checado nas
 * rotas — este módulo não sabe nada de sessão). Deliberadamente SEM filtro
 * de tenant/space: `tenantId`/`space` em `TechnicalLogEvent` são opcionais
 * (um erro pode acontecer antes desse contexto existir — ver comentário no
 * schema) e não estão na lista de filtros permitidos desta fase. Master
 * Admin é um nível ACIMA de tenant (flag única em `User`, não por espaço),
 * então observabilidade é uma visão de operador da plataforma, global por
 * design — não uma tela de dado de negócio por tenant.
 *
 * `buildWhere` nunca repassa o objeto de filtros cru pro Prisma — monta o
 * `where` campo a campo, então nenhum operador Prisma arbitrário chega aqui
 * vindo da query string (a rota só extrai os campos nomeados, nunca faz
 * spread de `searchParams`).
 */

import { prisma } from "@backend/lib/prisma";
import type { Prisma, TechnicalLogEvent } from "@prisma/client";
import { BadRequestError } from "@backend/lib/api-errors";
import type {
  TechnicalLogListFilters,
  TechnicalLogListItem,
  TechnicalLogDetail,
  TechnicalLogCounters,
  TechnicalLogListResult,
} from "./types";
import { isValidDateStamp, isValidLogLevel } from "./validation";

const DEFAULT_PAGE_SIZE = 20;
const MAX_PAGE_SIZE = 100;
const MAX_DB_EXPORT_ROWS = 5_000;

function buildWhere(
  filters: TechnicalLogListFilters,
): Prisma.TechnicalLogEventWhereInput {
  const where: Prisma.TechnicalLogEventWhereInput = {};

  if (filters.level) {
    if (!isValidLogLevel(filters.level)) {
      throw new BadRequestError(
        `Level de filtro inválido: '${filters.level}'.`,
      );
    }
    where.level = filters.level;
  }
  if (filters.scope) where.scope = filters.scope;
  if (filters.action) where.action = filters.action;
  if (filters.requestId) where.requestId = filters.requestId;

  if (filters.from) {
    if (!isValidDateStamp(filters.from)) {
      throw new BadRequestError(
        "Parâmetro 'from' inválido — esperado YYYY-MM-DD.",
      );
    }
  }
  if (filters.to) {
    if (!isValidDateStamp(filters.to)) {
      throw new BadRequestError(
        "Parâmetro 'to' inválido — esperado YYYY-MM-DD.",
      );
    }
  }
  if (filters.from && filters.to && filters.from > filters.to) {
    throw new BadRequestError("'from' não pode ser depois de 'to'.");
  }
  if (filters.from || filters.to) {
    where.createdAt = {
      ...(filters.from
        ? { gte: new Date(`${filters.from}T00:00:00.000Z`) }
        : {}),
      ...(filters.to ? { lte: new Date(`${filters.to}T23:59:59.999Z`) } : {}),
    };
  }

  if (filters.message) {
    where.message = { contains: filters.message.trim(), mode: "insensitive" };
  }

  return where;
}

function toListItem(row: TechnicalLogEvent): TechnicalLogListItem {
  return {
    id: row.id,
    level: row.level,
    scope: row.scope,
    action: row.action,
    message: row.message,
    errorName: row.errorName,
    requestId: row.requestId,
    path: row.path,
    method: row.method,
    statusCode: row.statusCode,
    tenantId: row.tenantId,
    space: row.space,
    userId: row.userId,
    createdAt: row.createdAt.toISOString(),
  };
}

function toDetail(row: TechnicalLogEvent): TechnicalLogDetail {
  return {
    ...toListItem(row),
    sanitizedStack: row.sanitizedStack,
    metadata: row.metadata,
  };
}

/**
 * Lista `TechnicalLogEvent` paginado, mais novo primeiro. `pageSize` é
 * sempre limitado a `MAX_PAGE_SIZE` (nunca rejeita — clampa, mesmo padrão de
 * outras listagens paginadas do projeto). Contadores (`counters`) usam os
 * MESMOS filtros MENOS `level`, pra não variar conforme o level selecionado.
 */
export async function listTechnicalLogs(
  filters: TechnicalLogListFilters,
): Promise<TechnicalLogListResult> {
  const page = Math.max(1, Math.trunc(filters.page ?? 1) || 1);
  const pageSize = Math.min(
    MAX_PAGE_SIZE,
    Math.max(1, Math.trunc(filters.pageSize ?? DEFAULT_PAGE_SIZE) || 1),
  );

  const where = buildWhere(filters);
  const countersWhere = buildWhere({ ...filters, level: undefined });

  const [logs, total, grouped] = await Promise.all([
    prisma.technicalLogEvent.findMany({
      where,
      orderBy: { createdAt: "desc" },
      skip: (page - 1) * pageSize,
      take: pageSize,
    }),
    prisma.technicalLogEvent.count({ where }),
    prisma.technicalLogEvent.groupBy({
      by: ["level"],
      where: countersWhere,
      _count: { _all: true },
    }),
  ]);

  const counters: TechnicalLogCounters = {
    critical: 0,
    error: 0,
    warn: 0,
    total: 0,
  };
  for (const group of grouped) {
    const count = group._count._all;
    if (group.level === "CRITICAL") counters.critical = count;
    else if (group.level === "ERROR") counters.error = count;
    else if (group.level === "WARN") counters.warn = count;
    counters.total += count;
  }

  return {
    logs: logs.map(toListItem),
    total,
    page,
    pageSize,
    counters,
  };
}

/** Detalhe de um `TechnicalLogEvent` já sanitizado na gravação — nunca
 *  enriquece com dados de `User`/`Client` (só o que já está persistido). */
export async function getTechnicalLogDetail(
  id: string,
): Promise<TechnicalLogDetail | null> {
  const row = await prisma.technicalLogEvent.findUnique({ where: { id } });
  return row ? toDetail(row) : null;
}

export interface DbExportResult {
  content: string;
  filename: string;
  contentType: "application/x-ndjson";
  lineCount: number;
}

/**
 * Exportação PEQUENA baseada na visão persistida (WARN/ERROR/CRITICAL já no
 * banco) — reaproveita `buildWhere` da listagem, mesmos filtros. Útil quando
 * o intervalo cabe no banco sem precisar ler arquivo. Limite fixo de
 * `MAX_DB_EXPORT_ROWS`: acima disso, erro controlado (refine os filtros).
 */
export async function exportTechnicalLogsFromDb(
  filters: TechnicalLogListFilters,
): Promise<DbExportResult> {
  const where = buildWhere(filters);

  const rows = await prisma.technicalLogEvent.findMany({
    where,
    orderBy: { createdAt: "desc" },
    take: MAX_DB_EXPORT_ROWS + 1,
  });
  if (rows.length > MAX_DB_EXPORT_ROWS) {
    throw new BadRequestError(
      `Exportação do banco excede o limite de ${MAX_DB_EXPORT_ROWS} linhas — refine os filtros.`,
    );
  }

  const lines = rows.map((row) => JSON.stringify(toDetail(row)));
  const content = lines.length ? lines.join("\n") + "\n" : "";
  const from = filters.from ?? "inicio";
  const to = filters.to ?? "fim";

  return {
    content,
    filename: `leadforge-logs-db-${from}-${to}.jsonl`,
    contentType: "application/x-ndjson",
    lineCount: lines.length,
  };
}
