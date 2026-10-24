/**
 * Meta semanal de horas (Fase 9.2) — progresso realizado × configurado.
 * Sempre por `performedById + space`. Reaproveita as mesmas funções IANA de
 * `lib/usuarios/classify-hours.ts` (Fase 9.1) — nunca hora local do processo.
 *
 * Semana = segunda a domingo, no fuso da PRÓPRIA WorkSchedule da pessoa
 * (nunca o fuso do host nem um fuso fixo do sistema).
 */

import type { Prisma } from "@prisma/client";
import { prisma } from "@backend/lib/prisma";
import {
  zonedDate,
  zonedTimeToUtc,
} from "@backend/lib/usuarios/classify-hours";
import type { WorkScheduleDTO } from "@backend/lib/usuarios/types";

export const WEEKLY_TARGET_STATUSES = [
  "NO_TARGET",
  "BELOW",
  "ON_TRACK",
  "COMPLETED",
  "EXCEEDED",
] as const;
export type WeeklyTargetStatus = (typeof WEEKLY_TARGET_STATUSES)[number];

export interface WeeklyTargetProgress {
  weeklyTargetMinutes: number | null;
  workedWeekMinutes: number;
  remainingMinutes: number | null;
  completionPercent: number | null;
  overtimeAgainstWeeklyTargetMinutes: number | null;
  targetStatus: WeeklyTargetStatus;
}

/** Segunda(0) … domingo(6), na ordem do calendário — usado pra achar "quantos
 *  dias de trabalho já passaram" e "qual o último dia de trabalho da semana"
 *  a partir de `WorkSchedule.workDays` (0=domingo…6=sábado, convenção do
 *  próprio schema). */
const WEEK_ORDER = [1, 2, 3, 4, 5, 6, 0];

/** Abaixo de 80% do ritmo esperado até agora = "significativamente abaixo". */
const BELOW_PACE_THRESHOLD = 0.8;

/**
 * Início (segunda 00:00, fuso `timezone`) e fim exclusivo (segunda seguinte
 * 00:00) da semana que contém `now`, mais `daysSinceMonday` (0=segunda…
 * 6=domingo) pra saber quanto da semana já passou.
 */
export function computeWeekBoundsInZone(
  now: Date,
  timezone: string,
): { weekStart: Date; weekEndExclusive: Date; daysSinceMonday: number } {
  const { year, month, day, weekday } = zonedDate(now, timezone);
  const daysSinceMonday = (weekday + 6) % 7;

  const mondayUtcMidnight = new Date(
    Date.UTC(year, month - 1, day - daysSinceMonday),
  );
  const mY = mondayUtcMidnight.getUTCFullYear();
  const mM = mondayUtcMidnight.getUTCMonth() + 1;
  const mD = mondayUtcMidnight.getUTCDate();

  const nextMondayUtcMidnight = new Date(Date.UTC(mY, mM - 1, mD + 7));

  return {
    weekStart: zonedTimeToUtc(mY, mM, mD, 0, timezone),
    weekEndExclusive: zonedTimeToUtc(
      nextMondayUtcMidnight.getUTCFullYear(),
      nextMondayUtcMidnight.getUTCMonth() + 1,
      nextMondayUtcMidnight.getUTCDate(),
      0,
      timezone,
    ),
    daysSinceMonday,
  };
}

/** Dias de trabalho (de `workDays`) entre segunda e "hoje" (inclusive). */
function elapsedWorkDays(workDays: number[], daysSinceMonday: number): number {
  const upToToday = WEEK_ORDER.slice(0, daysSinceMonday + 1);
  return upToToday.filter((d) => workDays.includes(d)).length;
}

/** Último dia de trabalho da semana (0=domingo…6=sábado), ou null se
 *  `workDays` estiver vazio — usado pro lembrete de "fim da semana". */
export function lastWorkWeekday(workDays: number[]): number | null {
  for (let i = WEEK_ORDER.length - 1; i >= 0; i--) {
    if (workDays.includes(WEEK_ORDER[i])) return WEEK_ORDER[i];
  }
  return null;
}

/**
 * Classifica o progresso — função pura, sem I/O. `daysSinceMonday` já
 * resolvido no fuso da pessoa (ver `computeWeekBoundsInZone`).
 */
export function classifyWeeklyProgress(input: {
  weeklyTargetMinutes: number | null;
  workedWeekMinutes: number;
  workDays: number[];
  daysSinceMonday: number;
}): WeeklyTargetProgress {
  const { weeklyTargetMinutes, workedWeekMinutes, workDays, daysSinceMonday } =
    input;

  if (weeklyTargetMinutes == null) {
    return {
      weeklyTargetMinutes: null,
      workedWeekMinutes,
      remainingMinutes: null,
      completionPercent: null,
      overtimeAgainstWeeklyTargetMinutes: null,
      targetStatus: "NO_TARGET",
    };
  }

  const remainingMinutes = Math.max(0, weeklyTargetMinutes - workedWeekMinutes);
  const overtimeAgainstWeeklyTargetMinutes = Math.max(
    0,
    workedWeekMinutes - weeklyTargetMinutes,
  );
  const completionPercent =
    weeklyTargetMinutes > 0
      ? Math.round((workedWeekMinutes / weeklyTargetMinutes) * 100)
      : 0;

  let targetStatus: WeeklyTargetStatus;
  if (workedWeekMinutes > weeklyTargetMinutes) {
    targetStatus = "EXCEEDED";
  } else if (workedWeekMinutes === weeklyTargetMinutes) {
    targetStatus = "COMPLETED";
  } else {
    const elapsed = elapsedWorkDays(workDays, daysSinceMonday);
    const total = workDays.length;
    const expectedByNow =
      total > 0
        ? Math.round((weeklyTargetMinutes * elapsed) / total)
        : weeklyTargetMinutes;
    targetStatus =
      workedWeekMinutes < expectedByNow * BELOW_PACE_THRESHOLD
        ? "BELOW"
        : "ON_TRACK";
  }

  return {
    weeklyTargetMinutes,
    workedWeekMinutes,
    remainingMinutes,
    completionPercent,
    overtimeAgainstWeeklyTargetMinutes,
    targetStatus,
  };
}

/**
 * Orquestração: soma os segundos HUMAN da semana atual (por
 * `performedById + space`, sempre `executor: "HUMAN"`) e classifica.
 * `db` aceita `prisma` global ou um `Prisma.TransactionClient` (mesmo padrão
 * de `createNotification` — permite reaproveitar dentro de uma transação
 * quando necessário).
 */
export async function getWeeklyTargetProgress(
  db: typeof prisma | Prisma.TransactionClient,
  params: {
    tenantId: string;
    space: string;
    userId: string;
    schedule: WorkScheduleDTO;
    now?: Date;
  },
): Promise<WeeklyTargetProgress> {
  const now = params.now ?? new Date();
  const { weekStart, weekEndExclusive, daysSinceMonday } =
    computeWeekBoundsInZone(now, params.schedule.timezone);

  const agg = await db.taskTimeEntry.aggregate({
    where: {
      tenantId: params.tenantId,
      space: params.space,
      performedById: params.userId,
      executor: "HUMAN",
      startedAt: { gte: weekStart, lt: weekEndExclusive },
    },
    _sum: { seconds: true },
  });
  const workedWeekMinutes = Math.round((agg._sum.seconds ?? 0) / 60);

  return classifyWeeklyProgress({
    weeklyTargetMinutes: params.schedule.weeklyTargetMinutes,
    workedWeekMinutes,
    workDays: params.schedule.workDays,
    daysSinceMonday,
  });
}

/**
 * Mesmo cálculo de `getWeeklyTargetProgress`, para VÁRIAS pessoas de uma vez
 * — perf da Jornada de Trabalho: `getJornada` chamava esta função 1x por
 * colaborador distinto do período (N `aggregate` isolados). Aqui, as pessoas
 * são agrupadas pela janela de semana [weekStart, weekEndExclusive) que o
 * PRÓPRIO fuso de cada uma produz (`computeWeekBoundsInZone`) — quase sempre
 * todo mundo cai na MESMA janela (fuso operacional padrão), então isso vira
 * 1 `groupBy` só; times com fusos diferentes ainda ganham 1 query por janela
 * distinta, nunca 1 por pessoa. O resultado por pessoa é idêntico ao de
 * chamar `getWeeklyTargetProgress` isoladamente para cada uma.
 */
export async function getWeeklyTargetProgressBatch(
  db: typeof prisma | Prisma.TransactionClient,
  params: {
    tenantId: string;
    space: string;
    people: Array<{ userId: string; schedule: WorkScheduleDTO }>;
    now?: Date;
  },
): Promise<Map<string, WeeklyTargetProgress>> {
  const now = params.now ?? new Date();
  const result = new Map<string, WeeklyTargetProgress>();
  if (params.people.length === 0) return result;

  interface WeekBucket {
    weekStart: Date;
    weekEndExclusive: Date;
    userIds: string[];
  }
  const buckets = new Map<string, WeekBucket>();
  const boundsByUser = new Map<
    string,
    ReturnType<typeof computeWeekBoundsInZone>
  >();

  for (const { userId, schedule } of params.people) {
    const bounds = computeWeekBoundsInZone(now, schedule.timezone);
    boundsByUser.set(userId, bounds);
    const key = `${bounds.weekStart.toISOString()}|${bounds.weekEndExclusive.toISOString()}`;
    const bucket = buckets.get(key) ?? {
      weekStart: bounds.weekStart,
      weekEndExclusive: bounds.weekEndExclusive,
      userIds: [],
    };
    bucket.userIds.push(userId);
    buckets.set(key, bucket);
  }

  const workedSecondsByUser = new Map<string, number>();
  await Promise.all(
    Array.from(buckets.values()).map(async (bucket) => {
      const rows = await db.taskTimeEntry.groupBy({
        by: ["performedById"],
        where: {
          tenantId: params.tenantId,
          space: params.space,
          executor: "HUMAN",
          performedById: { in: bucket.userIds },
          startedAt: { gte: bucket.weekStart, lt: bucket.weekEndExclusive },
        },
        _sum: { seconds: true },
      });
      for (const row of rows) {
        if (row.performedById) {
          workedSecondsByUser.set(row.performedById, row._sum.seconds ?? 0);
        }
      }
    }),
  );

  for (const { userId, schedule } of params.people) {
    const bounds = boundsByUser.get(userId)!;
    const workedWeekMinutes = Math.round(
      (workedSecondsByUser.get(userId) ?? 0) / 60,
    );
    result.set(
      userId,
      classifyWeeklyProgress({
        weeklyTargetMinutes: schedule.weeklyTargetMinutes,
        workedWeekMinutes,
        workDays: schedule.workDays,
        daysSinceMonday: bounds.daysSinceMonday,
      }),
    );
  }

  return result;
}
