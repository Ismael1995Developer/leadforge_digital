/**
 * Fetch do navegador para a conta do Telegram (Configurações). Fala com
 * `/api/painel/canais/telegram/*` (Nest), nunca com o gateway.
 */

import type { TgAccountList, TgAccountState, TgLogoutResult } from "./types";

export class TelegramApiError extends Error {
  retryAfterSeconds?: number;
  constructor(
    message: string,
    public code?: string,
    public status?: number,
  ) {
    super(message);
    this.name = "TelegramApiError";
  }
}

async function toJson<T>(res: Response): Promise<T> {
  if (!res.ok) {
    let body: {
      error?: string;
      errorCode?: string;
      retryAfterSeconds?: number;
    } = {};
    try {
      body = (await res.json()) as typeof body;
    } catch {
      /* corpo não-JSON */
    }
    const error = new TelegramApiError(
      body.error || `Erro ${res.status}`,
      body.errorCode,
      res.status,
    );
    if (body.retryAfterSeconds)
      error.retryAfterSeconds = body.retryAfterSeconds;
    throw error;
  }
  return (await res.json()) as T;
}

const BASE = "/api/painel/canais/telegram";

export const telegramStreamUrl = (account: string) =>
  `${BASE}/${encodeURIComponent(account)}/stream`;

export async function fetchTelegramAccounts(): Promise<TgAccountList> {
  return toJson<TgAccountList>(await fetch(BASE, { cache: "no-store" }));
}

export async function connectTelegram(
  account: string,
): Promise<TgAccountState> {
  const data = await toJson<{ state: TgAccountState }>(
    await fetch(`${BASE}/${encodeURIComponent(account)}/connect`, {
      method: "POST",
    }),
  );
  return data.state;
}

export async function submitTelegramPassword(
  account: string,
  password: string,
): Promise<TgAccountState> {
  const data = await toJson<{ state: TgAccountState }>(
    await fetch(`${BASE}/${encodeURIComponent(account)}/password`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ password }),
    }),
  );
  return data.state;
}

export async function logoutTelegram(account: string): Promise<TgLogoutResult> {
  return toJson<TgLogoutResult>(
    await fetch(`${BASE}/${encodeURIComponent(account)}/logout`, {
      method: "POST",
    }),
  );
}

export interface TgConversationSummary {
  peerId: string;
  name: string;
  handle: string | null;
  preview: string;
  lastMessageAt: string | null;
  unreadCount: number;
}

export interface TgInboxMessage {
  id: string;
  externalId: string;
  direction: "INBOUND" | "OUTBOUND";
  text: string;
  sentAt: string;
  senderName: string | null;
  deliveryStatus: string;
}

export const telegramLiveUrl = (account: string) =>
  `${BASE}/${encodeURIComponent(account)}/live`;

export async function fetchTelegramAttendance(
  account: string,
): Promise<{ connected: boolean }> {
  return toJson(
    await fetch(`${BASE}/${encodeURIComponent(account)}/attendance`, {
      cache: "no-store",
    }),
  );
}

export async function fetchTelegramConversations(account: string): Promise<{
  connected: boolean;
  conversations: TgConversationSummary[];
}> {
  return toJson(
    await fetch(`${BASE}/${encodeURIComponent(account)}/conversations`, {
      cache: "no-store",
    }),
  );
}

export async function fetchTelegramMessages(
  account: string,
  peerId: string,
  cursor?: string,
): Promise<{ messages: TgInboxMessage[]; nextCursor: string | null }> {
  const query = cursor ? `?cursor=${encodeURIComponent(cursor)}` : "";
  return toJson(
    await fetch(
      `${BASE}/${encodeURIComponent(account)}/conversations/${encodeURIComponent(peerId)}/messages${query}`,
      { cache: "no-store" },
    ),
  );
}

export async function sendTelegramMessage(
  account: string,
  peerId: string,
  text: string,
  idempotencyKey: string,
): Promise<TgInboxMessage> {
  const data = await toJson<{ message: TgInboxMessage }>(
    await fetch(
      `${BASE}/${encodeURIComponent(account)}/conversations/${encodeURIComponent(peerId)}/messages`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ text, idempotencyKey }),
      },
    ),
  );
  return data.message;
}
