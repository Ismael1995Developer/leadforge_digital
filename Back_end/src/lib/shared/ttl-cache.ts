/**
 * Cache TTL em memória do processo (`Map` + validade), sem dependência nova
 * (sem Redis). Nasceu no analytics (`lib/analytics/cache.ts`, que reexporta
 * daqui) e foi promovido na Feature-045.13 para as leituras públicas do site.
 *
 * Não sobrevive a reinício nem é compartilhado entre processos: serve para
 * poupar consultas repetidas, nunca como fonte de verdade. Use chave com
 * prefixo do domínio (`analytics:…`, `site:…`).
 */

interface Entry<T> {
  value: T;
  expiresAt: number;
}

const store = new Map<string, Entry<unknown>>();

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

/** Limpa tudo, ou só as chaves com o prefixo dado. */
export function clearTtlCache(prefix?: string): void {
  if (!prefix) {
    store.clear();
    return;
  }
  for (const key of store.keys()) {
    if (key.startsWith(prefix)) store.delete(key);
  }
}
