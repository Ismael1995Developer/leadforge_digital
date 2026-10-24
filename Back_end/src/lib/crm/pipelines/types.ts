/**
 * Tipos de Pipelines/Etapas configuráveis do CRM — LeadForge OS, CRM Fase 2.
 */

import type { DealStage } from "@prisma/client";

export type { DealStage as PipelineStageCategory };

/** Rótulos PT-BR das categorias. Precisam ficar IGUAIS aos textos de
 *  `DEAL_STAGE_LABELS` (`../types.ts`) — não dá pra importar um do outro
 *  aqui porque `crm/types.ts` já importa `PipelineDTO` deste arquivo
 *  (importar de volta criaria dependência circular), então os dois mapas
 *  são mantidos manualmente sincronizados. Já estiveram divergentes
 *  ("Novo lead" vs "Novo Lead", "Proposta" vs "Proposta Enviada", "Ganho"
 *  vs "Fechado") — se editar um, edita o outro. */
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
  NEW_LEAD: "Novo Lead",
  CONTACTED: "Contato",
  DIAGNOSIS: "Diagnóstico",
  PROPOSAL_SENT: "Proposta Enviada",
  NEGOTIATION: "Negociação",
  WON: "Fechado",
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
