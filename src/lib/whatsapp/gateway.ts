/**
 * Client server-side do wpp-gateway. Só deve ser importado por route handlers —
 * injeta o `WPP_GATEWAY_TOKEN` e fala com o serviço na rede interna do Docker.
 * O browser nunca fala direto com o gateway (ver rotas em /api/painel/whatsapp).
 */

import type { WaMessage } from "./types";

const BASE = process.env.WPP_GATEWAY_URL ?? "http://127.0.0.1:8080";
const TOKEN = process.env.WPP_GATEWAY_TOKEN ?? "";

/** Erro carregando o status HTTP do gateway, para repassar ao cliente. */
export class GatewayError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
    this.name = "GatewayError";
  }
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
    });
  } catch {
    throw new GatewayError(502, "Gateway de WhatsApp indisponível.");
  }
  if (!res.ok) {
    let message = `Erro ${res.status} do gateway.`;
    try {
      const body = (await res.json()) as { error?: string };
      if (body?.error) message = body.error;
    } catch {
      /* corpo não-JSON */
    }
    throw new GatewayError(res.status, message);
  }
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
    });
  } catch {
    throw new GatewayError(502, "Gateway de WhatsApp indisponível.");
  }
  if (!res.ok) {
    let message = `Erro ${res.status} do gateway.`;
    try {
      const b = (await res.json()) as { error?: string };
      if (b?.error) message = b.error;
    } catch {
      /* corpo não-JSON */
    }
    throw new GatewayError(res.status, message);
  }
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
    });
  } catch {
    throw new GatewayError(502, "Gateway de WhatsApp indisponível.");
  }
  if (!res.ok) {
    let message = `Erro ${res.status} do gateway.`;
    try {
      const b = (await res.json()) as { error?: string };
      if (b?.error) message = b.error;
    } catch {
      /* corpo não-JSON */
    }
    throw new GatewayError(res.status, message);
  }
  return (await res.json()) as { message: WaMessage };
}
