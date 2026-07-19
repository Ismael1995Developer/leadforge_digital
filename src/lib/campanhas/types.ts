/**
 * Tipos do módulo de Gestão de Tráfego / Campanhas.
 * Decimais viram number e datas viram ISO/string para a UI.
 */

import type { AdPlatform } from "./constants";
import type { CampaignLifecycle } from "@prisma/client";

export type { AdPlatform, CampaignLifecycle };

/** Rótulos PT-BR do ciclo de vida da campanha (automação). */
export const CAMPAIGN_LIFECYCLE_LABELS: Record<CampaignLifecycle, string> = {
  DRAFT: "Rascunho",
  PENDING_APPROVAL: "Aguardando aprovação",
  ACTIVE: "Ativa",
  PAUSED: "Pausada",
  ARCHIVED: "Encerrada",
};

/** Métricas cruas de um dia (ou somatório). */
export interface AdMetrics {
  spend: number; // Investimento em Ads
  impressions: number;
  clicks: number;
  visits: number;
  carts: number;
  conversions: number;
  conversionValue: number; // Receita de Vendas com Ads
  costOfSales: number; // Custo de Vendas (CPV)
}

/** KPIs derivados das métricas. */
export interface AdKpis {
  cpc: number | null; // custo por clique
  cpm: number | null; // custo por mil impressões
  ctr: number | null; // taxa de cliques (%)
  cpa: number | null; // custo por conversão
  roas: number | null; // retorno sobre investimento (Receita / Investimento)
  ticket: number | null; // ticket médio (valor/conversão)
  convRate: number | null; // taxa de conversão (%)
  resultado: number; // Receita − Investimento − Custo de Vendas
  margem: number | null; // Resultado / Receita (%)
  roi: number | null; // Resultado / Investimento (%)
}

/** Avaliação de um KPI frente às metas (semáforo). */
export type KpiRating = "otimo" | "bom" | "ruim";

/** Avaliação dos KPIs comparados às metas do cliente. */
export interface AdKpiRatings {
  ctr: KpiRating | null;
  cpc: KpiRating | null;
  cpm: KpiRating | null;
  cpa: KpiRating | null;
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
  audienceGroup: string | null;
  kpiPrincipal: string | null;
  dailyBudget: number | null;
  periodYear: number;
  periodMonth: number;
  startDate: string | null;
  endDate: string | null;
  active: boolean;
  notes: string | null;
  position: number;
  /** Ciclo da automação (null = campanha manual do controle diário). */
  lifecycle: CampaignLifecycle | null;
  externalId: string | null;
  approvedAt: string | null;
  lifecycleError: string | null;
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

/** Metas de performance do cliente (semáforo da planilha). */
export interface AdGoalsDTO {
  clientId: string;
  ctrBom: number; // CTR (%) — a partir daqui é "Bom"
  ctrOtimo: number; // CTR (%) — a partir daqui é "Ótimo"
  cpcBom: number; // CPC (R$) — até aqui ainda é "Bom"
  cpcOtimo: number; // CPC (R$) — até aqui é "Ótimo"
  cpmBom: number;
  cpmOtimo: number;
  cpaBom: number;
  cpaOtimo: number;
  notes: string | null;
}

/** Linha de um recorte (por plataforma, grupo, tipo…). */
export interface AdBreakdownRow {
  key: string;
  label: string;
  campaigns: number;
  totals: AdMetrics;
  kpis: AdKpis;
}

/** Ponto da evolução diária (somatório de todas as campanhas no dia). */
export interface AdDayPoint {
  day: number;
  date: string;
  spend: number;
  conversionValue: number;
  conversions: number;
}

/** Panorama completo do mês — base do Dashboard de Tráfego e do Relatório. */
export interface AdDashboardDTO {
  clientId: string;
  clientName: string | null;
  periodYear: number;
  periodMonth: number;
  budget: AdBudgetDTO;
  goals: AdGoalsDTO;
  totals: AdMetrics;
  kpis: AdKpis;
  ratings: AdKpiRatings;
  byPlatform: AdBreakdownRow[];
  byGroup: AdBreakdownRow[];
  byType: AdBreakdownRow[];
  byDay: AdDayPoint[];
  campaignCount: number;
  remainingBudget: number;
  budgetUsedPct: number | null;
}
