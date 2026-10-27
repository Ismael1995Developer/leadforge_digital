/**
 * Progresso de uma meta (GOALS.3): Goal + GoalMonth + adaptador + motor.
 *
 * Só leitura. A métrica vem da meta gravada — nunca da requisição — e o
 * adaptador, do catálogo. Mês FECHADO vale pelo snapshot (`realizedAtClose`,
 * `requiredTarget`); o ao vivo aparece ao lado só para mostrar divergência,
 * nunca no lugar dele. Métrica em R$ (D8) exige quem leia o Financeiro.
 * A saída é só agregada: nenhum cliente, fatura, proposta ou id além do da
 * própria meta.
 */

import {
  ConflictError,
  ForbiddenError,
  NotFoundError,
} from "@backend/lib/api-errors";
import { createGoalRun, type GoalRun } from "./adapters";
import {
  monthDayFacts,
  yearPosition,
  type GoalCalendar,
  type YearState,
} from "./calendar";
import { GOAL_METRIC_CATALOG } from "./catalog";
import {
  classifyGoalStatus,
  monthlyGoalProgress,
  percentBps,
  requiredMonthTarget,
  weeklyGoalProgress,
  type Forecast,
  type GoalStatus,
  type RequiredPace,
  type TodayGoal,
  type WeeklyGoalProgress,
} from "./engine";
import { engineWeights } from "./plan";
import {
  realizedBeforeToday,
  realizedBeforeWeek,
  realizedMonth,
  realizedPreviousMonths,
  type RealizedScope,
} from "./realized";
import { getGoalWithMonths } from "./repository";
import type { GoalDTO, GoalScope, GoalWithMonthsDTO } from "./types";

export interface GoalProgressViewer {
  /** `canReadFinance` de quem consulta (D8). */
  canReadFinance: boolean;
}

export interface GoalProgressOptions {
  /** Calendário da empresa (`getTicketCalendar()`): fuso, dias, exceções. */
  calendar: GoalCalendar;
  viewer: GoalProgressViewer;
  now?: Date;
  /** Mês a ver (1–12). Padrão: o corrente; ano futuro = 1; encerrado = 12. */
  month?: number;
  /** Execução compartilhada entre metas da mesma requisição. */
  run?: GoalRun;
}

export interface GoalMonthProgressDTO {
  month: number;
  /** META ORIGINAL do mês (GoalMonth.target). */
  originalTarget: number;
  /** META NECESSÁRIA para a anual — a operativa. */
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
  days: {
    dayType: "BUSINESS" | "CALENDAR";
    totalDays: number;
    elapsedDays: number;
    remainingDaysIncludingToday: number;
  };
  /** SNAPSHOT = mês fechado (não reapurado); LIVE = apurado agora. */
  source: "LIVE" | "SNAPSHOT";
  /** Só com snapshot: o ao vivo de agora, para mostrar divergência. */
  liveRealized: number | null;
}

export interface GoalProgressDTO {
  goal: Pick<
    GoalDTO,
    | "id"
    | "year"
    | "metric"
    | "label"
    | "unit"
    | "annualTarget"
    | "distribution"
    | "version"
  >;
  asOf: { todayKey: string; timeZone: string; yearState: YearState };
  month: GoalMonthProgressDTO;
  year: {
    annualTarget: number;
    /** Realizado dos meses anteriores ao mês visto. */
    realizedPreviousMonths: number;
    /** Até o fim do mês visto. */
    realizedThroughMonth: number;
    remaining: number;
    percentBps: number | null;
    /** Meses que restam a partir do visto (ele incluso). */
    remainingMonths: number;
    /** Meses anteriores que valeram pelo snapshot. */
    snapshotMonths: number[];
    /**
     * Status do ANO, só com o ano encerrado e dezembro visto (atingida,
     * superada ou não atingida); `null` enquanto o ano corre.
     */
    status: GoalStatus | null;
  };
}

function defaultMonth(state: YearState, currentMonth: number | null): number {
  if (state === "IN_PROGRESS") return currentMonth as number;
  return state === "NOT_STARTED" ? 1 : 12;
}

export async function getGoalProgress(
  scope: GoalScope,
  goalId: string,
  opts: GoalProgressOptions,
): Promise<GoalProgressDTO> {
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
  if (
    GOAL_METRIC_CATALOG[goal.metric].requiresFinancePermission &&
    !opts.viewer.canReadFinance
  ) {
    throw new ForbiddenError("Esta meta mostra valores do Financeiro.");
  }
  return buildGoalProgress(scope, goal, opts);
}

/**
 * Progresso de uma meta JÁ carregada no escopo e já liberada para quem
 * consulta. Compartilhado com o lote do Dashboard (`./overview.ts`), que lê
 * as metas de uma vez só e passa a mesma `GoalRun` a todas.
 */
export async function buildGoalProgress(
  scope: GoalScope,
  goal: GoalWithMonthsDTO,
  opts: GoalProgressOptions,
): Promise<GoalProgressDTO> {
  const now = opts.now ?? new Date();
  const timeZone = opts.calendar.window.timezone;
  const definition = GOAL_METRIC_CATALOG[goal.metric];
  const position = yearPosition(now, goal.year, timeZone);
  const month =
    opts.month ?? defaultMonth(position.state, position.currentMonth);
  const facts = monthDayFacts({
    now,
    year: goal.year,
    month,
    calendar: opts.calendar,
    dayMode: definition.dayType,
  });
  const run = opts.run ?? createGoalRun();
  const rs: RealizedScope = { ...scope, timeZone };
  const state = goal.months[month - 1];
  const snapshot =
    state.closedAt !== null && state.realizedAtClose !== null
      ? { realized: state.realizedAtClose, required: state.requiredTarget }
      : null;

  const [previous, live, liveBeforeToday, liveBeforeWeek] = await Promise.all([
    realizedPreviousMonths(
      goal.metric,
      rs,
      { year: goal.year, month, months: goal.months },
      run,
    ),
    realizedMonth(goal.metric, rs, facts, run),
    snapshot ? null : realizedBeforeToday(goal.metric, rs, facts, run),
    snapshot ? null : realizedBeforeWeek(goal.metric, rs, facts, run),
  ]);

  const realized = snapshot ? snapshot.realized : live;
  const requiredTarget =
    snapshot?.required ??
    requiredMonthTarget({
      annualTarget: goal.annualTarget,
      month,
      realizedPreviousMonths: previous.total,
      weights: engineWeights(goal.distribution, goal.months),
    });

  const portfolio =
    definition.projectionType === "PORTFOLIO" && !snapshot && !facts.periodEnded
      ? {
          received: realized,
          ...(await definition.portfolio.getPortfolio({
            tenantId: scope.tenantId,
            space: scope.space,
            now,
            periodStartKey: facts.monthStartKey,
            periodEndKey: facts.monthEndKey,
            timeZone,
          })),
        }
      : undefined;

  const progress = monthlyGoalProgress({
    targetOriginal: state.target,
    targetRequired: requiredTarget,
    realized,
    realizedBeforeToday: liveBeforeToday ?? realized,
    days: facts,
    portfolio,
  });
  const week =
    facts.week && liveBeforeWeek !== null
      ? weeklyGoalProgress({
          targetRequired: requiredTarget,
          realizedBeforeWeek: liveBeforeWeek,
          realized,
          week: facts.week,
        })
      : null;

  const realizedThroughMonth = previous.total + realized;
  return {
    goal: {
      id: goal.id,
      year: goal.year,
      metric: goal.metric,
      label: goal.label,
      unit: goal.unit,
      annualTarget: goal.annualTarget,
      distribution: goal.distribution,
      version: goal.version,
    },
    asOf: { todayKey: facts.todayKey, timeZone, yearState: position.state },
    month: {
      month,
      originalTarget: state.target,
      requiredTarget,
      realized,
      remaining: progress.remaining,
      percentBps: progress.percentBps,
      forecast: progress.forecast,
      gap: progress.gap,
      status: progress.status,
      requiredPerDay: progress.requiredPerDay,
      today: progress.today,
      week,
      days: {
        dayType: definition.dayType,
        totalDays: facts.totalDays,
        elapsedDays: facts.elapsedDays,
        remainingDaysIncludingToday: facts.remainingDaysIncludingToday,
      },
      source: snapshot ? "SNAPSHOT" : "LIVE",
      liveRealized: snapshot ? live : null,
    },
    year: {
      annualTarget: goal.annualTarget,
      realizedPreviousMonths: previous.total,
      realizedThroughMonth,
      remaining: Math.max(0, goal.annualTarget - realizedThroughMonth),
      percentBps: percentBps(realizedThroughMonth, goal.annualTarget),
      remainingMonths: 12 - month + 1,
      snapshotMonths: previous.snapshotMonths,
      status:
        position.state === "ENDED" && month === 12
          ? classifyGoalStatus({
              target: goal.annualTarget,
              realized: realizedThroughMonth,
              // Ano encerrado: o status sai do realizado, nunca de projeção.
              forecast: {
                kind: "LINEAR",
                available: false,
                reason: "NO_DAYS",
                minElapsedDays: 0,
              },
              periodEnded: true,
            })
          : null,
    },
  };
}
