/**
 * Visão anual de uma meta (GOALS.7): 12 meses com meta original, necessário,
 * realizado (snapshot ou live) e acumulados para o gráfico.
 */

import {
  ConflictError,
  ForbiddenError,
  NotFoundError,
} from "@backend/lib/api-errors";
import { dayKeyInZone } from "@backend/lib/usuarios/classify-hours";
import { createGoalRun } from "./adapters";
import { monthDayFacts, yearPosition, type GoalCalendar } from "./calendar";
import { GOAL_METRIC_CATALOG } from "./catalog";
import {
  annualProgress,
  requiredMonthTarget,
  type AnnualProgress,
} from "./engine";
import { engineWeights } from "./plan";
import {
  realizedMonth,
  realizedPreviousMonths,
  type RealizedScope,
} from "./realized";
import { getGoalWithMonths } from "./repository";
import type { GoalScope } from "./types";

export interface GoalYearMonthDTO {
  month: number;
  originalTarget: number;
  requiredTarget: number;
  realized: number;
  source: "LIVE" | "SNAPSHOT" | "FUTURE" | "INACTIVE";
  closedAt: string | null;
  /** Só com snapshot: ao vivo agora (divergência). */
  liveRealized: number | null;
  cumulativeOriginal: number;
  cumulativeRealized: number;
}

export interface GoalYearViewDTO {
  goalId: string;
  year: number;
  metric: string;
  label: string;
  unit: string;
  annual: AnnualProgress & {
    /** Média necessária nos meses restantes (inclui o corrente se aberto). */
    requiredAverageRemaining: number | null;
  };
  months: GoalYearMonthDTO[];
  asOf: { todayKey: string; timeZone: string };
}

export async function getGoalYearView(
  scope: GoalScope,
  goalId: string,
  opts: {
    calendar: GoalCalendar;
    viewer: { canReadFinance: boolean };
    now?: Date;
  },
): Promise<GoalYearViewDTO> {
  const now = opts.now ?? new Date();
  const timeZone = opts.calendar.window.timezone;
  const goal = await getGoalWithMonths(scope, goalId, {
    timezone: timeZone,
    now,
  });
  if (!goal) throw new NotFoundError("Meta não encontrada.");
  if (goal.archivedAt) {
    throw new ConflictError("Meta arquivada não tem acompanhamento.");
  }
  const definition = GOAL_METRIC_CATALOG[goal.metric];
  if (definition.requiresFinancePermission && !opts.viewer.canReadFinance) {
    throw new ForbiddenError("Esta meta mostra valores do Financeiro.");
  }

  const position = yearPosition(now, goal.year, timeZone);
  const run = createGoalRun();
  const rs: RealizedScope = { ...scope, timeZone };
  const weights = engineWeights(goal.distribution, goal.months);

  const realizedByMonth: number[] = [];
  const months: GoalYearMonthDTO[] = [];
  let cumulativeOriginal = 0;
  let cumulativeRealized = 0;

  const lastMonth =
    position.state === "ENDED"
      ? 12
      : position.state === "NOT_STARTED"
        ? 0
        : (position.currentMonth as number);

  for (let month = 1; month <= 12; month++) {
    const state = goal.months[month - 1];
    const inactive = state.weightBps === 0;
    const snapshot =
      state.closedAt !== null && state.realizedAtClose !== null
        ? {
            realized: state.realizedAtClose,
            required: state.requiredTarget ?? state.target,
          }
        : null;

    let source: GoalYearMonthDTO["source"];
    let realized: number;
    let requiredTarget: number;
    let liveRealized: number | null = null;

    if (inactive) {
      // Fora do ano operacional: não gera déficit nem conta como falha.
      source = "INACTIVE";
      realized = 0;
      requiredTarget = 0;
    } else if (month > lastMonth) {
      source = "FUTURE";
      realized = 0;
      requiredTarget = state.target;
    } else if (snapshot) {
      source = "SNAPSHOT";
      realized = snapshot.realized;
      requiredTarget = snapshot.required;
      const facts = monthDayFacts({
        now,
        year: goal.year,
        month,
        calendar: opts.calendar,
        dayMode: definition.dayType,
      });
      liveRealized = await realizedMonth(goal.metric, rs, facts, run);
    } else {
      source = "LIVE";
      const facts = monthDayFacts({
        now,
        year: goal.year,
        month,
        calendar: opts.calendar,
        dayMode: definition.dayType,
      });
      const previous = await realizedPreviousMonths(
        goal.metric,
        rs,
        { year: goal.year, month, months: goal.months },
        run,
      );
      requiredTarget = requiredMonthTarget({
        annualTarget: goal.annualTarget,
        month,
        realizedPreviousMonths: previous.total,
        weights,
      });
      realized = await realizedMonth(goal.metric, rs, facts, run);
    }

    if (month <= lastMonth) realizedByMonth.push(inactive ? 0 : realized);

    cumulativeOriginal += state.target;
    cumulativeRealized += month <= lastMonth && !inactive ? realized : 0;

    months.push({
      month,
      originalTarget: state.target,
      requiredTarget,
      realized: month <= lastMonth && !inactive ? realized : 0,
      source,
      closedAt: state.closedAt,
      liveRealized,
      cumulativeOriginal,
      cumulativeRealized,
    });
  }

  const annual = annualProgress({
    annualTarget: goal.annualTarget,
    realizedByMonth,
    currentMonth:
      position.state === "ENDED"
        ? null
        : position.state === "NOT_STARTED"
          ? 1
          : position.currentMonth,
    weights,
  });

  const remainingMonths = annual.remainingMonths;
  const requiredAverageRemaining =
    remainingMonths > 0 ? Math.ceil(annual.remaining / remainingMonths) : null;

  return {
    goalId: goal.id,
    year: goal.year,
    metric: goal.metric,
    label: goal.label,
    unit: goal.unit,
    annual: { ...annual, requiredAverageRemaining },
    months,
    asOf: { todayKey: dayKeyInZone(now, timeZone), timeZone },
  };
}
