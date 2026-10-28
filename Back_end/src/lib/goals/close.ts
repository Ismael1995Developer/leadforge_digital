/**
 * Fechamento mensal das metas (GOALS.7).
 *
 * Congela `requiredTarget` + `realizedAtClose` + `closedAt` nos meses já
 * terminados no fuso da empresa e ainda abertos. Idempotente: só grava onde
 * `closedAt` é nulo; segunda execução no mesmo mês não altera o snapshot.
 * Ordem crescente por mês, para o realizado dos anteriores já usar snapshot.
 */

import type { GoalMetric } from "@prisma/client";
import { prisma } from "@backend/lib/prisma";
import { zonedDate } from "@backend/lib/usuarios/classify-hours";
import { createGoalRun } from "./adapters";
import { monthDayFacts, yearPosition, type GoalCalendar } from "./calendar";
import { GOAL_METRIC_CATALOG } from "./catalog";
import { requiredMonthTarget } from "./engine";
import { engineWeights, monthsPendingClose } from "./plan";
import {
  realizedMonth,
  realizedPreviousMonths,
  type RealizedScope,
} from "./realized";
import type { GoalScope } from "./types";

export interface ClosedGoalMonth {
  goalId: string;
  metric: GoalMetric;
  year: number;
  month: number;
  requiredTarget: number;
  realizedAtClose: number;
}

export interface ClosePendingResult {
  space: string;
  closed: ClosedGoalMonth[];
  skippedAlreadyClosed: number;
}

function yearsToScan(now: Date, timeZone: string): number[] {
  const today = zonedDate(now, timeZone);
  const years = new Set<number>([today.year]);
  // Em janeiro ainda pode faltar fechar dezembro do ano anterior.
  if (today.month === 1) years.add(today.year - 1);
  return [...years].sort();
}

/**
 * Fecha todos os meses pendentes das metas ATIVAS do espaço. Só leitura de
 * calendário + adaptadores oficiais; nada inventa realizado.
 */
export async function closePendingGoalMonths(
  scope: GoalScope,
  opts: { calendar: GoalCalendar; now?: Date },
): Promise<ClosePendingResult> {
  const now = opts.now ?? new Date();
  const timeZone = opts.calendar.window.timezone;
  const years = yearsToScan(now, timeZone);
  const run = createGoalRun();
  const rs: RealizedScope = { ...scope, timeZone };
  const closed: ClosedGoalMonth[] = [];
  let skippedAlreadyClosed = 0;

  const goals = await prisma.goal.findMany({
    where: {
      tenantId: scope.tenantId,
      space: scope.space,
      year: { in: years },
      archivedAt: null,
    },
    include: { months: { orderBy: { month: "asc" } } },
  });

  for (const goal of goals) {
    const pending = monthsPendingClose(
      goal.year,
      goal.months.map((m) => ({
        month: m.month,
        weightBps: m.weightBps,
        target: m.target,
        closedAt: m.closedAt,
      })),
      now,
      timeZone,
    );
    if (pending.length === 0) continue;

    const definition = GOAL_METRIC_CATALOG[goal.metric];
    const monthStates = goal.months.map((m) => ({
      month: m.month,
      weightBps: m.weightBps,
      target: m.target,
      closedAt: m.closedAt,
      realizedAtClose: m.realizedAtClose,
    }));

    for (const month of pending) {
      const monthRow = goal.months[month - 1];
      // Fora do ano operacional: fecha 0/0 sem apurar fonte (não é falha).
      if (monthRow && monthRow.weightBps === 0) {
        const updated = await prisma.goalMonth.updateMany({
          where: { goalId: goal.id, month, closedAt: null },
          data: {
            requiredTarget: 0,
            realizedAtClose: 0,
            closedAt: now,
          },
        });
        if (updated.count === 0) {
          skippedAlreadyClosed += 1;
          continue;
        }
        const state = monthStates[month - 1];
        if (state) {
          state.closedAt = now;
          state.realizedAtClose = 0;
        }
        closed.push({
          goalId: goal.id,
          metric: goal.metric,
          year: goal.year,
          month,
          requiredTarget: 0,
          realizedAtClose: 0,
        });
        continue;
      }

      const facts = monthDayFacts({
        now,
        year: goal.year,
        month,
        calendar: opts.calendar,
        dayMode: definition.dayType,
      });
      // Fechamento só de mês já terminado: o período precisa ter acabado.
      if (!facts.periodEnded) continue;

      const previous = await realizedPreviousMonths(
        goal.metric,
        rs,
        { year: goal.year, month, months: monthStates },
        run,
      );
      const requiredTarget = requiredMonthTarget({
        annualTarget: goal.annualTarget,
        month,
        realizedPreviousMonths: previous.total,
        weights: engineWeights(
          goal.distribution,
          goal.months.map((m) => ({ weightBps: m.weightBps })),
        ),
      });
      const realizedAtClose = await realizedMonth(goal.metric, rs, facts, run);

      const updated = await prisma.goalMonth.updateMany({
        where: {
          goalId: goal.id,
          month,
          closedAt: null,
        },
        data: {
          requiredTarget,
          realizedAtClose,
          closedAt: now,
        },
      });

      if (updated.count === 0) {
        skippedAlreadyClosed += 1;
        continue;
      }

      // Próximos meses deste goal usam o snapshot recém-gravado.
      const state = monthStates[month - 1];
      if (state) {
        state.closedAt = now;
        state.realizedAtClose = realizedAtClose;
      }

      closed.push({
        goalId: goal.id,
        metric: goal.metric,
        year: goal.year,
        month,
        requiredTarget,
        realizedAtClose,
      });
    }
  }

  return { space: scope.space, closed, skippedAlreadyClosed };
}

/**
 * Anos em que ainda há mês terminado sem snapshot — só para diagnóstico /
 * visão anual (não grava).
 */
export function hasOpenEndedMonths(input: {
  year: number;
  months: readonly {
    month: number;
    weightBps: number;
    target: number;
    closedAt: Date | null;
  }[];
  now: Date;
  timezone: string;
}): boolean {
  const position = yearPosition(input.now, input.year, input.timezone);
  if (position.state === "NOT_STARTED") return false;
  return (
    monthsPendingClose(input.year, input.months, input.now, input.timezone)
      .length > 0
  );
}
