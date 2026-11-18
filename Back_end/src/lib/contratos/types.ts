/**
 * Tipos do módulo Contratos (Gerador de Contrato) — gerado a partir de uma
 * Proposta aceita, itens/valores já congelados lá.
 */

import type { Contract, ContractStatus, Recurrence } from "@prisma/client";
import { RECURRENCE_LABELS } from "@backend/lib/comercial/types";
import type { ProposalAddonSnapshot } from "@backend/lib/propostas/types";

export type { ContractStatus };

export const CONTRACT_STATUSES: ContractStatus[] = [
  "DRAFT",
  "SENT",
  "SIGNED",
  "CANCELLED",
  "CANCELLED_BY_EXPIRATION",
];

/**
 * Rótulos do fluxo comercial. Os valores gravados seguem em inglês (é o
 * contrato com o banco e com todo o código existente); a tradução para os
 * nomes do fluxo — AGUARDANDO_ASSINATURA, CANCELADO_POR_EXPIRAÇÃO — vive aqui,
 * em um lugar só.
 */
export const CONTRACT_STATUS_LABELS: Record<ContractStatus, string> = {
  DRAFT: "Rascunho",
  SENT: "Aguardando assinatura",
  SIGNED: "Assinado",
  CANCELLED: "Cancelado",
  CANCELLED_BY_EXPIRATION: "Cancelado por expiração",
};

/** Vigências válidas de um contrato (sem BIWEEKLY — não é usada aqui). */
export const CONTRACT_DURATIONS: Recurrence[] = [
  "MONTHLY",
  "QUARTERLY",
  "SEMIANNUAL",
  "YEARLY",
];

/** Mesmos rótulos de `comercial/types.ts`, exceto MONTHLY (relabelado como
 *  "teste" no contexto de contrato — é o período curto pra validar a parceria). */
export const CONTRACT_DURATION_LABELS: Record<Recurrence, string> = {
  ...RECURRENCE_LABELS,
  MONTHLY: "Teste (1 mês)",
};

export interface ContractDTO
  extends Omit<
    Contract,
    | "startDate"
    | "endDate"
    | "totalValue"
    | "createdAt"
    | "updatedAt"
    | "deletedAt"
    | "signedAt"
    | "sentAt"
    | "signatureDeadline"
    | "renewalAdjustmentPct"
    | "externalAddonsSnapshot"
  > {
  startDate: string;
  endDate: string;
  totalValue: number;
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
  signedAt: string | null;
  /** Primeiro envio ao cliente. */
  sentAt: string | null;
  /** Limite para assinar (48h). `null` = contrato anterior a esta regra. */
  signatureDeadline: string | null;
  renewalAdjustmentPct: number | null;
  externalAddonsSnapshot: ProposalAddonSnapshot[];
  clientName?: string | null;
  clientWhatsapp?: string | null;
  clientEmail?: string | null;
}

export interface ContractListFilters {
  status?: ContractStatus;
  q?: string;
  /** Feature-045.4: paginação (padrão 20, teto 100 — `lib/shared/pagination`). */
  page?: number;
  pageSize?: number;
}

/** Indicadores da lista sobre TODOS os contratos do filtro (Feature-045.4). */
export interface ContractListStats {
  count: number;
  signed: number;
  /** Soma de `totalValue` em reais. */
  total: number;
}

export interface ContractVersionSnapshot {
  content: string;
  totalValue: number;
  status: ContractStatus;
}

export interface ContractVersionDTO {
  id: string;
  contractId: string;
  version: number;
  snapshot: ContractVersionSnapshot;
  createdAt: string;
  contractTitle?: string;
}
