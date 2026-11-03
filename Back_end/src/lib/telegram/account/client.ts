/**
 * Fetch do navegador para a conta do Telegram (Configurações). Fala com
 * `/api/painel/canais/telegram/*` (Nest), nunca com o gateway.
 */

import type { TgAccountList, TgAccountState, TgLogoutResult } from "./types";

export class TelegramApiError extends Error {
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
    let body: { error?: string; errorCode?: string } = {};
    try {
      body = (await res.json()) as typeof body;
    } catch {
      /* corpo não-JSON */
    }
    throw new TelegramApiError(
      body.error || `Erro ${res.status}`,
      body.errorCode,
      res.status,
    );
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
