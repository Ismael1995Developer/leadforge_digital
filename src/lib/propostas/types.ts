/**
 * Tipos do módulo Propostas (Gerador de Proposta) — LeadForge OS Fase 3.
 */

import type { Proposal, ProposalStatus } from "@prisma/client";

export type { ProposalStatus };

export const PROPOSAL_STATUSES: ProposalStatus[] = [
  "DRAFT",
  "SENT",
  "VIEWED",
  "ACCEPTED",
  "REJECTED",
  "EXPIRED",
];

export const PROPOSAL_STATUS_LABELS: Record<ProposalStatus, string> = {
  DRAFT: "Rascunho",
  SENT: "Enviada",
  VIEWED: "Visualizada",
  ACCEPTED: "Aceita",
  REJECTED: "Recusada",
  EXPIRED: "Expirada",
};

/** Item congelado na proposta (snapshot de nome + preço). */
export interface ProposalDeliverable {
  title: string;
  description?: string | null;
}

export interface ProposalItem {
  kind: "service" | "combo";
  refId: string;
  name: string;
  price: number;
  description?: string | null;
  audience?: string | null;
  recurrence?: string | null;
  billingType?: "RECURRING" | "ONE_TIME";
  setupPrice?: number | null;
  deliverables?: ProposalDeliverable[];
}

/** Também aceita propostas antigas que só gravaram a recorrência no snapshot. */
export function isRecurringProposalItem(item?: ProposalItem): boolean {
  return item?.billingType === "RECURRING" || Boolean(item?.recurrence);
}

export interface ProposalDTO
  extends Omit<
    Proposal,
    | "discount"
    | "total"
    | "items"
    | "validUntil"
    | "calculationSnapshot"
    | "approvedAt"
    | "realizedHours"
    | "realizedCost"
    | "acceptedAt"
    | "createdAt"
    | "updatedAt"
    | "deletedAt"
  > {
  discount: number | null;
  total: number;
  items: ProposalItem[];
  validUntil: string | null;
  // Precifica Fase 4: retrato do cálculo (null = proposta manual).
  calculationSnapshot: QuoteCalculationSnapshot | null;
  approvedAt: string | null;
  // Precifica Fase 5: horas/custos realizados (null = não apurado).
  realizedHours: number | null;
  realizedCost: number | null;
  // Precifica Fase 7: auditoria do aceite público (§13).
  acceptedAt: string | null;
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
  clientName?: string | null;
  clientWhatsapp?: string | null;
  dealTitle?: string | null;
}

/**
 * Retrato congelado do cálculo (§23.3). Estrutura reduzida do resultado da
 * simulação — o que precisa aparecer no detalhamento interno e ser preservado.
 */
export interface QuoteCalculationSnapshot {
  hours: number;
  hourlyCost: number;
  totalCost: number;
  prices: { minimo: number; recomendado: number; premium: number };
  margins: { minima: number; padrao: number; premium: number };
  taxRate: number;
  commission: number;
  financialFee?: number;
  slaPct: number;
  selectedTier: "minimo" | "recomendado" | "premium";
  selectedPrice: number;
  discount: number;
  finalPrice: number;
  effectiveMargin: number;
  requiresApproval: boolean;
  context: {
    areaName: string | null;
    complexityName: string | null;
    slaName: string | null;
    paymentName?: string | null;
    baseCostPerHour: number;
  };
}

/** Uma versão congelada da proposta (§24). */
export interface ProposalVersionDTO {
  id: string;
  proposalId: string;
  version: number;
  snapshot: {
    title: string;
    total: number;
    discount: number | null;
    status: ProposalStatus;
    items: ProposalItem[];
    calculationSnapshot: QuoteCalculationSnapshot | null;
  };
  createdAt: string;
  proposalTitle?: string;
}

export interface ProposalListFilters {
  q?: string;
  status?: ProposalStatus;
}
