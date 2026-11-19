/**
 * Client server-side do wpp-gateway. Só deve ser importado por route handlers —
 * injeta o `WPP_GATEWAY_TOKEN` e fala com o serviço na rede interna do Docker.
 * O browser nunca fala direto com o gateway (ver rotas em /api/painel/whatsapp).
 */

import type { SessionState, WaMessage } from "./types";

const BASE = process.env.WPP_GATEWAY_URL ?? "http://127.0.0.1:8080";
const TOKEN = process.env.WPP_GATEWAY_TOKEN ?? "";

/**
 * Erro carregando o status HTTP do gateway, para repassar ao cliente. Guarda
 * também `code`/`retryable`/`state` quando o gateway os envia — é assim que o
 * motivo real (ex.: `WA_CONNECTION_405`) chega até o painel em vez de virar um
 * "Erro 409" genérico.
 */
export class GatewayError extends Error {
  constructor(
    public status: number,
    message: string,
    public code?: string,
    public retryable?: boolean,
    public state?: SessionState,
    public retryAfterSeconds?: number,
  ) {
    super(message);
    this.name = "GatewayError";
  }
}

/** Código do gateway para envio recusado por conta com o envio pausado. */
export const SEND_PAUSED_ERROR_CODE = "SEND_PAUSED";

/** O gateway recusou o envio porque a conta está com o envio pausado. */
export function isSendPausedError(error: unknown): boolean {
  return error instanceof GatewayError && error.code === SEND_PAUSED_ERROR_CODE;
}

/** Corpo de erro padrão do gateway. */
interface GatewayErrorBody {
  error?: string;
  errorCode?: string;
  retryable?: boolean;
  retryAfterSeconds?: number;
  state?: SessionState;
}

/** Constrói o `GatewayError` a partir da resposta não-2xx do gateway. */
async function errorFromResponse(res: Response): Promise<GatewayError> {
  let body: GatewayErrorBody = {};
  try {
    body = (await res.json()) as GatewayErrorBody;
  } catch {
    /* corpo não-JSON */
  }
  const retryAfter = body.retryAfterSeconds;
  return new GatewayError(
    res.status,
    body.error || `Erro ${res.status} do gateway.`,
    body.errorCode,
    body.retryable,
    body.state,
    typeof retryAfter === "number" && retryAfter > 0 ? retryAfter : undefined,
  );
}

/**
 * Feature-045.9: tempo-limite das chamadas ao gateway. Sem ele, um gateway
 * travado prendia a requisição do painel até o proxy cortar. O REST é curto;
 * mídia e voz esperam o gateway subir o arquivo ao WhatsApp. Stream (SSE) e
 * repasse de mídia seguem o sinal de quem chama. Nada é repetido sozinho.
 */
export const GATEWAY_TIMEOUT_MS = 30_000;
export const GATEWAY_MEDIA_TIMEOUT_MS = 120_000;

function isTimeout(err: unknown): boolean {
  const name = err instanceof Error ? err.name : "";
  return name === "TimeoutError" || name === "AbortError";
}

/** Falha de rede ou tempo esgotado, com a mensagem certa para cada caso. */
function unreachable(err: unknown, sending: boolean): GatewayError {
  if (!isTimeout(err)) {
    return new GatewayError(502, "Gateway de WhatsApp indisponível.");
  }
  return new GatewayError(
    504,
    sending
      ? "O WhatsApp demorou a responder. Confira a conversa antes de reenviar: a mensagem pode ter saído."
      : "O gateway de WhatsApp não respondeu a tempo. Tente de novo em instantes.",
  );
}

function withAuth(extra?: HeadersInit, hasBody = false): HeadersInit {
  const headers: Record<string, string> = { "x-gateway-token": TOKEN };
  // Só declara JSON quando há corpo — senão o Fastify recusa um POST vazio (400).
  if (hasBody) headers["content-type"] = "application/json";
  return { ...headers, ...extra };
}

/** Chamada REST tipada. Lança `GatewayError` em falha (rede ou status != 2xx). */
export async function gwJson<T>(path: string, init?: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${BASE}${path}`, {
      ...init,
      headers: withAuth(init?.headers, init?.body != null),
      cache: "no-store",
      signal: init?.signal ?? AbortSignal.timeout(GATEWAY_TIMEOUT_MS),
    });
  } catch (err) {
    const method = (init?.method ?? "GET").toUpperCase();
    throw unreachable(err, method !== "GET" && /\/send$|\/forward$/.test(path));
  }
  if (!res.ok) throw await errorFromResponse(res);
  return (await res.json()) as T;
}

/** Abre o stream SSE do gateway (para o proxy repassar ao browser). */
export function gwStream(
  path: string,
  signal?: AbortSignal,
): Promise<Response> {
  return fetch(`${BASE}${path}`, {
    headers: withAuth({ accept: "text/event-stream" }),
    cache: "no-store",
    signal,
  });
}

/** GET cru (para o proxy de mídia repassar os bytes ao browser). */
export function gwRaw(path: string, signal?: AbortSignal): Promise<Response> {
  return fetch(`${BASE}${path}`, {
    headers: withAuth(),
    cache: "no-store",
    signal,
  });
}

/** Envia um arquivo (bytes crus + metadados nos headers x-wa-*). */
export async function gwSendMedia(
  account: string,
  buffer: Buffer,
  meta: {
    jid: string;
    mimetype: string;
    fileName?: string;
    caption?: string;
    quotedId?: string;
  },
): Promise<{ message: WaMessage }> {
  const headers: Record<string, string> = {
    "x-gateway-token": TOKEN,
    "content-type": "application/octet-stream",
    "x-wa-jid": encodeURIComponent(meta.jid),
    "x-wa-mime": encodeURIComponent(meta.mimetype),
  };
  if (meta.fileName)
    headers["x-wa-filename"] = encodeURIComponent(meta.fileName);
  if (meta.caption) headers["x-wa-caption"] = encodeURIComponent(meta.caption);
  if (meta.quotedId)
    headers["x-wa-quoted-id"] = encodeURIComponent(meta.quotedId);

  let res: Response;
  try {
    res = await fetch(`${BASE}/sessions/${account}/send-media`, {
      method: "POST",
      headers,
      body: new Uint8Array(buffer),
      cache: "no-store",
      signal: AbortSignal.timeout(GATEWAY_MEDIA_TIMEOUT_MS),
    });
  } catch (err) {
    throw unreachable(err, true);
  }
  if (!res.ok) throw await errorFromResponse(res);
  return (await res.json()) as { message: WaMessage };
}

/** Envia uma nota de voz (bytes crus; o gateway transcodifica para ogg/opus). */
export async function gwSendVoice(
  account: string,
  buffer: Buffer,
  jid: string,
  quotedId?: string,
): Promise<{ message: WaMessage }> {
  const headers: Record<string, string> = {
    "x-gateway-token": TOKEN,
    "content-type": "application/octet-stream",
    "x-wa-jid": encodeURIComponent(jid),
  };
  if (quotedId) headers["x-wa-quoted-id"] = encodeURIComponent(quotedId);

  let res: Response;
  try {
    res = await fetch(`${BASE}/sessions/${account}/send-voice`, {
      method: "POST",
      headers,
      body: new Uint8Array(buffer),
      cache: "no-store",
      signal: AbortSignal.timeout(GATEWAY_MEDIA_TIMEOUT_MS),
    });
  } catch (err) {
    throw unreachable(err, true);
  }
  if (!res.ok) throw await errorFromResponse(res);
  return (await res.json()) as { message: WaMessage };
}
