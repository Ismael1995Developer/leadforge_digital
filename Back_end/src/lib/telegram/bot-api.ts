/**
 * Cliente mínimo da Telegram Bot API — `fetch` e nada mais, sem biblioteca.
 * Os métodos usados (`sendMessage`, `setWebhook`, `getWebhookInfo`,
 * `deleteWebhook`) são poucos e estáveis; uma dependência de bot traria um
 * framework inteiro para quatro chamadas.
 *
 * Contrato (core.telegram.org/bots/api): POST JSON em
 * `https://api.telegram.org/bot<token>/<método>`; a resposta sempre traz
 * `ok`, e com `ok: false` vêm `error_code`, `description` e, no limite de
 * taxa, `parameters.retry_after`.
 *
 * Nunca lança: devolve `{ ok: false, error }`. Quem chama decide — a resposta
 * ao usuário no Telegram é efeito secundário, e falhar nela nunca desfaz o
 * vínculo já gravado.
 *
 * O TOKEN fica só na URL da chamada. Nenhum caminho daqui registra a URL, e o
 * erro de rede é trocado por um texto fixo: a mensagem crua de um erro de
 * `fetch` pode carregar a URL — e a URL tem o token.
 *
 * Trava de teste: num processo do Vitest, a chamada real (sem `fetchImpl`
 * injetado) é recusada antes de abrir conexão, e a tentativa fica registrada
 * para o setup reprovar o teste. Mesmo raciocínio da trava de SMTP
 * (`lib/email/smtp-guard.ts`): mock é conveniência; a proteção mora aqui.
 */

import { isTestRuntime } from "@backend/lib/email/smtp-guard";

export const TELEGRAM_API_HOST = "api.telegram.org";
const REQUEST_TIMEOUT_MS = 10_000;
const MAX_ERROR_LENGTH = 200;

export type TelegramFetch = (
  url: string,
  init: RequestInit,
) => Promise<Response>;

export type TelegramCallResult<T> =
  | { ok: true; result: T }
  | {
      ok: false;
      error: string;
      errorCode?: number;
      /** Segundos até poder tentar de novo, quando o Telegram limita a taxa. */
      retryAfter?: number;
    };

export interface TelegramCallOptions {
  /** Ausente = `TELEGRAM_BOT_TOKEN`. */
  token?: string | null;
  /** Transporte injetado — o único caminho de rede aceito num teste. */
  fetchImpl?: TelegramFetch;
  timeoutMs?: number;
}

/** Registro das chamadas barradas pela trava, compartilhado com o setup. */
export const TELEGRAM_GUARD_ATTEMPTS = Symbol.for(
  "leadforge.telegram-guard.attempts",
);

type GuardStore = { [TELEGRAM_GUARD_ATTEMPTS]?: string[] };

function recordGuardAttempt(method: string): void {
  const g = globalThis as GuardStore;
  (g[TELEGRAM_GUARD_ATTEMPTS] ??= []).push(method);
}

/** Devolve e ESVAZIA o registro de chamadas barradas (só o nome do método). */
export function takeTelegramGuardAttempts(): string[] {
  const g = globalThis as GuardStore;
  const attempts = g[TELEGRAM_GUARD_ATTEMPTS] ?? [];
  g[TELEGRAM_GUARD_ATTEMPTS] = [];
  return attempts;
}

export function telegramBotToken(env = process.env): string | null {
  const token = env.TELEGRAM_BOT_TOKEN?.trim();
  return token ? token : null;
}

function shortText(value: unknown): string | null {
  return typeof value === "string" && value.trim()
    ? value.trim().slice(0, MAX_ERROR_LENGTH)
    : null;
}

export async function callTelegram<T>(
  method: string,
  payload: Record<string, unknown>,
  opts: TelegramCallOptions = {},
): Promise<TelegramCallResult<T>> {
  // A trava vem ANTES do token: um teste que chegou à chamada real fica
  // registrado mesmo sem token no ambiente.
  if (!opts.fetchImpl && isTestRuntime()) {
    recordGuardAttempt(method);
    return {
      ok: false,
      error: `Chamada real à Bot API (${method}) bloqueada em teste. Injete fetchImpl.`,
    };
  }
  const token = opts.token === undefined ? telegramBotToken() : opts.token;
  if (!token) {
    return { ok: false, error: "TELEGRAM_BOT_TOKEN não configurado." };
  }

  const doFetch: TelegramFetch = opts.fetchImpl ?? fetch;
  const controller = new AbortController();
  const timer = setTimeout(
    () => controller.abort(),
    opts.timeoutMs ?? REQUEST_TIMEOUT_MS,
  );
  try {
    const res = await doFetch(
      `https://${TELEGRAM_API_HOST}/bot${token}/${method}`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(payload),
        signal: controller.signal,
      },
    );
    const body = (await res.json().catch(() => null)) as {
      ok?: unknown;
      result?: unknown;
      error_code?: unknown;
      description?: unknown;
      parameters?: { retry_after?: unknown };
    } | null;
    if (body?.ok === true) return { ok: true, result: body.result as T };
    const retryAfter = body?.parameters?.retry_after;
    return {
      ok: false,
      error: shortText(body?.description) ?? `HTTP ${res.status}`,
      errorCode:
        typeof body?.error_code === "number" ? body.error_code : res.status,
      ...(typeof retryAfter === "number" ? { retryAfter } : {}),
    };
  } catch {
    return {
      ok: false,
      error: controller.signal.aborted
        ? "Tempo esgotado ao falar com a Bot API."
        : "Falha de rede ao falar com a Bot API.",
    };
  } finally {
    clearTimeout(timer);
  }
}

/** Mensagem de texto simples. O texto é cortado no teto do Telegram (4096). */
export function sendTelegramMessage(
  chatId: string,
  text: string,
  opts?: TelegramCallOptions,
): Promise<TelegramCallResult<unknown>> {
  return callTelegram(
    "sendMessage",
    { chat_id: chatId, text: text.slice(0, 4096) },
    opts,
  );
}

/**
 * Registra o webhook. `allowed_updates: ["message"]`: o vínculo só lê
 * mensagens, e pedir menos é receber menos update para ignorar.
 */
export function setTelegramWebhook(
  url: string,
  secretToken: string,
  opts?: TelegramCallOptions & { dropPendingUpdates?: boolean },
): Promise<TelegramCallResult<boolean>> {
  return callTelegram(
    "setWebhook",
    {
      url,
      secret_token: secretToken,
      allowed_updates: ["message"],
      drop_pending_updates: opts?.dropPendingUpdates ?? false,
    },
    opts,
  );
}

export interface TelegramWebhookInfo {
  url: string;
  pending_update_count: number;
  last_error_date?: number;
  last_error_message?: string;
  max_connections?: number;
  allowed_updates?: string[];
}

export function getTelegramWebhookInfo(
  opts?: TelegramCallOptions,
): Promise<TelegramCallResult<TelegramWebhookInfo>> {
  return callTelegram("getWebhookInfo", {}, opts);
}

export function deleteTelegramWebhook(
  opts?: TelegramCallOptions,
): Promise<TelegramCallResult<boolean>> {
  return callTelegram("deleteWebhook", {}, opts);
}
