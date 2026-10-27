/**
 * Progresso em LOTE das metas do espaço (GOALS.6) — o que o Dashboard e o
 * Meu Dia leem numa requisição só, em vez de uma por meta.
 *
 * - Escopo (tenant + espaço) e ano vêm do servidor; a métrica, da meta
 *   gravada. Arquivada e outro ano nunca entram.
 * - Métrica que quem consulta não pode ver (`./visibility.ts`) sai da LISTA —
 *   não vira 403 para o lote todo, e nenhum valor dela é apurado.
 * - Uma única `GoalRun` para todas: a coleta de horas serve HOURS_BILLABLE e
 *   BILLABLE_VALUE, e janelas iguais são lidas uma vez. Memória só desta
 *   requisição; nada persiste.
 * - Metas em série, não em paralelo: a leitura compartilhada já corta o custo
 *   e o pool de conexões (3 no CI) não é disputado por dezenas de consultas.
 * - Saída só agregada: nenhum cliente, fatura, proposta ou autor.
 */

import { dayKeyInZone, zonedDate } from "@backend/lib/usuarios/classify-hours";
import type { GoalMetric } from "@prisma/client";
import { getSpace } from "@backend/lib/spaces/config";
import { createGoalRun } from "./adapters";
import type { GoalCalendar } from "./calendar";
import { isGoalMetricAvailableIn, isGoalsAvailableIn } from "./catalog";
import type { Forecast, GoalStatus, RequiredPace, TodayGoal } from "./engine";
import type { WeeklyGoalProgress } from "./engine";
import {
  loadDealFunnelSamples,
  recommendFromSalesRemaining,
  type FunnelRecommendation,
} from "./funnel";
import { buildGoalProgress } from "./progress";
import { listActiveGoalsWithMonths } from "./repository";
import type { GoalUnit } from "./metrics-meta";
import type { GoalScope } from "./types";
import { canViewGoalMetric } from "./visibility";

export interface GoalOverviewItem {
  goalId: string;
  metric: GoalMetric;
  label: string;
  unit: GoalUnit;
  year: number;
  month: number;
  originalTarget: number;
  requiredTarget: number;
  realized: number;
  remaining: number;
  percentBps: number | null;
  forecast: Forecast;
  gap: number | null;
  status: GoalStatus;
  requiredPerDay: RequiredPace;
  today: TodayGoal;
  week: WeeklyGoalProgress | null;
  /** Onde o ritmo linear deveria estar hoje (dias decorridos ÷ dias do mês). */
  expectedBps: number | null;
  /** Dia contável: úteis ou corridos — o texto "por dia útil" depende disto. */
  dayType: "BUSINESS" | "CALENDAR";
}

export interface GoalsOverview {
  asOf: { todayKey: string; timeZone: string; year: number; month: number };
  goals: GoalOverviewItem[];
  /**
   * Funil reverso (GOALS.8) para a maior falta em VENDAS do lote. `null` se
   * não há meta de vendas com falta, ou se a amostra histórica não basta.
   * Ticket em R$ continua sem fonte — só contagem.
   */
  funnel: FunnelRecommendation | null;
}

export interface GoalsOverviewOptions {
  calendar: GoalCalendar;
  viewer: { canReadFinance: boolean };
  now?: Date;
}

export async function getGoalsOverview(
  scope: GoalScope,
  opts: GoalsOverviewOptions,
): Promise<GoalsOverview> {
  const now = opts.now ?? new Date();
  const timeZone = opts.calendar.window.timezone;
  const today = zonedDate(now, timeZone);
  const space = getSpace(scope.space);
  const asOf = {
    todayKey: dayKeyInZone(now, timeZone),
    timeZone,
    year: today.year,
    month: today.month,
  };
  // Espaço sem metas (Particular): lista vazia, não erro.
  if (!isGoalsAvailableIn(space)) return { asOf, goals: [], funnel: null };
  const all = await listActiveGoalsWithMonths(scope, today.year, {
    timezone: timeZone,
    now,
  });
  const visible = all.filter(
    (goal) =>
      isGoalMetricAvailableIn(goal.metric, space) &&
      canViewGoalMetric(goal.metric, opts.viewer),
  );

  const run = createGoalRun();
  const goals: GoalOverviewItem[] = [];
  for (const goal of visible) {
    const progress = await buildGoalProgress(scope, goal, {
      calendar: opts.calendar,
      viewer: opts.viewer,
      now,
      month: today.month,
      run,
    });
    const { month, goal: g } = progress;
    goals.push({
      goalId: g.id,
      metric: g.metric,
      label: g.label,
      unit: g.unit,
      year: g.year,
      month: month.month,
      originalTarget: month.originalTarget,
      requiredTarget: month.requiredTarget,
      realized: month.realized,
      remaining: month.remaining,
      percentBps: month.percentBps,
      forecast: month.forecast,
      gap: month.gap,
      status: month.status,
      requiredPerDay: month.requiredPerDay,
      today: month.today,
      week: month.week,
      expectedBps:
        month.days.totalDays > 0
          ? Math.floor((month.days.elapsedDays * 10_000) / month.days.totalDays)
          : null,
      dayType: month.days.dayType,
    });
  }

  let funnel: FunnelRecommendation | null = null;
  const salesNeed = goals
    .filter((g) => g.metric === "SALES_COUNT" && g.remaining > 0)
    .sort((a, b) => b.remaining - a.remaining)[0];
  if (salesNeed) {
    const samples = await loadDealFunnelSamples(scope, {
      now,
      timeZone,
    });
    funnel = recommendFromSalesRemaining(salesNeed.remaining, samples);
  }

  return {
    asOf,
    goals,
    funnel,
  };
}
