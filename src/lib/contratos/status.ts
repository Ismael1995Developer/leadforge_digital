/**
 * LeadForge Contratos — Fase 8: máquina de estados do aceite/assinatura
 * interna auditada (§15). Função pura — client-safe.
 */

import type { ContractStatus } from "@prisma/client";

/**
 * Transições permitidas a partir de cada estado. Só se aplica ao fluxo
 * público/semi-automático (enviar, assinar) — o admin continua podendo
 * corrigir o status livremente pelo painel (updateContract genérico não
 * passa por aqui, mesmo precedente da Fase 7 em propostas).
 */
const TRANSITIONS: Record<ContractStatus, ContractStatus[]> = {
  DRAFT: ["SENT", "CANCELLED"],
  SENT: ["SIGNED", "CANCELLED"],
  SIGNED: ["CANCELLED"], // rescisão de um contrato já assinado; nunca desfaz a assinatura
  CANCELLED: [],
};

export function canTransition(
  from: ContractStatus,
  to: ContractStatus,
): boolean {
  return TRANSITIONS[from]?.includes(to) ?? false;
}
