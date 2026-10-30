/**
 * Metadados das métricas de meta — PURO, sem Prisma, importável pela tela.
 *
 * Rótulo, unidade, projeção, dias, permissão (D8) e módulos exigidos de cada
 * métrica. O catálogo do servidor (`./catalog.ts`) junta a estes dados o
 * adaptador de realizado; a tela de Configurações lê só daqui, para decidir o
 * que oferecer no espaço sem carregar código de banco no navegador.
 */

import type { GoalMetric } from "@prisma/client";
import {
  getSpace,
  isSpaceId,
  type SpaceConfig,
} from "@backend/lib/spaces/config";

/** Unidade-base inteira da meta. */
export type GoalUnit = "CENTS" | "MINUTES" | "COUNT";

/** Módulos do espaço (flags de `SpaceConfig`) de que uma métrica depende. */
export type GoalModule = "showFinance" | "showCrm" | "showClients";

export interface GoalMetricMeta {
  label: string;
  unit: GoalUnit;
  projectionType: "LINEAR" | "PORTFOLIO";
  /** Dias que contam para o ritmo (`lib/goals/calendar.ts`). */
  dayType: "BUSINESS" | "CALENDAR";
  /** D8: valor em R$ só para quem tem `canReadFinance`. */
  requiresFinancePermission: boolean;
  requiredModules: readonly GoalModule[];
}

export const GOAL_METRIC_META = {
  REVENUE_RECEIVED: {
    label: "Receita recebida",
    unit: "CENTS",
    projectionType: "PORTFOLIO",
    dayType: "BUSINESS",
    requiresFinancePermission: true,
    requiredModules: ["showFinance"],
  },
  SALES_COUNT: {
    label: "Vendas",
    unit: "COUNT",
    projectionType: "LINEAR",
    dayType: "BUSINESS",
    requiresFinancePermission: false,
    requiredModules: ["showCrm"],
  },
  NEW_LEADS: {
    label: "Novos leads",
    unit: "COUNT",
    projectionType: "LINEAR",
    dayType: "CALENDAR",
    requiresFinancePermission: false,
    requiredModules: ["showCrm"],
  },
  PROPOSALS_SENT: {
    label: "Propostas enviadas",
    unit: "COUNT",
    projectionType: "LINEAR",
    dayType: "BUSINESS",
    requiresFinancePermission: false,
    requiredModules: ["showCrm"],
  },
  HOURS_BILLABLE: {
    label: "Horas faturáveis",
    unit: "MINUTES",
    projectionType: "LINEAR",
    dayType: "BUSINESS",
    requiresFinancePermission: false,
    // Fechamento por horas só existe em espaço com Financeiro e clientes.
    requiredModules: ["showFinance", "showClients"],
  },
  BILLABLE_VALUE: {
    label: "Valor faturável",
    unit: "CENTS",
    projectionType: "LINEAR",
    dayType: "BUSINESS",
    requiresFinancePermission: true,
    requiredModules: ["showFinance", "showClients"],
  },
} as const satisfies Record<GoalMetric, GoalMetricMeta>;

/** Métricas em ordem de exibição. */
export const GOAL_METRIC_ORDER = Object.keys(GOAL_METRIC_META) as GoalMetric[];

/**
 * Metas são do NEGÓCIO: valem nos espaços operacionais (com carteira de
 * clientes). O espaço Particular fica de fora, como na regra de
 * disponibilidade de módulos (`docs/architecture.md`).
 */
export function isGoalsAvailableIn(space: SpaceConfig): boolean {
  return space.clientScope !== "NONE";
}

export function isGoalMetricAvailableIn(
  metric: GoalMetric,
  space: SpaceConfig,
): boolean {
  return (
    isGoalsAvailableIn(space) &&
    GOAL_METRIC_META[metric].requiredModules.every((flag) => space[flag])
  );
}

/** As métricas que o espaço oferece, pelos módulos dele — nunca por nome. */
export function availableGoalMetrics(space: SpaceConfig): GoalMetric[] {
  return GOAL_METRIC_ORDER.filter((metric) =>
    isGoalMetricAvailableIn(metric, space),
  );
}

// ---------------------------------------------------------------------------
// Meta da EMPRESA (Feature-005)
// ---------------------------------------------------------------------------

/**
 * Valor de `space` das metas da empresa — não é um `SpaceId`, então nenhuma
 * leitura de espaço (todas filtram `space: scope.space`) o alcança, e ele
 * nunca é escolhido pelo cookie. O realizado soma os espaços consolidados
 * (`CONSOLIDATED_SPACE_IDS`); as metas de cada espaço seguem independentes.
 */
export const COMPANY_GOAL_SPACE = "empresa";

/** A empresa tem meta em VALOR recebido (decisão do dono, 2026-10-29). */
export const COMPANY_GOAL_METRICS: readonly GoalMetric[] = ["REVENUE_RECEIVED"];

export function isCompanyGoalSpace(space: string): boolean {
  return space === COMPANY_GOAL_SPACE;
}

/** `isGoalsAvailableIn` para um escopo de meta: espaço real ou a empresa. */
export function isGoalsAvailableInScope(space: string): boolean {
  if (isCompanyGoalSpace(space)) return true;
  return isSpaceId(space) && isGoalsAvailableIn(getSpace(space));
}

/** `isGoalMetricAvailableIn` para um escopo de meta: espaço real ou a empresa. */
export function isGoalMetricAvailableInScope(
  metric: GoalMetric,
  space: string,
): boolean {
  if (isCompanyGoalSpace(space)) return COMPANY_GOAL_METRICS.includes(metric);
  return isSpaceId(space) && isGoalMetricAvailableIn(metric, getSpace(space));
}

/** As métricas que o escopo oferece, na ordem de exibição. */
export function availableGoalMetricsInScope(space: string): GoalMetric[] {
  return GOAL_METRIC_ORDER.filter((metric) =>
    isGoalMetricAvailableInScope(metric, space),
  );
}

const brl = new Intl.NumberFormat("pt-BR", {
  style: "currency",
  currency: "BRL",
});

/** Valor na unidade-base formatado para mensagem: R$, h:mm ou contagem. */
export function formatGoalValue(unit: GoalUnit, value: number): string {
  if (unit === "CENTS") return brl.format(value / 100);
  if (unit === "MINUTES") {
    const minutes = String(value % 60).padStart(2, "0");
    return `${Math.floor(value / 60)}h${minutes}`;
  }
  return value.toLocaleString("pt-BR");
}
