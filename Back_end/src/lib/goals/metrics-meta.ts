/**
 * Metadados das métricas de meta — PURO, sem Prisma, importável pela tela.
 *
 * Rótulo, unidade, projeção, dias, permissão (D8) e módulos exigidos de cada
 * métrica. O catálogo do servidor (`./catalog.ts`) junta a estes dados o
 * adaptador de realizado; a tela de Configurações lê só daqui, para decidir o
 * que oferecer no espaço sem carregar código de banco no navegador.
 */

import type { GoalMetric } from "@prisma/client";
import type { SpaceConfig } from "@backend/lib/spaces/config";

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
