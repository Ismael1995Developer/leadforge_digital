/**
 * Erros tipados de providers (PR 5A). Mesma taxonomia do adapter Bolten, mas
 * genérica. A mensagem é SEMPRE um texto fixo por código: nunca interpola
 * resposta do provider, header, chave ou id — o erro pode subir até a tela e
 * até o log.
 *
 * Numa ESCRITA, 5xx, timeout e falha de rede não dizem se o provider gravou:
 * é `OUTCOME_UNKNOWN`, e repetir às cegas pode duplicar a conta. O executor
 * nunca repete esse resultado sem resolvê-lo (READ_STATUS ou operador).
 */

import {
  computeRetryDelaySeconds,
  isRetryableHttpError,
} from "@backend/lib/social-publications/retry-policy";

export type ProviderErrorCode =
  | "CONFIG_ERROR"
  | "AUTH_ERROR"
  | "FORBIDDEN"
  | "VALIDATION_ERROR"
  | "RATE_LIMIT"
  | "NOT_FOUND"
  | "REMOTE_ERROR"
  | "TIMEOUT"
  | "NETWORK_ERROR"
  | "INVALID_RESPONSE"
  | "OUTCOME_UNKNOWN";

export const PROVIDER_ERROR_CODES: readonly ProviderErrorCode[] = [
  "CONFIG_ERROR",
  "AUTH_ERROR",
  "FORBIDDEN",
  "VALIDATION_ERROR",
  "RATE_LIMIT",
  "NOT_FOUND",
  "REMOTE_ERROR",
  "TIMEOUT",
  "NETWORK_ERROR",
  "INVALID_RESPONSE",
  "OUTCOME_UNKNOWN",
];

const MESSAGES: Record<ProviderErrorCode, string> = {
  CONFIG_ERROR:
    "Integração do provider desabilitada: falta configuração no servidor.",
  AUTH_ERROR: "O provider recusou a credencial.",
  FORBIDDEN: "A credencial não tem acesso a este recurso do provider.",
  VALIDATION_ERROR: "A requisição ao provider tem parâmetro inválido.",
  RATE_LIMIT: "Limite de requisições do provider atingido.",
  NOT_FOUND: "Recurso não encontrado no provider.",
  REMOTE_ERROR: "O provider respondeu com erro.",
  TIMEOUT: "O provider não respondeu no tempo limite.",
  NETWORK_ERROR: "Não foi possível alcançar o provider.",
  INVALID_RESPONSE: "O provider respondeu em um formato inesperado.",
  OUTCOME_UNKNOWN:
    "Não é possível saber se o provider aplicou a operação; conferir antes de repetir.",
};

export function providerErrorMessage(code: ProviderErrorCode): string {
  return MESSAGES[code];
}

export class ProviderError extends Error {
  readonly code: ProviderErrorCode;
  readonly httpStatus?: number;
  readonly retryable: boolean;
  /** Espera sugerida antes de repetir; `null` quando não se repete. */
  readonly retryAfterSeconds: number | null;

  constructor(init: {
    code: ProviderErrorCode;
    httpStatus?: number;
    retryable?: boolean;
    retryAfterSeconds?: number | null;
  }) {
    super(MESSAGES[init.code]);
    this.name = "ProviderError";
    this.code = init.code;
    this.httpStatus = init.httpStatus;
    this.retryable = init.retryable ?? false;
    this.retryAfterSeconds = this.retryable
      ? (init.retryAfterSeconds ?? null)
      : null;
  }
}

export type ProviderFailure =
  | { kind: "http"; status: number }
  | { kind: "timeout" }
  | { kind: "network" };

export type ProviderCallKind = "read" | "write";

export function classifyProviderFailure(
  failure: ProviderFailure,
  operation: ProviderCallKind = "read",
): { code: ProviderErrorCode; retryable: boolean } {
  const write = operation === "write";
  if (failure.kind === "timeout") {
    return write
      ? { code: "OUTCOME_UNKNOWN", retryable: false }
      : {
          code: "TIMEOUT",
          retryable: isRetryableHttpError({ timedOut: true }),
        };
  }
  if (failure.kind === "network") {
    return write
      ? { code: "OUTCOME_UNKNOWN", retryable: false }
      : { code: "NETWORK_ERROR", retryable: true };
  }
  const status = failure.status;
  if (status === 400 || status === 422) {
    return { code: "VALIDATION_ERROR", retryable: false };
  }
  if (status === 401) return { code: "AUTH_ERROR", retryable: false };
  if (status === 403) return { code: "FORBIDDEN", retryable: false };
  if (status === 404) return { code: "NOT_FOUND", retryable: false };
  // 429 é recusa ANTES de processar — vale repetir até numa escrita.
  if (status === 429) return { code: "RATE_LIMIT", retryable: true };
  if (status >= 500) {
    return write
      ? { code: "OUTCOME_UNKNOWN", retryable: false }
      : {
          code: "REMOTE_ERROR",
          retryable: isRetryableHttpError({ httpStatus: status }),
        };
  }
  return { code: "REMOTE_ERROR", retryable: false };
}

export const PROVIDER_MAX_RETRY_AFTER_SECONDS = 3600;

const HTTP_DATE_PATTERN =
  /^[A-Za-z]{3}, \d{2} [A-Za-z]{3} \d{4} \d{2}:\d{2}:\d{2} GMT$/;

/** `Retry-After` em segundos ou data HTTP; inválido/ausente → `null`. */
export function parseRetryAfterSeconds(
  header: string | null | undefined,
  nowMs: number,
): number | null {
  const value = header?.trim();
  if (!value) return null;
  let seconds: number;
  if (/^\d+$/.test(value)) {
    seconds = Number(value);
  } else if (HTTP_DATE_PATTERN.test(value)) {
    const at = Date.parse(value);
    if (Number.isNaN(at)) return null;
    seconds = Math.ceil((at - nowMs) / 1000);
  } else {
    return null;
  }
  return Math.min(Math.max(seconds, 0), PROVIDER_MAX_RETRY_AFTER_SECONDS);
}

/** Espera antes de repetir: `Retry-After` quando houver; senão o backoff existente. */
export function providerRetryDelaySeconds(
  retryAfterSeconds: number | null,
  attempt: number,
): number {
  return retryAfterSeconds ?? computeRetryDelaySeconds(attempt);
}
