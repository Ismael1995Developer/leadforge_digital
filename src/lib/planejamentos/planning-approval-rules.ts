/**
 * Regras da aprovação do planejamento técnico (antes do DEVELOPMENT).
 * Distinto de ProjectPlanStatus.APPROVED (revisão final).
 */

import type { ProjectPlanningApprovalStatus } from "@prisma/client";
import { z } from "zod";

export const PLANNING_CLIENT_EMAIL_REQUIRED_MESSAGE =
  "Este cliente não possui um e-mail válido. Cadastre o e-mail do cliente antes de enviar o planejamento para aprovação.";

/**
 * O link de aprovação só vai ao Client.email — sem e-mail válido a solicitação
 * ficaria PENDING para sempre. Mesmo critério do cadastro de Clientes.
 */
export function clientEmailIsValid(email: string | null | undefined): boolean {
  return z
    .string()
    .trim()
    .email()
    .safeParse(email ?? "").success;
}

export const PLANNING_APPROVAL_REQUIRED_MESSAGE =
  "O planejamento precisa estar aprovado (mesma revisão) antes de iniciar o Desenvolvimento.";

export const PLANNING_APPROVAL_REVISION_MISMATCH_MESSAGE =
  "A aprovação do planejamento está desatualizada — envie novamente após as alterações.";

export const PLANNING_CLIENT_APPROVAL_PENDING_MESSAGE =
  "Aguardando aprovação do cliente. O Desenvolvimento inicia automaticamente quando o cliente aprovar o planejamento.";

/** Resposta pública quando a aprovação não pôde iniciar o Desenvolvimento. */
export const PLANNING_APPROVAL_TRANSITION_FAILED_MESSAGE =
  "Não foi possível concluir a aprovação agora. Nada foi registrado — fale com a equipe do projeto.";

export const PLANNING_APPROVAL_STAGE_CHANGED_MESSAGE =
  "Este projeto não está mais na etapa de Planejamento — solicite um novo link.";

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
  /** A aprovação veio do link do Client atual (não liberação interna). */
  approvedByClient: boolean;
}): boolean {
  const approved =
    args.approvalStatus === "APPROVED" &&
    args.approvedRevision === args.planningRevision;
  // Com Client, liberação interna (ex.: aprovada quando o projeto ainda era
  // interno) não vale: só a resposta do próprio Client inicia o DEVELOPMENT.
  return args.hasClient ? approved && args.approvedByClient : approved;
}

/**
 * O link foi emitido para o Client gravado no snapshot; trocado o Client, a
 * resposta já não é do destinatário. Snapshot antigo sem o campo: aceita.
 */
export function approvalSnapshotClientMatches(
  snapshot: unknown,
  clientId: string | null,
): boolean {
  if (!snapshot || typeof snapshot !== "object") return true;
  const recorded = (snapshot as { clientId?: unknown }).clientId;
  return recorded === undefined || recorded === clientId;
}

/**
 * Projeto com Client no ciclo novo, em PLANNING e sem aprovação DO CLIENT
 * ATUAL: o avanço manual fica fechado — liberação interna antiga (de quando
 * o projeto não tinha Client) não conta. Só exibição; quem decide é o gate
 * em `completeProjectPlanStageInTx`.
 */
export function planningAwaitsClientApproval(args: {
  hasClient: boolean;
  /** Projeto no ciclo novo (warrantyDays/betaDays gravados). */
  lifecycleGated: boolean;
  currentStageCode: string | null | undefined;
  approvalStatus: ProjectPlanningApprovalStatus;
  /** Há aprovação da revisão atual vinda do link do Client atual. */
  approvedByClient: boolean;
}): boolean {
  return (
    args.hasClient &&
    args.lifecycleGated &&
    args.currentStageCode === "PLANNING" &&
    !(args.approvalStatus === "APPROVED" && args.approvedByClient)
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
