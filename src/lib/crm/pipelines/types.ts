/**
 * Tipos de Pipelines/Etapas configuráveis do CRM — LeadForge OS, CRM Fase 2.
 */

import type { DealStage } from "@prisma/client";

export type { DealStage as PipelineStageCategory };

/** Rótulos PT-BR das categorias (mesmos labels de DEAL_STAGE_LABELS — um só lugar de verdade). */
export const STAGE_CATEGORIES: DealStage[] = [
  "NEW_LEAD",
  "CONTACTED",
  "DIAGNOSIS",
  "PROPOSAL_SENT",
  "NEGOTIATION",
  "WON",
  "LOST",
];

export const STAGE_CATEGORY_LABELS: Record<DealStage, string> = {
  NEW_LEAD: "Novo lead",
  CONTACTED: "Contato",
  DIAGNOSIS: "Diagnóstico",
  PROPOSAL_SENT: "Proposta",
  NEGOTIATION: "Negociação",
  WON: "Ganho",
  LOST: "Perdido",
};

export interface PipelineStageDTO {
  id: string;
  pipelineId: string;
  name: string;
  slug: string;
  color: string | null;
  category: DealStage;
  order: number;
  isInitial: boolean;
  active: boolean;
  defaultProbability: number | null;
  maxDays: number | null;
  /** Quantidade de negócios (não deletados) atualmente nesta etapa — usado pra bloquear exclusão. */
  dealCount?: number;
}

export interface PipelineDTO {
  id: string;
  space: string;
  name: string;
  isDefault: boolean;
  order: number;
  active: boolean;
  createdAt: string;
  updatedAt: string;
  stages: PipelineStageDTO[];
}
