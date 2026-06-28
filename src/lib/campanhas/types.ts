/**
 * Tipos do módulo de Gestão de Tráfego / Campanhas.
 * Decimais viram number e datas viram ISO/string para a UI.
 */

import type { AdPlatform } from "./constants";

export type { AdPlatform };

/** Métricas cruas de um dia (ou somatório). */
export interface AdMetrics {
  spend: number;
  impressions: number;
  clicks: number;
  visits: number;
  carts: number;
  conversions: number;
  conversionValue: number;
}

/** KPIs derivados das métricas. */
export interface AdKpis {
  cpc: number | null; // custo por clique
  cpm: number | null; // custo por mil impressões
  ctr: number | null; // taxa de cliques (%)
  cpa: number | null; // custo por conversão
  roas: number | null; // retorno sobre investimento
  ticket: number | null; // ticket médio (valor/conversão)
  convRate: number | null; // taxa de conversão (%)
}

/** Lançamento diário (uma data) de uma campanha. */
export interface AdDailyEntryDTO extends AdMetrics {
  id: string;
  campaignId: string;
  date: string; // ISO yyyy-mm-dd
  day: number; // dia do mês (1..31)
}

/** Campanha serializada para a UI. */
export interface AdCampaignDTO {
  id: string;
  clientId: string;
  clientName: string | null;
  platform: AdPlatform;
  name: string;
  campaignType: string | null;
  objective: string | null;
  funnelStage: string | null;
  kpiPrincipal: string | null;
  dailyBudget: number | null;
  periodYear: number;
  periodMonth: number;
  startDate: string | null;
  endDate: string | null;
  active: boolean;
  notes: string | null;
  position: number;
  createdAt: string;
  updatedAt: string;
  /** Somatório das métricas do mês (preenchido nas listagens). */
  totals?: AdMetrics;
  /** KPIs derivados (preenchidos nas listagens). */
  kpis?: AdKpis;
  /** % da verba diária usada no mês. */
  budgetUsedPct?: number | null;
}

/** Orçamento mensal do cliente (Visão Geral). */
export interface AdBudgetDTO {
  id: string | null;
  clientId: string;
  periodYear: number;
  periodMonth: number;
  totalBudget: number;
  facebookBudget: number;
  googleBudget: number;
  notes: string | null;
}

/** Grade do diário de uma campanha (mês inteiro). */
export interface AdDiarioDTO {
  campaign: AdCampaignDTO;
  days: AdDailyEntryDTO[]; // um item por dia do mês (zerado se não lançado)
  totals: AdMetrics;
  kpis: AdKpis;
}

/** Bloco por plataforma na visão geral. */
export interface AdPlatformSummary {
  platform: AdPlatform;
  budget: number; // orçamento alocado p/ a plataforma
  campaigns: number;
  totals: AdMetrics;
  kpis: AdKpis;
}

/** Visão geral do mês: orçamento + totais + por plataforma + campanhas. */
export interface AdResumoDTO {
  clientId: string;
  periodYear: number;
  periodMonth: number;
  budget: AdBudgetDTO;
  totals: AdMetrics;
  kpis: AdKpis;
  platforms: AdPlatformSummary[];
  campaigns: AdCampaignDTO[];
  /** Quanto da verba total ainda não foi gasto. */
  remainingBudget: number;
  budgetUsedPct: number | null;
}

export interface AdCampaignFilters {
  clientId: string;
  periodYear: number;
  periodMonth: number;
  platform?: AdPlatform;
}
