/**
 * Tipos do Planejamento Editorial IA (wizard + pré-visualização + exportação,
 * dentro da aba "Calendário Editorial" do detalhe do Cliente). Seguro para
 * client e server — sem import de Prisma nem de módulos server-only aqui.
 */

export type EditorialPlanStatus = "ATUAL" | "HISTORICO";

/** AI = gerado por IA; MANUAL_RULES = motor determinístico sem IA — mesmos modelos, nunca misturados dentro de um plano. */
export type EditorialPlanGenerationMode = "AI" | "MANUAL_RULES";

export type EditorialPlanItemFormat =
  | "POST_FEED"
  | "CARROSSEL"
  | "REELS"
  | "STORY";

export type EditorialPlanItemStatus =
  | "PENDENTE_CONTEUDO"
  | "RASCUNHO"
  | "EM_PRODUCAO"
  | "AGUARDANDO_APROVACAO"
  | "APROVADO"
  | "AGENDADO"
  | "PUBLICADO";

export const FORMAT_OPTIONS: {
  value: EditorialPlanItemFormat;
  label: string;
}[] = [
  { value: "POST_FEED", label: "Post (feed)" },
  { value: "CARROSSEL", label: "Carrossel" },
  { value: "REELS", label: "Reels" },
  { value: "STORY", label: "Story" },
];

export const FORMAT_LABELS: Record<EditorialPlanItemFormat, string> =
  Object.fromEntries(FORMAT_OPTIONS.map((f) => [f.value, f.label])) as Record<
    EditorialPlanItemFormat,
    string
  >;

export const PLAN_ITEM_STATUS_OPTIONS: {
  value: EditorialPlanItemStatus;
  label: string;
}[] = [
  { value: "PENDENTE_CONTEUDO", label: "Pendente de conteúdo" },
  { value: "RASCUNHO", label: "Rascunho" },
  { value: "EM_PRODUCAO", label: "Em produção" },
  { value: "AGUARDANDO_APROVACAO", label: "Aguardando aprovação" },
  { value: "APROVADO", label: "Aprovado" },
  { value: "AGENDADO", label: "Agendado" },
  { value: "PUBLICADO", label: "Publicado" },
];

export const PLAN_ITEM_STATUS_LABELS: Record<EditorialPlanItemStatus, string> =
  Object.fromEntries(
    PLAN_ITEM_STATUS_OPTIONS.map((s) => [s.value, s.label]),
  ) as Record<EditorialPlanItemStatus, string>;

/** Os 12 pilares sugeridos na Etapa 3 — o usuário pode criar outros além destes. */
export const PILLAR_PRESETS: string[] = [
  "Institucional",
  "Educativo",
  "Comercial",
  "Relacionamento",
  "Bastidores",
  "Autoridade",
  "Prova social",
  "Dicas",
  "Datas sazonais",
  "Promoções",
  "Entretenimento",
  "Conteúdo local",
];

/** Quantidades mensais confirmadas (fonte da verdade da reconciliação com a IA). */
export interface ContentQuotas {
  posts: number;
  carousels: number;
  reels: number;
  stories: number;
  storiesMode: "individual" | "sequence";
  /** Só relevante quando storiesMode === "sequence". */
  storiesPerSequence?: number;
  postsPerWeek?: number;
  source: "contract" | "manual";
  /** true quando o usuário ajustou o que veio do contrato (ou preencheu do zero). */
  manuallyAdjusted?: boolean;
}

/** `ContractedService.contentQuotas` — mesma forma de `ContentQuotas` sem `source`. */
export type ContractContentQuotas = Omit<ContentQuotas, "source">;

// ---------------------------------------------------------------------------
// Respostas do wizard, por etapa
// ---------------------------------------------------------------------------

export interface PeriodoContratoAnswers {
  year: number;
  month: number;
  contractId?: string;
  proposalId?: string;
  contractedServiceId?: string;
  channels: string[];
  quotas: ContentQuotas;
  notes?: string;
}

export interface EstrategiaAnswers {
  objectives: string[];
  primaryObjective: string;
  priorityProduct?: string;
  promotions?: string;
  targetAudience: string;
  region?: string;
  tone?: string;
  ctaPreference?: string;
  restrictions?: string;
  bannedTopics?: string;
  competitors?: string;
  targetNetworks: string[];
}

export interface PillarDistribution {
  pillar: string;
  percentage: number;
}

export interface PilaresAnswers {
  distribution: PillarDistribution[];
}

export type SeasonalDateGroup = "recomendada" | "opcional" | "ignorada";
export type SeasonalDateAction =
  | "nao_usar"
  | "post"
  | "reel"
  | "story"
  | "sequencia_combinada";

export interface SeasonalDateCandidate {
  /** Chave sintética "yyyy-mm-dd:slug-do-nome" — datas comemorativas não têm id de banco. */
  id: string;
  date: string;
  nome: string;
  group: SeasonalDateGroup;
}

export interface SeasonalDateSelection {
  id: string;
  date: string;
  nome: string;
  action: SeasonalDateAction;
}

export interface DatasSazonaisAnswers {
  selections: SeasonalDateSelection[];
  /** Conteúdo sazonal conta dentro da quantidade contratada (padrão: true). */
  countsTowardQuota: boolean;
}

export interface PreferenciasAnswers {
  preferredWeekdays: number[]; // 0=domingo … 6=sábado
  avoidedWeekdays: number[];
  preferredTimes: string[]; // "HH:MM"
  minIntervalDays?: number;
  allowPostAndStorySameDay: boolean;
  allowReelAndPostSameDay: boolean;
  reservedDates: string[]; // "yyyy-mm-dd"
  clientApprovalLeadDays?: number;
  artDeliveryLeadDays?: number;
  evenDistribution: boolean;
}

/** Uma passada completa pelo wizard (steps 1-5) — guardada em `generationParameters.runs`. */
export interface WizardRunSnapshot {
  runAt: string;
  periodo: PeriodoContratoAnswers;
  estrategia: EstrategiaAnswers;
  pilares: PilaresAnswers;
  datasSazonais: DatasSazonaisAnswers;
  preferencias: PreferenciasAnswers;
}

// ---------------------------------------------------------------------------
// Item gerado / editado no preview
// ---------------------------------------------------------------------------

export interface ReelScene {
  order: number;
  description: string;
  durationSeconds?: number;
}

export type StoryInteraction = "poll" | "question" | "link" | null;

export interface StoryFrame {
  frame: number;
  content: string;
  interaction?: StoryInteraction;
}

export interface EditorialPlanItemDraft {
  /** Presente = item persistido; ausente = ainda só no preview (novo ou regenerado). */
  id?: string;
  date: string; // yyyy-mm-dd
  time?: string; // HH:MM
  format: EditorialPlanItemFormat;
  channel: string;
  pillar: string;
  objective?: string;
  title: string;
  summary?: string;
  captionIdea?: string;
  cta?: string;
  visualDirection?: string;
  targetAudience?: string;
  hashtags: string[];
  seasonalDateId?: string;
  seasonalDateName?: string;
  isContracted: boolean;
  status: EditorialPlanItemStatus;
  designerNotes?: string;
  socialMediaNotes?: string;
  scriptSummary?: string;
  reelHook?: string;
  reelStructure?: string;
  reelScenes?: ReelScene[];
  reelDurationSeconds?: number;
  reelCta?: string;
  storyFrameCount?: number;
  storyFrames?: StoryFrame[];
  manuallyAdded: boolean;
  position: number;
  // Campos usados pelo motor sem IA (também disponíveis, opcionais, no fluxo
  // de IA — mesmo modelo pros dois modos).
  assigneeId?: string;
  assigneeName?: string;
  relatedProduct?: string;
  /** yyyy-mm-dd */
  productionDeadline?: string;
  /** yyyy-mm-dd */
  approvalDeadline?: string;
}

export interface EditorialPlanItemDTO extends EditorialPlanItemDraft {
  id: string;
  planId: string;
  clientId: string;
  contentPostId: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface EditorialPlanDTO {
  id: string;
  clientId: string;
  year: number;
  month: number;
  version: number;
  status: EditorialPlanStatus;
  generationMode: EditorialPlanGenerationMode;
  quotas: ContentQuotas;
  strategicSummary: string | null;
  contractedServiceId: string | null;
  createdAt: string;
  updatedAt: string;
  items: EditorialPlanItemDTO[];
}

/** Resultado da geração — nunca gravado direto, sempre passa pelo preview. */
export interface EditorialPlanDraftResult {
  strategicSummary: string;
  items: EditorialPlanItemDraft[];
  quotas: ContentQuotas;
}

// ---------------------------------------------------------------------------
// Confirmação / conflito
// ---------------------------------------------------------------------------

export type PlanConflictResolution =
  | "abrir_existente"
  | "complementar"
  | "nova_versao"
  | "substituir"
  | "cancelar";

export interface PlanConflictInfo {
  existingPlanId: string;
  existingVersion: number;
  itemCount: number;
  updatedAt: string;
}

export interface ClientDocumentDTO {
  id: string;
  clientId: string;
  kind: string;
  planId: string | null;
  fileName: string;
  mimeType: string;
  size: number;
  version: number;
  supersedesId: string | null;
  generatedAt: string;
  createdById: string | null;
  /** Nome de quem gerou (resolvido de `User.name` a partir de `createdById`) — null quando o usuário não existe mais ou o documento não tem autor. */
  createdByName?: string | null;
  /** Extraído de `formatOptions` (snapshot das opções usadas na geração) — null quando ausente (documentos antigos). */
  detailLevel?: "resumido" | "detalhado" | null;
}
