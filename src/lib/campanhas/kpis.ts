/**
 * Cálculo de KPIs de mídia paga a partir das métricas.
 * Todos os divisores são protegidos (retornam null quando não fazem sentido).
 */

import type { AdMetrics, AdKpis } from "./types";

export const ZERO_METRICS: AdMetrics = {
  spend: 0,
  impressions: 0,
  clicks: 0,
  visits: 0,
  carts: 0,
  conversions: 0,
  conversionValue: 0,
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
    }),
    { ...ZERO_METRICS },
  );
}

function div(a: number, b: number): number | null {
  return b > 0 ? a / b : null;
}

/** Deriva os KPIs (CPC, CPM, CTR, CPA, ROAS, ticket, taxa de conversão). */
export function computeKpis(m: AdMetrics): AdKpis {
  return {
    cpc: div(m.spend, m.clicks),
    cpm: m.impressions > 0 ? (m.spend / m.impressions) * 1000 : null,
    ctr: m.impressions > 0 ? (m.clicks / m.impressions) * 100 : null,
    cpa: div(m.spend, m.conversions),
    roas: div(m.conversionValue, m.spend),
    ticket: div(m.conversionValue, m.conversions),
    convRate: m.clicks > 0 ? (m.conversions / m.clicks) * 100 : null,
  };
}
