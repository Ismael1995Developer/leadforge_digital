/**
 * Catálogo das métricas de meta — a allowlist e o adaptador oficial de cada
 * uma (GOALS.2 + GOALS.3, `docs/metas.md`). Só no servidor.
 *
 * Os metadados (rótulo, unidade, projeção, dias, permissão D8, módulos) vêm
 * de `./metrics-meta.ts`, que a tela também lê; aqui se junta a eles QUAL
 * adaptador lê o realizado. O `Record` sobre o enum do Prisma obriga a cobrir
 * toda métrica do banco, e o tipo obriga cada uma a ter adaptador (e a de
 * carteira, também o de carteira): métrica sem fonte não compila. A métrica
 * de uma meta vem sempre do banco, nunca da requisição.
 */

import type { GoalMetric } from "@prisma/client";
import {
  billableValueAdapter,
  hoursBillableAdapter,
  newLeadsAdapter,
  proposalsSentAdapter,
  revenueReceivedAdapter,
  salesCountAdapter,
  type MetricAdapter,
  type PortfolioAdapter,
} from "./adapters";
import { GOAL_METRIC_META, type GoalMetricMeta } from "./metrics-meta";

export {
  formatGoalValue,
  isGoalMetricAvailableIn,
  isGoalsAvailableIn,
  type GoalModule,
  type GoalUnit,
} from "./metrics-meta";

type GoalMetricBase = Omit<GoalMetricMeta, "projectionType"> & {
  adapter: MetricAdapter;
};

export type GoalMetricDefinition = GoalMetricBase &
  (
    | { projectionType: "LINEAR" }
    | { projectionType: "PORTFOLIO"; portfolio: PortfolioAdapter }
  );

export const GOAL_METRIC_CATALOG: Record<GoalMetric, GoalMetricDefinition> = {
  REVENUE_RECEIVED: {
    ...GOAL_METRIC_META.REVENUE_RECEIVED,
    adapter: revenueReceivedAdapter,
    portfolio: revenueReceivedAdapter,
  },
  SALES_COUNT: { ...GOAL_METRIC_META.SALES_COUNT, adapter: salesCountAdapter },
  NEW_LEADS: { ...GOAL_METRIC_META.NEW_LEADS, adapter: newLeadsAdapter },
  PROPOSALS_SENT: {
    ...GOAL_METRIC_META.PROPOSALS_SENT,
    adapter: proposalsSentAdapter,
  },
  HOURS_BILLABLE: {
    ...GOAL_METRIC_META.HOURS_BILLABLE,
    adapter: hoursBillableAdapter,
  },
  BILLABLE_VALUE: {
    ...GOAL_METRIC_META.BILLABLE_VALUE,
    adapter: billableValueAdapter,
  },
};

export const GOAL_METRICS = Object.keys(GOAL_METRIC_CATALOG) as GoalMetric[];
