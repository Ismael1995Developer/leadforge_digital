/**
 * Tipos de borda das metas (GOALS.2) — o que a API devolve. Datas em ISO.
 */

import type {
  GoalDistribution,
  GoalMetric,
  GoalRevisionKind,
} from "@prisma/client";
import type { GoalUnit } from "./catalog";
import type { GoalRevisionChanges } from "./plan";

/** Escopo de toda leitura e escrita: tenant e espaço, sempre do servidor. */
export interface GoalScope {
  tenantId: string;
  space: string;
}

export interface GoalDTO {
  id: string;
  year: number;
  metric: GoalMetric;
  label: string;
  unit: GoalUnit;
  annualTarget: number;
  distribution: GoalDistribution;
  version: number;
  archivedAt: string | null;
  createdById: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface GoalMonthDTO {
  month: number;
  weightBps: number;
  /** META ORIGINAL do mês. */
  target: number;
  requiredTarget: number | null;
  realizedAtClose: number | null;
  closedAt: string | null;
  /** Fechado ou já terminado no fuso da empresa: não é redistribuído. */
  locked: boolean;
}

export interface GoalWithMonthsDTO extends GoalDTO {
  months: GoalMonthDTO[];
}

export interface GoalRevisionDTO {
  id: string;
  kind: GoalRevisionKind;
  changes: GoalRevisionChanges;
  reason: string | null;
  changedById: string | null;
  /** Nome de quem alterou, para a tela (que nunca mostra id). */
  changedByName: string | null;
  changedAt: string;
}
