/**
 * Rate limiter simples em memória (por instância). Suficiente para um único
 * container; se virar multi-instância, trocar por Redis. Janela deslizante por
 * chave (ex.: "login:email" ou "reset:ip").
 */

interface Bucket {
  count: number;
  resetAt: number;
}

const buckets = new Map<string, Bucket>();

export interface RateLimitResult {
  ok: boolean;
  retryAfterSeconds: number;
}

/** Conta uma tentativa para `key`. Bloqueia ao exceder `max` por `windowMs`. */
export function rateLimit(
  key: string,
  max: number,
  windowMs: number,
): RateLimitResult {
  const now = Date.now();
  const b = buckets.get(key);

  if (!b || now > b.resetAt) {
    buckets.set(key, { count: 1, resetAt: now + windowMs });
    return { ok: true, retryAfterSeconds: 0 };
  }
  if (b.count >= max) {
    return {
      ok: false,
      retryAfterSeconds: Math.ceil((b.resetAt - now) / 1000),
    };
  }
  b.count += 1;
  return { ok: true, retryAfterSeconds: 0 };
}

/** Zera o contador (ex.: após login bem-sucedido). */
export function resetRateLimit(key: string): void {
  buckets.delete(key);
}

/** Lê o contador atual sem incrementar (0 se ausente/expirado). */
export function peekRateLimit(key: string): number {
  const b = buckets.get(key);
  if (!b || Date.now() > b.resetAt) return 0;
  return b.count;
}
