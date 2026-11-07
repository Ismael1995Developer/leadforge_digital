/**
 * Rate limiter em memória (por processo). Cadastro, login, recuperação e
 * reenvio usam o contador no Postgres (`rate-limit-store.ts`). Os demais
 * chamadores continuam aqui. Janela por chave (ex.: "login:email").
 */

interface Bucket {
  count: number;
  resetAt: number;
}

const buckets = new Map<string, Bucket>();

// Janela vencida só era trocada quando a MESMA chave voltava — chave que
// nunca mais aparecia (um IP ou e-mail visto uma vez) ficava no Map para
// sempre. Passando deste tamanho, descarta as vencidas, no máximo 1x/minuto.
const SWEEP_MIN_SIZE = 5_000;
const SWEEP_INTERVAL_MS = 60_000;
let lastSweepAt = 0;

function sweepExpired(now: number): void {
  if (buckets.size < SWEEP_MIN_SIZE || now - lastSweepAt < SWEEP_INTERVAL_MS) {
    return;
  }
  lastSweepAt = now;
  for (const [key, b] of buckets) {
    if (now > b.resetAt) buckets.delete(key);
  }
}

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
    sweepExpired(now);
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

/** Quantas chaves o limiter guarda agora (diagnóstico e testes). */
export function rateLimitKeyCount(): number {
  return buckets.size;
}
