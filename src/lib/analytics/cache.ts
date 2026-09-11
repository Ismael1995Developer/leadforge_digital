/**
 * Cache TTL em memória do processo pras consultas de analytics — evita
 * bater na API do Umami dezenas de vezes por render (dashboard pede
 * summary + série + 5-6 breakdowns de uma vez; sem cache isso vira 7+
 * requests HTTP a cada F5). Deliberadamente simples: `Map` + timestamp, sem
 * dependência nova (sem Redis) — mesmo espírito de "menor alteração que
 * resolve o problema". Não sobrevive a reinício do processo nem é
 * compartilhado entre instâncias — aceitável pro volume esperado (ver
 * `docs/architecture/umami-analytics.md`, seção Cache).
 */

interface Entry<T> {
  value: T;
  expiresAt: number;
}

const store = new Map<string, Entry<unknown>>();

export const ANALYTICS_CACHE_TTL_MS = 5 * 60 * 1000; // 5min

export async function withCache<T>(
  key: string,
  ttlMs: number,
  compute: () => Promise<T>,
): Promise<T> {
  const cached = store.get(key);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.value as T;
  }
  const value = await compute();
  store.set(key, { value, expiresAt: Date.now() + ttlMs });
  return value;
}

/** Só para testes — a produção nunca precisa invalidar manualmente (TTL
 *  curto o suficiente pra dado de analytics, que não é tempo-real). */
export function clearAnalyticsCache(): void {
  store.clear();
}
