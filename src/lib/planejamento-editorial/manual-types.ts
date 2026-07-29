/**
 * Tipos do fluxo "Criar planejamento sem IA" — assistente por etapas que
 * monta o planejamento por regras determinísticas (contrato, quantidades,
 * pilares, temas, datas sazonais, regras de distribuição). Nunca chama
 * provedor de IA. Seguro para client e server.
 */

import type { EditorialPlanItemFormat } from "./types";
import type { ThemeInput } from "./theme-assignment";

export const MANUAL_OBJECTIVE_OPTIONS: string[] = [
  "Reconhecimento",
  "Engajamento",
  "Geração de leads",
  "Vendas",
  "Relacionamento",
  "Autoridade",
  "Divulgação local",
  "Lançamento",
  "Promoção",
];

/** Pilares sugeridos na Etapa 3 do wizard sem IA — lista própria (diferente da IA), conforme pedido original. */
export const MANUAL_PILLAR_PRESETS: string[] = [
  "Institucional",
  "Educativo",
  "Comercial",
  "Prova social",
  "Relacionamento",
  "Bastidores",
  "Dicas",
  "Perguntas frequentes",
  "Demonstração de produto",
  "Datas sazonais",
  "Promoção",
  "Conteúdo local",
];

export interface ManualPeriodoAnswers {
  year: number;
  month: number;
  periodStart: string; // yyyy-mm-dd
  periodEnd: string;
  channels: string[];
  timezone: string;
  weeklyFrequency?: number;
}

export interface ManualObjetivosPilaresAnswers {
  objectives: string[];
  primaryObjective: string;
  pillars: { pillar: string; percentage: number }[];
}

export interface ManualTemasAnswers {
  themes: ThemeInput[];
}

export interface ManualDistribuicaoAnswers {
  preferredWeekdays: number[]; // 0=domingo … 6=sábado
  avoidedWeekdays: number[];
  preferredTimes: string[]; // "HH:MM"
  maxPerDay: number;
  minIntervalPostsDays: number;
  minIntervalReelsDays: number;
  allowStoryWithPost: boolean;
  allowReelWithPost: boolean;
  evenDistribution: boolean;
  allowWeekends: boolean;
  approvalLeadDays?: number;
  productionLeadDays?: number;
  blockedDates: string[];
  reservedDates: string[];
}

/** Mesma forma de `SeasonalDateSelection`/`DatasSazonaisAnswers` do fluxo com IA — reaproveitada sem alteração. */
export interface ManualDatasSazonaisAnswers {
  selections: {
    id: string;
    date: string;
    nome: string;
    action: "nao_usar" | "post" | "reel" | "story" | "sequencia_combinada";
  }[];
  countsTowardQuota: boolean;
}

export interface ManualWizardAnswers {
  periodo: ManualPeriodoAnswers;
  quotas: {
    posts: number;
    carousels: number;
    reels: number;
    stories: number;
    storiesMode: "individual" | "sequence";
    storiesPerSequence?: number;
    postsPerWeek?: number;
    source: "contract" | "manual";
    manuallyAdjusted: boolean;
  };
  objetivosPilares: ManualObjetivosPilaresAnswers;
  temas: ManualTemasAnswers;
  datasSazonais: ManualDatasSazonaisAnswers;
  distribuicao: ManualDistribuicaoAnswers;
}

export interface DistributionShortfall {
  format: EditorialPlanItemFormat;
  needed: number;
  scheduled: number;
}

export type ConflictRelaxationOption =
  | "allow_multiple_per_day"
  | "reduce_interval"
  | "allow_weekends"
  | "extend_period"
  | "review_quantities"
  | "cancelar";

export const CONFLICT_OPTION_LABELS: Record<ConflictRelaxationOption, string> =
  {
    allow_multiple_per_day: "Permitir mais de uma publicação no mesmo dia",
    reduce_interval: "Reduzir o intervalo mínimo",
    allow_weekends: "Permitir finais de semana",
    extend_period: "Ampliar o período",
    review_quantities: "Revisar quantidades",
    cancelar: "Cancelar",
  };

export interface DistributionConflict {
  message: string;
  shortfalls: DistributionShortfall[];
  suggestions: ConflictRelaxationOption[];
}
