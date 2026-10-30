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
import { CONSOLIDATED_SPACE_IDS } from "@backend/lib/spaces/config";
import {
  GOAL_METRIC_META,
  isCompanyGoalSpace,
  type GoalMetricMeta,
} from "./metrics-meta";

export {
  formatGoalValue,
  isGoalMetricAvailableIn,
  isGoalMetricAvailableInScope,
  isGoalsAvailableIn,
  isGoalsAvailableInScope,
  type GoalModule,
  type GoalUnit,
} from "./metrics-meta";

/**
 * Meta da empresa (Feature-005): realizado e carteira são a SOMA dos espaços
 * consolidados, cada um lido pelo MESMO adaptador da meta do espaço — então
 * a meta da empresa e a soma das metas de espaço nunca divergem na fonte.
 * Fora do escopo da empresa, o adaptador original, sem mudança.
 */
function companyAware(
  adapter: MetricAdapter & PortfolioAdapter,
): MetricAdapter & PortfolioAdapter {
  return {
    async getRealized(input, run) {
      if (!isCompanyGoalSpace(input.space)) {
        return adapter.getRealized(input, run);
      }
      const parts = await Promise.all(
        CONSOLIDATED_SPACE_IDS.map((space) =>
          adapter.getRealized({ ...input, space }, run),
        ),
      );
      return parts.reduce((sum, v) => sum + v, 0);
    },
    async getPortfolio(input) {
      if (!isCompanyGoalSpace(input.space)) return adapter.getPortfolio(input);
      const parts = await Promise.all(
        CONSOLIDATED_SPACE_IDS.map((space) =>
          adapter.getPortfolio({ ...input, space }),
        ),
      );
      return parts.reduce(
        (sum, p) => ({
          openDueUntilPeriodEnd:
            sum.openDueUntilPeriodEnd + p.openDueUntilPeriodEnd,
          overdue: sum.overdue + p.overdue,
        }),
        { openDueUntilPeriodEnd: 0, overdue: 0 },
      );
    },
  };
}

const companyRevenueReceived = companyAware(revenueReceivedAdapter);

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
    adapter: companyRevenueReceived,
    portfolio: companyRevenueReceived,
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
