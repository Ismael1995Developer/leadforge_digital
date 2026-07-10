/**
 * Tipos do módulo Propostas (Gerador de Proposta) — LeadForge OS Fase 3.
 */

import type { Proposal, ProposalStatus } from "@prisma/client";

export type { ProposalStatus };

export const PROPOSAL_STATUSES: ProposalStatus[] = [
  "DRAFT",
  "SENT",
  "ACCEPTED",
  "REJECTED",
];

export const PROPOSAL_STATUS_LABELS: Record<ProposalStatus, string> = {
  DRAFT: "Rascunho",
  SENT: "Enviada",
  ACCEPTED: "Aceita",
  REJECTED: "Recusada",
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
    | "createdAt"
    | "updatedAt"
    | "deletedAt"
  > {
  discount: number | null;
  total: number;
  items: ProposalItem[];
  validUntil: string | null;
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
  clientName?: string | null;
  clientWhatsapp?: string | null;
  dealTitle?: string | null;
}

export interface ProposalListFilters {
  q?: string;
  status?: ProposalStatus;
}
