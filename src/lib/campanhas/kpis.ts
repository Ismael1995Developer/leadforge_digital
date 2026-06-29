/**
 * Cálculo de KPIs de mídia paga a partir das métricas.
 * Todos os divisores são protegidos (retornam null quando não fazem sentido).
 */

import type {
  AdMetrics,
  AdKpis,
  AdGoalsDTO,
  AdKpiRatings,
  KpiRating,
} from "./types";

export const ZERO_METRICS: AdMetrics = {
  spend: 0,
  impressions: 0,
  clicks: 0,
  visits: 0,
  carts: 0,
  conversions: 0,
  conversionValue: 0,
  costOfSales: 0,
};

export function sumMetrics(items: AdMetrics[]): AdMetrics {
  return items.reduce<AdMetrics>(
    (acc, m) => ({
      spend: acc.spend + m.spend,
      impressions: acc.impressions + m.impressions,
      clicks: acc.clicks + m.clicks,
      visits: acc.visits + m.visits,
      carts: acc.carts + m.carts,
      conversions: acc.conversions + m.conversions,
      conversionValue: acc.conversionValue + m.conversionValue,
      costOfSales: acc.costOfSales + m.costOfSales,
    }),
    { ...ZERO_METRICS },
  );
}

function div(a: number, b: number): number | null {
  return b > 0 ? a / b : null;
}

/**
 * Deriva os KPIs. Inclui os indicadores financeiros da planilha:
 * Resultado = Receita − Investimento − Custo de Vendas; Margem e ROI.
 */
export function computeKpis(m: AdMetrics): AdKpis {
  const resultado = m.conversionValue - m.spend - m.costOfSales;
  return {
    cpc: div(m.spend, m.clicks),
    cpm: m.impressions > 0 ? (m.spend / m.impressions) * 1000 : null,
    ctr: m.impressions > 0 ? (m.clicks / m.impressions) * 100 : null,
    cpa: div(m.spend, m.conversions),
    roas: div(m.conversionValue, m.spend),
    ticket: div(m.conversionValue, m.conversions),
    convRate: m.clicks > 0 ? (m.conversions / m.clicks) * 100 : null,
    resultado,
    margem:
      m.conversionValue > 0 ? (resultado / m.conversionValue) * 100 : null,
    roi: m.spend > 0 ? (resultado / m.spend) * 100 : null,
  };
}

/**
 * Avalia um valor frente a duas faixas de meta (semáforo).
 * `higherBetter`: true p/ CTR (maior é melhor); false p/ CPC/CPM/CPA.
 * Retorna null quando as metas não foram definidas (ambas em zero).
 */
function rateValue(
  v: number | null,
  bom: number,
  otimo: number,
  higherBetter: boolean,
): KpiRating | null {
  if (v == null) return null;
  if (bom <= 0 && otimo <= 0) return null;
  if (higherBetter) {
    if (otimo > 0 && v >= otimo) return "otimo";
    if (bom > 0 && v >= bom) return "bom";
    return "ruim";
  }
  if (otimo > 0 && v <= otimo) return "otimo";
  if (bom > 0 && v <= bom) return "bom";
  return "ruim";
}

/** Compara os KPIs com as metas do cliente (semáforo Ruim/Bom/Ótimo). */
export function rateKpis(
  kpis: AdKpis,
  goals: AdGoalsDTO | null | undefined,
): AdKpiRatings {
  if (!goals) return { ctr: null, cpc: null, cpm: null, cpa: null };
  return {
    ctr: rateValue(kpis.ctr, goals.ctrBom, goals.ctrOtimo, true),
    cpc: rateValue(kpis.cpc, goals.cpcBom, goals.cpcOtimo, false),
    cpm: rateValue(kpis.cpm, goals.cpmBom, goals.cpmOtimo, false),
    cpa: rateValue(kpis.cpa, goals.cpaBom, goals.cpaOtimo, false),
  };
}
