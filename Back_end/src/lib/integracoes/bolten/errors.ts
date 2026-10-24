/**
 * Erros tipados do adapter Bolten. A mensagem é sempre um texto FIXO por
 * código: nunca interpola resposta da Bolten, header, chave ou id — o erro
 * pode subir até a tela e até o log.
 *
 * O adapter não repete chamada sozinho. Ele devolve o veredito (`retryable`
 * e `retryAfterSeconds`) e quem agenda a nova tentativa é o executor que
 * vier depois (cron). Repetir dentro da requisição prenderia a rota por
 * 30 s ou mais, que é o primeiro degrau da política existente.
 *
 * A doc só documenta 400, 401, 403 e 422. 404, 409, 429 e 5xx são tratados
 * aqui pelo significado HTTP, sem supor o corpo que a Bolten mandaria.
 */

import {
  computeRetryDelaySeconds,
  isRetryableHttpError,
} from "@backend/lib/social-publications/retry-policy";

export type BoltenErrorCode =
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

const MESSAGES: Record<BoltenErrorCode, string> = {
  CONFIG_ERROR:
    "Integração Bolten desabilitada: configure BOLTEN_API_KEY no servidor.",
  AUTH_ERROR: "A Bolten recusou a credencial.",
  FORBIDDEN: "A credencial Bolten não tem acesso a este recurso.",
  VALIDATION_ERROR: "A requisição à Bolten tem parâmetro inválido.",
  RATE_LIMIT: "Limite de requisições da Bolten atingido.",
  NOT_FOUND: "Recurso não encontrado na Bolten.",
  REMOTE_ERROR: "A Bolten respondeu com erro.",
  TIMEOUT: "A Bolten não respondeu no tempo limite.",
  NETWORK_ERROR: "Não foi possível alcançar a Bolten.",
  INVALID_RESPONSE: "A Bolten respondeu em um formato inesperado.",
  OUTCOME_UNKNOWN:
    "Não é possível saber se a Bolten aplicou a operação; conferir antes de repetir.",
};

export class BoltenError extends Error {
  readonly code: BoltenErrorCode;
  readonly httpStatus?: number;
  readonly retryable: boolean;
  /** Espera sugerida antes de repetir; `null` quando não se repete. */
  readonly retryAfterSeconds: number | null;
  /** `code` do `ApiError` da Bolten, já filtrado para caracteres seguros. */
  readonly boltenErrorCode?: string;

  constructor(init: {
    code: BoltenErrorCode;
    httpStatus?: number;
    retryable?: boolean;
    retryAfterSeconds?: number | null;
    boltenErrorCode?: string;
    message?: string;
  }) {
    super(init.message ?? MESSAGES[init.code]);
    this.name = "BoltenError";
    this.code = init.code;
    this.httpStatus = init.httpStatus;
    this.retryable = init.retryable ?? false;
    this.retryAfterSeconds = this.retryable
      ? (init.retryAfterSeconds ?? null)
      : null;
    this.boltenErrorCode = init.boltenErrorCode;
  }
}

/** O que deu errado na chamada, antes de virar código. */
export type BoltenFailure =
  | { kind: "http"; status: number }
  | { kind: "timeout" }
  | { kind: "network" };

/**
 * Hoje só há leitura. `write` existe para a regra ficar escrita num lugar só
 * quando vier escrita: numa escrita, 5xx, timeout e erro de rede não dizem se
 * a Bolten gravou — é `OUTCOME_UNKNOWN`, e repetir pode duplicar (mesma regra
 * da Postiz).
 */
export type BoltenOperation = "read" | "write";

export function classifyBoltenFailure(
  failure: BoltenFailure,
  operation: BoltenOperation = "read",
): { code: BoltenErrorCode; retryable: boolean } {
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
  // 3xx (redirect recusado), 409 e demais 4xx não documentados: resposta
  // inesperada que repetir não resolve.
  return { code: "REMOTE_ERROR", retryable: false };
}

/** Teto da espera aceita de um `Retry-After` — o mesmo da política existente. */
export const BOLTEN_MAX_RETRY_AFTER_SECONDS = 3600;

/**
 * Data HTTP no formato padrão (`Wed, 21 Oct 2026 07:28:00 GMT`). Exigido
 * antes do `Date.parse`, que no V8 aceita até `"1.5"` como data.
 */
const HTTP_DATE_PATTERN =
  /^[A-Za-z]{3}, \d{2} [A-Za-z]{3} \d{4} \d{2}:\d{2}:\d{2} GMT$/;

/**
 * `Retry-After` em segundos (`"30"`) ou data HTTP. A Bolten não documenta o
 * header; quando vier, ele manda. Valor inválido ou ausente → `null`.
 */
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
  return Math.min(Math.max(seconds, 0), BOLTEN_MAX_RETRY_AFTER_SECONDS);
}

/**
 * Espera antes de repetir: o `Retry-After` quando houver; senão o backoff de
 * `retry-policy.ts` (30 s, 60 s, 120 s… teto de 1 h). `attempt` conta a
 * tentativa que acabou de falhar.
 */
export function boltenRetryDelaySeconds(
  retryAfterHeader: string | null | undefined,
  nowMs: number,
  attempt = 1,
): number {
  return (
    parseRetryAfterSeconds(retryAfterHeader, nowMs) ??
    computeRetryDelaySeconds(attempt)
  );
}
