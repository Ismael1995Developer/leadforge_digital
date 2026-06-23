/**
 * Tipos do módulo CRM (funil de leads/oportunidades) — LeadForge OS Fase 3.
 */

import type { Deal, DealStage } from "@prisma/client";

export type { DealStage };

/** Estágios na ordem do funil (todas as colunas do board). */
export const DEAL_STAGES: DealStage[] = [
  "NEW_LEAD",
  "CONTACTED",
  "DIAGNOSIS",
  "PROPOSAL_SENT",
  "NEGOTIATION",
  "WON",
  "LOST",
];

export const DEAL_STAGE_LABELS: Record<DealStage, string> = {
  NEW_LEAD: "Novo Lead",
  CONTACTED: "Contato",
  DIAGNOSIS: "Diagnóstico",
  PROPOSAL_SENT: "Proposta Enviada",
  NEGOTIATION: "Negociação",
  WON: "Fechado",
  LOST: "Perdido",
};

/** Estágios terminais (saem do funil ativo). */
export const TERMINAL_STAGES: DealStage[] = ["WON", "LOST"];

/** Negócio serializado para a UI (Decimal → number, datas → ISO). */
export interface DealDTO
  extends Omit<
    Deal,
    "estimatedValue" | "nextActionAt" | "createdAt" | "updatedAt" | "deletedAt"
  > {
  estimatedValue: number | null;
  nextActionAt: string | null;
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
  clientName?: string | null;
}

export interface DealListFilters {
  q?: string;
  stage?: DealStage;
  clientId?: string;
}

/** Board agrupado por estágio (cada coluna ordenada por posição). */
export type DealBoard = Record<DealStage, DealDTO[]>;
