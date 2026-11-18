/**
 * Tipos do módulo CRM (funil de leads/oportunidades) — LeadForge OS Fase 3,
 * estendido na CRM Fase 2 (pipelines/etapas configuráveis).
 */

import type { Deal, DealStage, DealTemperature } from "@prisma/client";
import type { NeedSignal } from "./necessidades";
import type { CommercialDiagnosis } from "./commercial-diagnosis";
import type { PipelineDTO } from "./pipelines/types";

export type { DealStage, DealTemperature };

/** Origens oferecidas no formulário do negócio. `Deal.source` segue texto
 *  livre no backend (valores antigos e importações continuam válidos). */
export const DEAL_SOURCE_OPTIONS = [
  "Indicação",
  "Site",
  "Prospecção",
  "Instagram",
  "WhatsApp",
  "Google",
  "Evento",
  "Outro",
] as const;

export const DEAL_TEMPERATURES: DealTemperature[] = ["COLD", "WARM", "HOT"];

export const DEAL_TEMPERATURE_LABELS: Record<DealTemperature, string> = {
  COLD: "Frio",
  WARM: "Morno",
  HOT: "Quente",
};

/**
 * Os 7 valores "de sempre" do funil — mantidos como o vocabulário de
 * `Deal.stage` (espelho derivado da categoria da etapa atual) e como seed
 * default de pipeline novo. NÃO são mais as colunas fixas do Kanban: isso
 * agora vem do Pipeline ativo (CRM Fase 2) — ver DealBoard.
 */
export const DEAL_STAGES: DealStage[] = [
  "NEW_LEAD",
  "CONTACTED",
  "DIAGNOSIS",
  "PROPOSAL_SENT",
  "NEGOTIATION",
  "WON",
  "LOST",
];

/** Mantido manualmente sincronizado com `STAGE_CATEGORY_LABELS`
 *  (`./pipelines/types.ts`) — ver o comentário lá pro motivo de não dar
 *  pra importar um do outro (dependência circular). */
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
    | "estimatedValue"
    | "budgetMonthly"
    | "needsProfile"
    | "commercialDiagnosis"
    | "nextActionAt"
    | "createdAt"
    | "updatedAt"
    | "deletedAt"
    | "wonAt"
    | "lostAt"
    | "proposalRecoveryDeadline"
  > {
  estimatedValue: number | null;
  /**
   * PR 6 (Proposal ↔ Deal): total da Proposal canônica/atual deste Deal —
   * NUNCA soma alternativas/revisões (ver `deriveCanonicalProposal`).
   * Campo derivado, aditivo — nunca substitui `estimatedValue` (que segue
   * sendo a estimativa manual/pré-proposta, sem mudança de semântica).
   * `null` quando o Deal não tem proposta, ou o estado é ambíguo (2+
   * candidatas sem uma vencedora inequívoca). Só preenchido por `getDeal`
   * hoje (não em listagens em lote, pra evitar N+1 sem consumidor ainda).
   */
  commercialValue?: number | null;
  // Precifica Fase 6: orçamento + necessidades detectadas (§12).
  budgetMonthly: number | null;
  needsProfile: NeedSignal[] | null;
  // PR 4: diagnóstico comercial progressivo — null até o primeiro save.
  commercialDiagnosis: CommercialDiagnosis | null;
  nextActionAt: string | null;
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
  // CRM Fase 5: quando o negócio entrou na etapa WON/LOST atual.
  wonAt: string | null;
  lostAt: string | null;
  /** PR 8: prazo da janela de recuperação (renegociação) — não-nulo só
   *  enquanto o negócio está em `renegociacao` aguardando recuperação. */
  proposalRecoveryDeadline: string | null;
  clientName?: string | null;
  /** Nome do contato principal vinculado (quando houver). */
  contactName?: string | null;
  /** Nome do vendedor responsável (quando houver). */
  assigneeName?: string | null;
  /** Nome/cor da etapa atual (CRM Fase 2 — pipeline configurável). */
  stageName?: string | null;
  stageColor?: string | null;
  /** Slug estável da etapa atual (PR 5) — identificador técnico seguro pra
   *  UI decidir ações por stage (ex.: "Concluir Diagnóstico" só aparece se
   *  `stageSlug === "diagnostico"`). Nunca usar `stage`/categoria pra isso —
   *  Diagnóstico e Qualificação compartilham a categoria `DIAGNOSIS`. */
  stageSlug?: string | null;
  /** Nome do pipeline atual. */
  pipelineName?: string | null;
  /** Nome da objeção principal (quando houver). */
  objectionName?: string | null;
  /** Nome do motivo de perda estruturado (quando houver — além do texto livre em `lossReason`). */
  lossReasonName?: string | null;
}

export interface DealListFilters {
  /** Busca por título do negócio OU nome da empresa vinculada (`Client.companyName`)
   *  — as duas prioridades pedidas pro filtro de funil. Também casa `source`/
   *  `interest` (texto livre), mantendo o comportamento que já existia. */
  q?: string;
  stage?: DealStage;
  clientId?: string;
  assigneeId?: string;
  stageId?: string;
  temperature?: DealTemperature;
  tag?: string;
  /** Origem do lead (`Deal.source`, texto livre) — igualdade exata. A UI
   *  oferece como opções só valores REAIS já usados no board carregado,
   *  nunca uma lista inventada. */
  source?: string;
  /** `"OVERDUE"`: `nextActionAt` no passado e o negócio ainda não fechou
   *  (mesmo critério de "atrasado" já usado no card do Kanban,
   *  `DealCard.tsx`). `"NONE"`: nenhuma próxima ação definida. */
  nextAction?: "OVERDUE" | "NONE";
}

/** Board do Kanban: pipeline ativo (com etapas ordenadas) + negócios agrupados por etapa. */
export interface DealBoard {
  pipeline: PipelineDTO;
  columns: Record<string, DealDTO[]>;
  /**
   * Feature-045.5: Ganho e Perdido só crescem — o quadro traz só os mais
   * recentes (fim da coluna) e aqui vem o tamanho e o valor da coluna INTEIRA.
   * `totals[id].count - columns[id].length` são os mais antigos não carregados
   * (o deslocamento das posições ao reordenar). Colunas abertas vêm inteiras.
   */
  totals?: Record<string, { count: number; value: number }>;
}

/** Quantos negócios fechados (por coluna Ganho/Perdido) o quadro carrega. */
export const BOARD_CLOSED_DEFAULT = 50;
export const BOARD_CLOSED_MAX = 500;
