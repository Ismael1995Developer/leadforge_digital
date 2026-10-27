/**
 * Realizado oficial de uma métrica por período (GOALS.3).
 *
 * Cada helper monta a janela por `./periods.ts` (fuso da empresa) e lê pelo
 * adaptador do CATÁLOGO — nunca por um caminho próprio. Dentro de uma
 * execução (`GoalRun`) a mesma janela da mesma métrica é lida uma vez só.
 * "Hoje" e "semana" são diferenças (mês − antes de hoje, mês − antes da
 * semana): a mesma conta que o motor faz, e nunca negativas.
 *
 * Mês FECHADO (`closedAt` com `realizedAtClose`) vale pelo snapshot: não é
 * reapurado. Os abertos são apurados ao vivo, em faixas contíguas.
 */

import type { GoalMetric } from "@prisma/client";
import { memo, type GoalRun } from "./adapters";
import type { MonthDayFacts } from "./calendar";
import { GOAL_METRIC_CATALOG } from "./catalog";
import {
  goalPeriodWindows,
  isEmptyWindow,
  monthsWindow,
  openPreviousMonthRanges,
  type GoalWindow,
} from "./periods";

export interface RealizedScope {
  tenantId: string;
  space: string;
  /** Fuso da empresa (`CompanyInfo.timezone`). */
  timeZone: string;
}

/** Estado mínimo do mês para decidir snapshot × ao vivo. */
export interface MonthSnapshotState {
  month: number;
  closedAt: Date | string | null;
  realizedAtClose: number | null;
}

/** Realizado de `metric` em `[from, to)`. Janela vazia = 0, sem consulta. */
export function realizedInWindow(
  metric: GoalMetric,
  scope: RealizedScope,
  window: GoalWindow,
  run?: GoalRun,
): Promise<number> {
  if (isEmptyWindow(window)) return Promise.resolve(0);
  const key = `realized|${metric}|${scope.tenantId}|${scope.space}|${window.from.toISOString()}|${window.to.toISOString()}`;
  return memo(run, key, () =>
    GOAL_METRIC_CATALOG[metric].adapter.getRealized(
      { ...scope, from: window.from, to: window.to },
      run,
    ),
  );
}

export function realizedMonth(
  metric: GoalMetric,
  scope: RealizedScope,
  facts: MonthDayFacts,
  run?: GoalRun,
): Promise<number> {
  return realizedInWindow(
    metric,
    scope,
    goalPeriodWindows(facts, scope.timeZone).month,
    run,
  );
}

export function realizedBeforeToday(
  metric: GoalMetric,
  scope: RealizedScope,
  facts: MonthDayFacts,
  run?: GoalRun,
): Promise<number> {
  return realizedInWindow(
    metric,
    scope,
    goalPeriodWindows(facts, scope.timeZone).beforeToday,
    run,
  );
}

export async function realizedToday(
  metric: GoalMetric,
  scope: RealizedScope,
  facts: MonthDayFacts,
  run?: GoalRun,
): Promise<number> {
  const [month, before] = await Promise.all([
    realizedMonth(metric, scope, facts, run),
    realizedBeforeToday(metric, scope, facts, run),
  ]);
  return Math.max(0, month - before);
}

export function realizedBeforeWeek(
  metric: GoalMetric,
  scope: RealizedScope,
  facts: MonthDayFacts,
  run?: GoalRun,
): Promise<number> {
  return realizedInWindow(
    metric,
    scope,
    goalPeriodWindows(facts, scope.timeZone).beforeWeek,
    run,
  );
}

export async function realizedWeek(
  metric: GoalMetric,
  scope: RealizedScope,
  facts: MonthDayFacts,
  run?: GoalRun,
): Promise<number> {
  const [month, before] = await Promise.all([
    realizedMonth(metric, scope, facts, run),
    realizedBeforeWeek(metric, scope, facts, run),
  ]);
  return Math.max(0, month - before);
}

function snapshotOf(state: MonthSnapshotState | undefined): number | null {
  if (!state || state.closedAt === null) return null;
  return state.realizedAtClose;
}

/**
 * Realizado dos meses ANTERIORES a `month` no ano: snapshot dos fechados +
 * apuração ao vivo dos abertos (uma consulta por faixa contígua). É o
 * "realizado dos meses anteriores" da meta necessária.
 */
export async function realizedPreviousMonths(
  metric: GoalMetric,
  scope: RealizedScope,
  input: {
    year: number;
    month: number;
    months: readonly MonthSnapshotState[];
  },
  run?: GoalRun,
): Promise<{ total: number; snapshotMonths: number[] }> {
  const byMonth = new Map(input.months.map((m) => [m.month, m]));
  const snapshotMonths: number[] = [];
  let snapshotTotal = 0;
  for (let m = 1; m < input.month; m++) {
    const snapshot = snapshotOf(byMonth.get(m));
    if (snapshot === null) continue;
    snapshotMonths.push(m);
    snapshotTotal += snapshot;
  }
  const live = await Promise.all(
    openPreviousMonthRanges(input.month, new Set(snapshotMonths)).map((range) =>
      realizedInWindow(
        metric,
        scope,
        monthsWindow(
          input.year,
          range.fromMonth,
          range.toMonth,
          scope.timeZone,
        ),
        run,
      ),
    ),
  );
  return {
    total: snapshotTotal + live.reduce((acc, value) => acc + value, 0),
    snapshotMonths,
  };
}

/** Acumulado do ano até o fim do mês dos `facts` (snapshot onde houver). */
export async function realizedYearToDate(
  metric: GoalMetric,
  scope: RealizedScope,
  facts: MonthDayFacts,
  months: readonly MonthSnapshotState[],
  run?: GoalRun,
): Promise<number> {
  const current = byMonthSnapshot(months, facts.month);
  const [previous, month] = await Promise.all([
    realizedPreviousMonths(
      metric,
      scope,
      { year: facts.year, month: facts.month, months },
      run,
    ),
    current !== null
      ? Promise.resolve(current)
      : realizedMonth(metric, scope, facts, run),
  ]);
  return previous.total + month;
}

function byMonthSnapshot(
  months: readonly MonthSnapshotState[],
  month: number,
): number | null {
  return snapshotOf(months.find((m) => m.month === month));
}
