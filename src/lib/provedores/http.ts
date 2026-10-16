/**
 * HTTP seguro para adapters de provider (PR 5A).
 *
 *  - HTTPS sempre; o HOST é uma constante do adapter (nunca vem de banco,
 *    tela, corpo de requisição ou variável editável pelo admin);
 *  - `redirect: "error"`: o header de autenticação nunca segue para outro host;
 *  - timeout de 10 s por chamada;
 *  - o path é validado ANTES de montar a URL (sem `//`, `..`, `@`, `\`, `?`
 *    no path, controle ou espaço) — o que varia vem em `query`, codificado;
 *  - nunca registra nem devolve corpo, header ou token: o erro é só o código.
 *
 * Não repete sozinho: devolve `retryable`/`retryAfterSeconds` no erro e quem
 * agenda é o executor (cron). Escrita com resultado desconhecido vira
 * `OUTCOME_UNKNOWN`.
 */

import {
  ProviderError,
  classifyProviderFailure,
  parseRetryAfterSeconds,
  type ProviderCallKind,
} from "./errors";

export const PROVIDER_HTTP_TIMEOUT_MS = 10_000;

const HOST_PATTERN =
  /^(?=.{1,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,}$/;
const PATH_PATTERN =
  /^\/[A-Za-z0-9._~!$&'()*+,;=:-]+(\/[A-Za-z0-9._~!$&'()*+,;=:-]+)*$|^\/$/;

export interface ProviderFetchInput {
  /** Host fixo do adapter, sem esquema, porta nem path. */
  host: string;
  /** Caminho absoluto; segmentos dinâmicos já validados pelo adapter. */
  path: string;
  method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  /** `read` ou `write` — decide se falha ambígua é `OUTCOME_UNKNOWN`. */
  operation: ProviderCallKind;
  /** Inclui a autenticação; nunca é logado. */
  headers?: Record<string, string>;
  query?: Record<string, string>;
  body?: unknown;
  /** Só para teste. */
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  now?: () => number;
}

export interface ProviderFetchResult {
  status: number;
  /** JSON já parseado; `undefined` quando a resposta vem sem corpo. */
  json: unknown;
}

export function assertSafeProviderTarget(host: string, path: string): void {
  if (
    !HOST_PATTERN.test(host) ||
    !PATH_PATTERN.test(path) ||
    path.includes("..")
  ) {
    throw new ProviderError({ code: "VALIDATION_ERROR" });
  }
}

export async function providerFetch(
  input: ProviderFetchInput,
): Promise<ProviderFetchResult> {
  assertSafeProviderTarget(input.host, input.path);
  const url = new URL(`https://${input.host}${input.path}`);
  for (const [key, value] of Object.entries(input.query ?? {})) {
    url.searchParams.set(key, value);
  }
  const doFetch = input.fetchImpl ?? fetch;
  const now = input.now ?? Date.now;

  let response: Response;
  try {
    response = await doFetch(url, {
      method: input.method,
      redirect: "error",
      signal: AbortSignal.timeout(input.timeoutMs ?? PROVIDER_HTTP_TIMEOUT_MS),
      headers: {
        Accept: "application/json",
        ...(input.body !== undefined
          ? { "Content-Type": "application/json" }
          : {}),
        ...input.headers,
      },
      body: input.body !== undefined ? JSON.stringify(input.body) : undefined,
    });
  } catch (err) {
    const name = err instanceof Error ? err.name : "";
    const timedOut = name === "TimeoutError" || name === "AbortError";
    const { code, retryable } = classifyProviderFailure(
      timedOut ? { kind: "timeout" } : { kind: "network" },
      input.operation,
    );
    throw new ProviderError({ code, retryable });
  }

  if (response.status < 200 || response.status >= 300) {
    const { code, retryable } = classifyProviderFailure(
      { kind: "http", status: response.status },
      input.operation,
    );
    throw new ProviderError({
      code,
      httpStatus: response.status,
      retryable,
      retryAfterSeconds: parseRetryAfterSeconds(
        response.headers.get("retry-after"),
        now(),
      ),
    });
  }

  const text = await response.text().catch(() => "");
  if (text.trim() === "") return { status: response.status, json: undefined };
  try {
    return { status: response.status, json: JSON.parse(text) as unknown };
  } catch {
    // 2xx com corpo ilegível: numa escrita o provider PODE ter aplicado.
    throw new ProviderError({
      code:
        input.operation === "write" ? "OUTCOME_UNKNOWN" : "INVALID_RESPONSE",
      httpStatus: response.status,
    });
  }
}
