/**
 * Ritmo da consulta do pagamento pendente (Bug-030). Antes eram 8 consultas a
 * cada 4 s: com várias abas ou "Já paguei" repetido, o limite de 20/min do
 * servidor devolvia 429 e a tela insistia. Agora: 5 s, crescendo 1,5× até
 * 30 s, parando aos 10 min; um 429 espera o `Retry-After` do servidor.
 */

export const POLL_FIRST_MS = 5_000;
export const POLL_MAX_MS = 30_000;
export const POLL_STOP_AFTER_MS = 10 * 60_000;
const POLL_FACTOR = 1.5;

/**
 * Espera até a próxima consulta, ou `null` para parar.
 * `elapsedMs`: tempo desde o início da espera pelo pagamento.
 */
export function nextPollDelay(input: {
  previousMs: number | null;
  elapsedMs: number;
  retryAfterSeconds?: number | null;
}): number | null {
  if (input.elapsedMs >= POLL_STOP_AFTER_MS) return null;
  const base =
    input.previousMs === null
      ? POLL_FIRST_MS
      : Math.min(POLL_MAX_MS, Math.round(input.previousMs * POLL_FACTOR));
  const retryAfterMs =
    input.retryAfterSeconds && input.retryAfterSeconds > 0
      ? input.retryAfterSeconds * 1000
      : 0;
  return Math.max(base, retryAfterMs);
}

/** `Retry-After` em segundos (só o formato numérico; data é ignorada). */
export function parseRetryAfter(value: string | null): number | null {
  if (!value) return null;
  const seconds = Number(value);
  return Number.isFinite(seconds) && seconds > 0 ? seconds : null;
}
