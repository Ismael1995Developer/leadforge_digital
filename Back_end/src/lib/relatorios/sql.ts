/**
 * Fragmentos SQL dos relatórios (Fase C3) — agrupamento por data NO BANCO.
 *
 * As colunas `DateTime` do Prisma são `timestamp` sem fuso guardando UTC.
 * Por isso:
 * - limites entram como texto ISO com `::timestamp` (o Postgres ignora o
 *   "Z" num literal sem fuso) — nunca dependem do fuso da sessão;
 * - o balde converte UTC → fuso da operação antes do `date_trunc`, e a
 *   semana começa na segunda (mesma régua de `period.ts`).
 */

import { Prisma } from "@prisma/client";
import { DEFAULT_TIMEZONE } from "@backend/lib/usuarios/schedule";
import type { ReportGranularity } from "./period";

const GRANULARITIES: ReadonlySet<string> = new Set(["day", "week", "month"]);

/** Colunas que podem virar balde — identificador nunca vem da requisição. */
const BUCKET_COLUMNS: ReadonlySet<string> = new Set([
  '"createdAt"',
  '"completedAt"',
  '"startedAt"',
  't."createdAt"',
  't."completedAt"',
  'm."startedAt"',
]);

export function sqlTs(d: Date): Prisma.Sql {
  return Prisma.sql`${d.toISOString()}::timestamp`;
}

export function sqlBucket(
  column: string,
  granularity: ReportGranularity,
  timeZone: string = DEFAULT_TIMEZONE,
): Prisma.Sql {
  if (!GRANULARITIES.has(granularity) || !BUCKET_COLUMNS.has(column)) {
    throw new Error("Agrupamento de relatório inválido.");
  }
  return Prisma.sql`to_char(date_trunc(${granularity}, (${Prisma.raw(
    column,
  )} AT TIME ZONE 'UTC') AT TIME ZONE ${timeZone}), 'YYYY-MM-DD')`;
}

export function sqlAnd(parts: readonly Prisma.Sql[]): Prisma.Sql {
  return Prisma.join(parts, " AND ");
}
