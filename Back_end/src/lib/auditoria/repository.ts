/**
 * Trilha de auditoria — gravação e leitura.
 *
 * Gravação (`recordActivity`) é EFEITO COLATERAL: nunca derruba a ação que
 * está sendo auditada. Se o insert falhar, a falha vira log técnico e a
 * operação do usuário segue — mesmo princípio de `logCommercialEvent`.
 *
 * Leitura é sempre paginada e sempre presa a um `tenantId` que veio do guard,
 * nunca de query string. Não existe função aqui que leia sem tenant.
 */

import { Prisma } from "@prisma/client";
import { prisma } from "@backend/lib/prisma";
import { sqlAnd, sqlBucket, sqlTs } from "@backend/lib/relatorios/sql";
import { DEFAULT_TIMEZONE } from "@backend/lib/usuarios/schedule";
import { logWarn } from "@backend/lib/observability/logger";
import {
  diffFields,
  type AuditChange,
  type AuditModule,
  type AuditResult,
  type AuditType,
} from "./events";

export interface RecordActivityInput {
  tenantId: string;
  userId?: string | null;
  actorName?: string | null;
  space?: string | null;
  type: AuditType;
  module: AuditModule;
  entity?: string | null;
  entityId?: string | null;
  result?: AuditResult;
  /** Duração REAL medida pelo serviço. Nunca inferida entre dois eventos. */
  durationMs?: number | null;
  changes?: AuditChange[] | null;
}

/**
 * Registra um evento relevante. Engole o próprio erro de propósito: auditoria
 * que derruba a operação auditada é pior do que auditoria que falha.
 */
export async function recordActivity(
  input: RecordActivityInput,
): Promise<void> {
  try {
    await prisma.userActivityEvent.create({
      data: {
        tenantId: input.tenantId,
        userId: input.userId ?? null,
        actorName: input.actorName ?? null,
        space: input.space ?? null,
        type: input.type,
        module: input.module,
        entity: input.entity ?? null,
        entityId: input.entityId ?? null,
        result: input.result ?? "OK",
        durationMs: input.durationMs ?? null,
        changes:
          input.changes && input.changes.length
            ? (input.changes as unknown as Prisma.InputJsonValue)
            : undefined,
      },
    });
  } catch (error) {
    await logWarn({
      scope: "auditoria",
      action: "record-activity",
      message: "Falha ao gravar evento de auditoria — a operação seguiu.",
      tenantId: input.tenantId,
      space: input.space ?? undefined,
      metadata: { type: input.type, module: input.module },
      error,
    });
  }
}

/** Açúcar para o caso comum: alteração de entidade com diff de campos. */
export async function recordChange(
  input: Omit<RecordActivityInput, "changes"> & {
    before: Record<string, unknown> | null | undefined;
    after: Record<string, unknown> | null | undefined;
  },
): Promise<void> {
  const { before, after, ...rest } = input;
  await recordActivity({
    ...rest,
    changes: diffFields(rest.entity ?? "", before, after),
  });
}

export interface ActivityRowDTO {
  id: string;
  createdAt: string;
  userId: string | null;
  actorName: string | null;
  space: string | null;
  type: string;
  module: string;
  entity: string | null;
  entityId: string | null;
  result: string;
  durationMs: number | null;
  changes: AuditChange[] | null;
}

export interface ActivityFilters {
  tenantId: string;
  /** ISO da borda inicial (inclusiva). */
  from: Date;
  /** ISO da borda final (inclusiva). */
  to: Date;
  userId?: string;
  space?: string;
  module?: string;
  type?: string;
  result?: string;
  page?: number;
  pageSize?: number;
}

export interface Paged<T> {
  items: T[];
  page: number;
  pageSize: number;
  total: number;
}

const PAGE_SIZE_MAX = 100;

function activityWhere(f: ActivityFilters): Prisma.UserActivityEventWhereInput {
  return {
    tenantId: f.tenantId,
    createdAt: { gte: f.from, lte: f.to },
    ...(f.userId ? { userId: f.userId } : {}),
    ...(f.space ? { space: f.space } : {}),
    ...(f.module ? { module: f.module } : {}),
    ...(f.type ? { type: f.type } : {}),
    ...(f.result ? { result: f.result } : {}),
  };
}

/** Lista paginada no SERVIDOR — o navegador nunca recebe a trilha inteira. */
export async function listActivities(
  f: ActivityFilters,
): Promise<Paged<ActivityRowDTO>> {
  const page = Math.max(1, f.page ?? 1);
  const pageSize = Math.min(PAGE_SIZE_MAX, Math.max(1, f.pageSize ?? 25));
  const where = activityWhere(f);
  const [rows, total] = await Promise.all([
    prisma.userActivityEvent.findMany({
      where,
      orderBy: { createdAt: "desc" },
      skip: (page - 1) * pageSize,
      take: pageSize,
    }),
    prisma.userActivityEvent.count({ where }),
  ]);
  return {
    items: rows.map((r) => ({
      id: r.id,
      createdAt: r.createdAt.toISOString(),
      userId: r.userId,
      actorName: r.actorName,
      space: r.space,
      type: r.type,
      module: r.module,
      entity: r.entity,
      entityId: r.entityId,
      result: r.result,
      durationMs: r.durationMs,
      changes: (r.changes as AuditChange[] | null) ?? null,
    })),
    page,
    pageSize,
    total,
  };
}

export interface CountBucket {
  key: string;
  count: number;
}

/** Atividades por módulo — uma query agregada, nada de contar no navegador. */
export async function activitiesByModule(
  f: ActivityFilters,
): Promise<CountBucket[]> {
  const rows = await prisma.userActivityEvent.groupBy({
    by: ["module"],
    where: activityWhere(f),
    _count: { _all: true },
  });
  return rows
    .map((r) => ({ key: r.module, count: r._count._all }))
    .sort((a, b) => b.count - a.count);
}

/** Atividades por usuário, no mesmo recorte de filtros da lista. */
export async function activitiesByUser(
  f: ActivityFilters,
): Promise<CountBucket[]> {
  const rows = await prisma.userActivityEvent.groupBy({
    by: ["userId"],
    where: activityWhere(f),
    _count: { _all: true },
  });
  return rows
    .map((r) => ({ key: r.userId ?? "—", count: r._count._all }))
    .sort((a, b) => b.count - a.count);
}

/**
 * Atividades por dia — agrupamento NO BANCO, no fuso da operação.
 *
 * Reaproveita `sqlBucket`/`sqlAnd` dos relatórios (Fase C3): a coluna de
 * balde vem de allowlist lá dentro, então nenhum identificador desta função
 * chega cru ao SQL.
 */
export async function activitiesByDay(
  f: ActivityFilters,
  timeZone: string = DEFAULT_TIMEZONE,
): Promise<CountBucket[]> {
  const filtros: Prisma.Sql[] = [
    Prisma.sql`"tenantId" = ${f.tenantId}`,
    Prisma.sql`"createdAt" >= ${sqlTs(f.from)}`,
    Prisma.sql`"createdAt" <= ${sqlTs(f.to)}`,
  ];
  if (f.userId) filtros.push(Prisma.sql`"userId" = ${f.userId}`);
  if (f.space) filtros.push(Prisma.sql`"space" = ${f.space}`);
  if (f.module) filtros.push(Prisma.sql`"module" = ${f.module}`);
  if (f.type) filtros.push(Prisma.sql`"type" = ${f.type}`);
  if (f.result) filtros.push(Prisma.sql`"result" = ${f.result}`);

  const balde = sqlBucket('"createdAt"', "day", timeZone);
  const rows = await prisma.$queryRaw<{ dia: string; total: bigint }[]>`
    SELECT ${balde} AS dia, count(*) AS total
      FROM "UserActivityEvent"
     WHERE ${sqlAnd(filtros)}
     GROUP BY 1
     ORDER BY 1
  `;
  return rows.map((r) => ({ key: r.dia, count: Number(r.total) }));
}
