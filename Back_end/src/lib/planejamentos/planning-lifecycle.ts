/**
 * Mudança material do planejamento técnico → nova revision.
 * Campos puramente visuais (rótulos de UI) não entram aqui.
 */

import type {
  ProjectComplexity,
  ProjectPlanDependencyType,
  ProjectPlanRiskLevel,
  ProjectPlanningApprovalStatus,
} from "@prisma/client";
import type { PlanningEstimate } from "./planning-finance";

export const MATERIAL_PLANNING_FIELDS = [
  "problemStatement",
  "objective",
  "description",
  "scopeIn",
  "scopeOut",
  "executionStrategy",
  "complexity",
  "qaPlan",
  "criticalPathSummary",
  "betaActive",
  "betaDays",
  "betaMonitoringFeeCents",
  "warrantyDays",
  "extendedWarrantyFeeCents",
  "initialEstimateMinutes",
] as const;

export type MaterialPlanningField = (typeof MATERIAL_PLANNING_FIELDS)[number];

export type PlanningDefinitionSnapshot = {
  problemStatement: string | null;
  objective: string | null;
  description: string | null;
  scopeIn: string | null;
  scopeOut: string | null;
  executionStrategy: string | null;
  complexity: ProjectComplexity | null;
  qaPlan: string | null;
  criticalPathSummary: string | null;
  betaActive: boolean;
  betaDays: number | null;
  betaMonitoringFeeCents: number | null;
  warrantyDays: number | null;
  extendedWarrantyFeeCents: number | null;
  initialEstimateMinutes: number | null;
};

function normText(v: string | null | undefined): string {
  return (v ?? "").trim();
}

function sameText(a: string | null | undefined, b: string | null | undefined) {
  return normText(a) === normText(b);
}

/**
 * True se algum campo material do patch difere do estado atual.
 * Ausência no patch = sem mudança.
 */
export function isMaterialPlanningChange(
  current: PlanningDefinitionSnapshot,
  patch: Partial<PlanningDefinitionSnapshot>,
): boolean {
  for (const key of MATERIAL_PLANNING_FIELDS) {
    if (!(key in patch) || patch[key] === undefined) continue;
    const next = patch[key];
    const prev = current[key];
    if (typeof next === "string" || typeof prev === "string" || next === null) {
      if (!sameText(prev as string | null, next as string | null)) return true;
      continue;
    }
    if (next !== prev) return true;
  }
  return false;
}

/** Etapas em que o planejamento ainda está sendo definido/aprovado. */
export const PLANNING_REVISION_STAGE_CODES = ["BACKLOG", "PLANNING"] as const;

/**
 * Mudança material só gera nova revision enquanto o projeto está em
 * BACKLOG/PLANNING e já existe algo a invalidar (enviado, aprovado ou com
 * ajustes pedidos). Em DRAFT a revision atual ainda não foi apresentada ao
 * Client — subir de novo só inflaria o número.
 */
export function planningRevisionBumpApplies(args: {
  currentStageCode: string | null;
  approvalStatus: ProjectPlanningApprovalStatus;
}): boolean {
  if (
    !args.currentStageCode ||
    !(PLANNING_REVISION_STAGE_CODES as readonly string[]).includes(
      args.currentStageCode,
    )
  ) {
    return false;
  }
  return args.approvalStatus !== "DRAFT";
}

/** Campos da Task que fazem parte do planejamento apresentado ao Client. */
export type TaskPlanningSnapshot = {
  title: string;
  description: string | null;
  estimatedMinutes: number | null;
  isCritical: boolean;
  projectPlanStageId: string | null;
  requiredForStageCompletion: boolean;
};

/** Status, prazo, responsável, cronômetro etc. são operacionais. */
export function isMaterialTaskPlanningChange(
  before: TaskPlanningSnapshot,
  after: TaskPlanningSnapshot,
): boolean {
  return (
    !sameText(before.title, after.title) ||
    !sameText(before.description, after.description) ||
    (before.estimatedMinutes ?? 0) !== (after.estimatedMinutes ?? 0) ||
    before.isCritical !== after.isCritical ||
    (before.projectPlanStageId ?? null) !==
      (after.projectPlanStageId ?? null) ||
    before.requiredForStageCompletion !== after.requiredForStageCompletion
  );
}

export type ProjectRiskDTO = {
  id: string;
  title: string;
  probability: ProjectPlanRiskLevel;
  impact: ProjectPlanRiskLevel;
  mitigation: string | null;
  contingencyPlan: string | null;
  position: number;
};

export type ProjectDependencyDTO = {
  id: string;
  type: ProjectPlanDependencyType;
  name: string;
  description: string | null;
  critical: boolean;
  position: number;
};

export type ProjectLifecycleDTO = {
  problemStatement: string | null;
  objective: string | null;
  complexity: ProjectComplexity | null;
  description: string | null;
  scopeIn: string | null;
  scopeOut: string | null;
  executionStrategy: string | null;
  initialEstimateMinutes: number | null;
  qaPlan: string | null;
  criticalPathSummary: string | null;
  betaActive: boolean;
  betaDays: number | null;
  betaMonitoringFeeCents: number | null;
  betaEndsAt: string | null;
  warrantyDays: number | null;
  extendedWarrantyFeeCents: number | null;
  planningRevision: number;
  planningApprovalStatus: ProjectPlanningApprovalStatus;
  /** Aprovação da revisão atual veio do link do Client atual (não liberação interna). */
  planningApprovedByClient: boolean;
  /** `null` = projeto sem Client. Sem e-mail válido não há como pedir aprovação. */
  clientEmailValid: boolean | null;
  /**
   * Último pedido de aprovação (qualquer revisão), para a tela contar a
   * história: enviado → visualizado pelo cliente → respondido. `null` =
   * nunca enviado. Datas em ISO.
   */
  planningApprovalLatest: {
    revision: number;
    status: ProjectPlanningApprovalStatus;
    internalRelease: boolean;
    requestedAt: string;
    viewedAt: string | null;
    respondedAt: string | null;
  } | null;
  projectConclusion: string | null;
  risks: ProjectRiskDTO[];
  dependencies: ProjectDependencyDTO[];
  /** Soma das estimativas das Tasks planejadas (minutos). */
  plannedTaskMinutes: number;
  finance: PlanningEstimate;
};
