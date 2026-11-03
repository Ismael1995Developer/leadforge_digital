/**
 * Chamadas server-side ao módulo Telegram do gateway (`/telegram/sessions`).
 * Reusa o cliente do gateway do WhatsApp (mesmo processo, mesmo token). Toda
 * chamada leva o tenant: o gateway só mostra a conta ao tenant dono dela.
 *
 * Só para controllers — injeta `WPP_GATEWAY_TOKEN`.
 */

import { gwJson, gwStream } from "@backend/lib/whatsapp/gateway";
import type { TgAccountList, TgAccountState, TgLogoutResult } from "./types";

const enc = encodeURIComponent;

function post<T>(path: string, body: Record<string, unknown>): Promise<T> {
  return gwJson<T>(path, { method: "POST", body: JSON.stringify(body) });
}

export function tgListAccounts(tenantId: string): Promise<TgAccountList> {
  return gwJson<TgAccountList>(`/telegram/sessions?tenant=${enc(tenantId)}`);
}

export function tgStatus(
  tenantId: string,
  account: string,
): Promise<{ state: TgAccountState }> {
  return gwJson(
    `/telegram/sessions/${enc(account)}/status?tenant=${enc(tenantId)}`,
  );
}

export function tgConnect(
  tenantId: string,
  account: string,
): Promise<{ state: TgAccountState }> {
  return post(`/telegram/sessions/${enc(account)}/start`, { tenantId });
}

export function tgSubmitPassword(
  tenantId: string,
  account: string,
  password: string,
): Promise<{ state: TgAccountState }> {
  return post(`/telegram/sessions/${enc(account)}/password`, {
    tenantId,
    password,
  });
}

export function tgLogout(
  tenantId: string,
  account: string,
): Promise<TgLogoutResult> {
  return post(`/telegram/sessions/${enc(account)}/logout`, { tenantId });
}

export function tgEventStream(
  tenantId: string,
  account: string,
  signal?: AbortSignal,
): Promise<Response> {
  return gwStream(
    `/telegram/sessions/${enc(account)}/events?tenant=${enc(tenantId)}`,
    signal,
  );
}
