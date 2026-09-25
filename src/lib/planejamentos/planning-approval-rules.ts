/**
 * Regras da aprovação do planejamento técnico (antes do DEVELOPMENT).
 * Distinto de ProjectPlanStatus.APPROVED (revisão final).
 */

import type { ProjectPlanningApprovalStatus } from "@prisma/client";

export const PLANNING_APPROVAL_REQUIRED_MESSAGE =
  "O planejamento precisa estar aprovado (mesma revisão) antes de iniciar o Desenvolvimento.";

export const PLANNING_APPROVAL_REVISION_MISMATCH_MESSAGE =
  "A aprovação do planejamento está desatualizada — envie novamente após as alterações.";

/** Projetos já além de PLANNING (legacy) não precisam de planning approval. */
export function planningApprovalGateApplies(args: {
  /** Há Client vinculado? Sem Client = liberação interna. */
  hasClient: boolean;
  /** Stage sendo concluído (só aplica ao sair de PLANNING). */
  completingCode: string;
  /** Já existe etapa DEVELOPMENT marcada DONE/IN_PROGRESS no legado? */
  developmentAlreadyStarted: boolean;
}): boolean {
  if (args.completingCode !== "PLANNING") return false;
  if (args.developmentAlreadyStarted) return false;
  return true;
}

export function planningApprovalAllowsDevelopment(args: {
  hasClient: boolean;
  planningRevision: number;
  approvalStatus: ProjectPlanningApprovalStatus;
  approvedRevision: number | null;
}): boolean {
  if (!args.hasClient) {
    // Projeto interno: PENDING/APPROVED com internalRelease, ou APPROVED.
    return (
      args.approvalStatus === "APPROVED" &&
      args.approvedRevision === args.planningRevision
    );
  }
  return (
    args.approvalStatus === "APPROVED" &&
    args.approvedRevision === args.planningRevision
  );
}

/** Campos cuja mudança material invalida a aprovação (sobe revision). */
export const PLANNING_MATERIAL_FIELDS = [
  "problemStatement",
  "objective",
  "description",
  "scopeIn",
  "scopeOut",
  "executionStrategy",
  "qaPlan",
  "criticalPathSummary",
  "betaDays",
  "betaMonitoringFeeCents",
  "warrantyDays",
  "extendedWarrantyFeeCents",
  "betaActive",
] as const;

export type PlanningMaterialField = (typeof PLANNING_MATERIAL_FIELDS)[number];
