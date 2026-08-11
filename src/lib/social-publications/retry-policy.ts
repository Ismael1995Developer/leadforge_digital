/**
 * Política de retry da publicação social — só erros temporários (429, timeout,
 * 5xx de gateway) são retentados automaticamente pelo claim-due. Erros
 * permanentes (permissão, mídia inválida, conta desconectada) exigem correção
 * manual (botão "Retry" na aba Publicações). Funções puras, sem I/O.
 */

const RETRYABLE_HTTP_STATUS = new Set([429, 500, 502, 503, 504]);

export function isRetryableHttpError(input: {
  httpStatus?: number | null;
  timedOut?: boolean;
}): boolean {
  if (input.timedOut) return true;
  if (input.httpStatus == null) return false;
  return RETRYABLE_HTTP_STATUS.has(input.httpStatus);
}

const BASE_DELAY_SECONDS = 30;
const MAX_DELAY_SECONDS = 3600;

/** Backoff exponencial (30s, 60s, 120s...), com teto de 1h. `attempts` já inclui a tentativa que acabou de falhar. */
export function computeRetryDelaySeconds(attempts: number): number {
  const exponent = Math.max(0, attempts - 1);
  const delay = BASE_DELAY_SECONDS * 2 ** exponent;
  return Math.min(delay, MAX_DELAY_SECONDS);
}
