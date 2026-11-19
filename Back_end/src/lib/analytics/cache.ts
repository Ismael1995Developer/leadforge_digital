/**
 * Cache TTL em memória do processo pras consultas de analytics — evita
 * bater na API do Umami dezenas de vezes por render (dashboard pede
 * summary + série + 5-6 breakdowns de uma vez; sem cache isso vira 7+
 * requests HTTP a cada F5). O mecanismo foi promovido para
 * `lib/shared/ttl-cache.ts` (Feature-045.13); aqui ficam o TTL do analytics e
 * os nomes de sempre. Não sobrevive a reinício do processo nem é
 * compartilhado entre instâncias — aceitável pro volume esperado (ver
 * `docs/architecture/umami-analytics.md`, seção Cache).
 */
import { clearTtlCache } from "@backend/lib/shared/ttl-cache";

export { withCache } from "@backend/lib/shared/ttl-cache";

export const ANALYTICS_CACHE_TTL_MS = 5 * 60 * 1000; // 5min

/** Só para testes — a produção nunca precisa invalidar manualmente (TTL
 *  curto o suficiente pra dado de analytics, que não é tempo-real). */
export function clearAnalyticsCache(): void {
  clearTtlCache();
}
