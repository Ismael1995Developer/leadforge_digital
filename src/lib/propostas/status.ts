/**
 * LeadForge Propostas — Fase 7: máquina de estados do aceite público (§13) e
 * desconto real de Pix (§14). Funções puras — client-safe (usadas tanto no
 * repositório quanto na página pública, para o preview do valor com
 * desconto antes de round-trip ao servidor).
 */

import type { ProposalStatus } from "@prisma/client";

/**
 * Transições permitidas a partir de cada estado. Só se aplica aos fluxos
 * público/semi-automático (enviar, visualizar, expirar, aceitar/recusar) —
 * o admin continua podendo corrigir o status livremente pelo painel
 * (updateProposal genérico não passa por aqui).
 */
const TRANSITIONS: Record<ProposalStatus, ProposalStatus[]> = {
  DRAFT: ["SENT", "CANCELLED"],
  SENT: ["VIEWED", "ACCEPTED", "REJECTED", "EXPIRED", "CANCELLED"],
  VIEWED: ["ACCEPTED", "REJECTED", "EXPIRED", "CANCELLED"],
  // ACEITA → CONCLUÍDA acontece na assinatura do contrato, nunca antes: é
  // esse passo que libera a cobrança. Ver contratos/repository.signContract*.
  ACCEPTED: ["COMPLETED", "CANCELLED"],
  REJECTED: [],
  EXPIRED: [],
  COMPLETED: [],
  CANCELLED: [],
};

export function canTransition(
  from: ProposalStatus,
  to: ProposalStatus,
): boolean {
  return TRANSITIONS[from]?.includes(to) ?? false;
}

/** Validade padrão de uma proposta nova: 7 dias corridos. */
export const PROPOSAL_VALIDITY_DAYS = 7;

/** `validUntil` padrão — preenchido na criação e editável antes do envio. */
export function defaultValidUntil(now: Date = new Date()): Date {
  return new Date(now.getTime() + PROPOSAL_VALIDITY_DAYS * 24 * 3600 * 1000);
}

/**
 * Estados em que a proposta está no ar esperando a decisão do cliente
 * ("AGUARDANDO_ACEITE" do fluxo comercial). São os únicos que a rotina de
 * expiração pode fechar.
 */
export function isAwaitingAcceptance(status: ProposalStatus): boolean {
  return status === "SENT" || status === "VIEWED";
}

/** true quando `validUntil` já passou. Sem validade definida, nunca expira. */
export function isExpired(
  validUntil: Date | string | null,
  now: Date = new Date(),
): boolean {
  if (!validUntil) return false;
  const d = typeof validUntil === "string" ? new Date(validUntil) : validUntil;
  return d.getTime() < now.getTime();
}

const PIX_DISCOUNT = 0.05;

/**
 * Total efetivamente cobrado conforme a forma de pagamento escolhida no
 * aceite (§14) — Pix aplica 5% de desconto real. Antes desta fase, o "Pix:
 * total×0.95" mostrado na proposta era só um texto decorativo no JSX, sem
 * afetar o total gravado nem a fatura gerada (ProposalPreview.tsx); esta
 * função passa a ser a fonte única usada tanto no preview público quanto em
 * syncProposalInvoice.
 */
export function computeFinalTotal(
  total: number,
  paymentMethod: string | null | undefined,
): number {
  if (paymentMethod === "pix") {
    return Math.round(total * (1 - PIX_DISCOUNT) * 100) / 100;
  }
  return total;
}
