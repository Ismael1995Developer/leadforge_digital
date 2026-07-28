/**
 * LeadForge Contratos — máquina de estados do aceite/assinatura interna
 * auditada (§15) e prazo de assinatura. Funções puras — client-safe.
 */

import type { ContractStatus } from "@prisma/client";

/**
 * Transições permitidas a partir de cada estado. Só se aplica ao fluxo
 * público/semi-automático (enviar, assinar, expirar) — o admin continua podendo
 * corrigir o status livremente pelo painel (updateContract genérico não
 * passa por aqui, mesmo precedente da Fase 7 em propostas).
 */
const TRANSITIONS: Record<ContractStatus, ContractStatus[]> = {
  DRAFT: ["SENT", "CANCELLED", "CANCELLED_BY_EXPIRATION"],
  SENT: ["SIGNED", "CANCELLED", "CANCELLED_BY_EXPIRATION"],
  SIGNED: ["CANCELLED"], // rescisão de um contrato já assinado; nunca desfaz a assinatura
  CANCELLED: [],
  // Estado final: um contrato que expirou não volta. O caminho é gerar um
  // contrato novo a partir da proposta (que continua ACEITA).
  CANCELLED_BY_EXPIRATION: [],
};

export function canTransition(
  from: ContractStatus,
  to: ContractStatus,
): boolean {
  return TRANSITIONS[from]?.includes(to) ?? false;
}

/** Prazo para o cliente assinar, a partir da geração/primeiro envio. */
export const SIGNATURE_DEADLINE_HOURS = 48;

export function computeSignatureDeadline(from: Date = new Date()): Date {
  return new Date(from.getTime() + SIGNATURE_DEADLINE_HOURS * 3600 * 1000);
}

/**
 * `true` quando o prazo de assinatura já passou. Contrato sem prazo
 * (`null`) NUNCA expira: são os contratos anteriores a esta regra, que não
 * podem ser cancelados retroativamente por uma regra que não existia quando
 * foram criados.
 */
export function isSignatureExpired(
  signatureDeadline: Date | string | null | undefined,
  now: Date = new Date(),
): boolean {
  if (!signatureDeadline) return false;
  const deadline =
    typeof signatureDeadline === "string"
      ? new Date(signatureDeadline)
      : signatureDeadline;
  return deadline.getTime() < now.getTime();
}

/** Estado em que o contrato está no ar esperando a assinatura do cliente. */
export function isAwaitingSignature(status: ContractStatus): boolean {
  return status === "SENT";
}

/**
 * Fonte única da regra "sem assinatura, sem cobrança" (§ fluxo comercial
 * 2026-07-28). Pura de propósito: a mesma função responde no backend (onde a
 * regra vale de verdade) e na UI, sem duas versões que possam divergir.
 */
export function canBillContract(status: ContractStatus): boolean {
  return status === "SIGNED";
}

/**
 * E-mail utilizável para enviar o contrato. Checagem propositalmente simples
 * (um `@`, domínio com ponto, sem espaços): o objetivo é barrar o campo vazio
 * ou claramente errado antes de gerar o contrato — a validação de verdade é o
 * e-mail chegar, e quem confirma isso é o provedor de envio.
 */
export function isValidContractEmail(
  email: string | null | undefined,
): boolean {
  const value = email?.trim() ?? "";
  if (!value || /\s/.test(value)) return false;
  return /^[^@]+@[^@.]+(\.[^@.]+)+$/.test(value);
}

/** Motivo legível do bloqueio, ou `null` quando a cobrança está liberada. */
export function contractBillingBlockReason(
  status: ContractStatus,
): string | null {
  if (canBillContract(status)) return null;
  switch (status) {
    case "DRAFT":
      return "O contrato ainda não foi enviado ao cliente.";
    case "SENT":
      return "O contrato ainda não foi assinado pelo cliente.";
    case "CANCELLED":
      return "O contrato foi cancelado.";
    case "CANCELLED_BY_EXPIRATION":
      return "O contrato foi cancelado por falta de assinatura no prazo.";
    default:
      return "O contrato não está assinado.";
  }
}
