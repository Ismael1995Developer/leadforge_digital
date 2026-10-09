/**
 * Regras da aprovação do planejamento técnico (antes do DEVELOPMENT).
 * Distinto de ProjectPlanStatus.APPROVED (revisão final).
 */

import type { ProjectPlanningApprovalStatus } from "@prisma/client";
import { z } from "zod";

export const PLANNING_CLIENT_EMAIL_REQUIRED_MESSAGE =
  "Este cliente não possui um e-mail válido. Cadastre o e-mail do cliente antes de enviar o planejamento para aprovação.";

/**
 * "Enviar planejamento para aprovação" nunca aprova sozinho (decisão do dono,
 * 2026-10-09): sem Client vinculado, recusa em vez de liberar internamente.
 */
export const PLANNING_CLIENT_REQUIRED_MESSAGE =
  "Este projeto não tem cliente vinculado. Vincule o cliente ao projeto para enviar o planejamento para aprovação dele.";

/** A liberação sem cliente é só para projeto interno, por ação separada. */
export const PLANNING_INTERNAL_RELEASE_HAS_CLIENT_MESSAGE =
  "Este projeto tem cliente vinculado: o planejamento precisa da aprovação dele.";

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

/** Intervalo mínimo para reenviar ao Client a MESMA revisão ainda sem resposta. */
export const PLANNING_APPROVAL_RESEND_COOLDOWN_MS = 24 * 60 * 60 * 1000;

/**
 * Envio sem desfecho gravado há menos que isto: ainda em curso (duplo clique).
 * O SMTP desiste em ~30 s (timeouts de `email/sender.ts`); passado o prazo sem
 * desfecho, o envio se perdeu (processo caiu) e o reenvio fica livre.
 */
export const PLANNING_APPROVAL_SEND_IN_FLIGHT_MS = 5 * 60 * 1000;

/** Desfecho do e-mail da última solicitação, lido da trilha comercial. */
export type PlanningApprovalEmailOutcome = "SENT" | "FAILED" | "UNKNOWN";

export type PlanningApprovalResendBlock = {
  reason: "RECENTLY_SENT" | "SENDING";
  availableAt: Date;
};

/**
 * O botão "Enviar planejamento para aprovação" reenvia, mas a mesma revisão
 * ainda sem resposta só sai de novo 24 h depois do último envio que chegou a
 * sair. Fica livre na hora: revisão nova (o conteúdo mudou), Client que já
 * respondeu (ex.: pediu ajustes) e e-mail que falhou ou se perdeu.
 */
export function planningApprovalResendBlock(args: {
  now: Date;
  currentRevision: number;
  /** Última solicitação enviada ao Client (não a liberação interna). */
  last: {
    revision: number;
    status: ProjectPlanningApprovalStatus;
    requestedAt: Date;
    email: PlanningApprovalEmailOutcome;
  } | null;
}): PlanningApprovalResendBlock | null {
  const { now, last } = args;
  if (!last || last.revision !== args.currentRevision) return null;
  if (last.status !== "PENDING" || last.email === "FAILED") return null;
  const requestedAt = last.requestedAt.getTime();
  if (last.email === "UNKNOWN") {
    const availableAt = requestedAt + PLANNING_APPROVAL_SEND_IN_FLIGHT_MS;
    return availableAt > now.getTime()
      ? { reason: "SENDING", availableAt: new Date(availableAt) }
      : null;
  }
  const availableAt = requestedAt + PLANNING_APPROVAL_RESEND_COOLDOWN_MS;
  return availableAt > now.getTime()
    ? { reason: "RECENTLY_SENT", availableAt: new Date(availableAt) }
    : null;
}

function waitLabel(ms: number): string {
  const min = Math.max(1, Math.ceil(ms / 60_000));
  if (min < 90) return `${min} minuto${min === 1 ? "" : "s"}`;
  const h = Math.ceil(min / 60);
  return `${h} hora${h === 1 ? "" : "s"}`;
}

export function planningApprovalResendBlockedMessage(
  block: PlanningApprovalResendBlock,
  now: Date,
): string {
  const wait = waitLabel(block.availableAt.getTime() - now.getTime());
  return block.reason === "SENDING"
    ? `O envio anterior deste planejamento ainda está em andamento. Aguarde ${wait} antes de tentar de novo.`
    : `Este planejamento já foi enviado ao cliente nas últimas 24 horas. Um novo envio fica liberado em ${wait}. Se o planejamento mudar, a nova revisão pode ser enviada na hora.`;
}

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
