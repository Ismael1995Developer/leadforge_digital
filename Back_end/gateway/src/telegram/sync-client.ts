/**
 * POST do lote ao Nest. Sem URL ou segredo, devolve falha e a fila local
 * guarda a mensagem. O corpo não é logado. `null` pede nova tentativa.
 */

import { env } from "../env";
import { logger } from "../logger";
import type { TelegramDeliveryBatch } from "./delivery-queue";

let warned = false;

function ackedIds(body: unknown): string[] | null {
  if (!body || typeof body !== "object") return null;
  const acked = (body as { ackedIds?: unknown }).ackedIds;
  if (!Array.isArray(acked)) return null;
  return acked.filter((id): id is string => typeof id === "string");
}

export async function postTelegramMessages(
  input: TelegramDeliveryBatch,
  timeoutMs = 10_000,
): Promise<{ ackedIds: string[] } | null> {
  if (input.messages.length === 0) return { ackedIds: [] };
  if (!env.tgSyncWebhookUrl || !env.tgSyncWebhookSecret) {
    if (!warned) {
      warned = true;
      logger.warn(
        "TG_SYNC_WEBHOOK_URL/SECRET ausentes — mensagens do Telegram ficam na fila local",
      );
    }
    return null;
  }
  try {
    const res = await fetch(env.tgSyncWebhookUrl, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-tg-sync-secret": env.tgSyncWebhookSecret,
      },
      body: JSON.stringify({
        tenantId: input.tenantId,
        accountId: input.accountId,
        messages: input.messages.map((message) => ({
          id: message.id,
          peerId: message.peerId,
          out: message.out,
          sentAt: message.sentAt,
          text: message.text,
          ...(message.peerName ? { peerName: message.peerName } : {}),
          ...(message.peerUsername ? { peerUsername: message.peerUsername } : {}),
        })),
      }),
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) {
      logger.warn(
        { tgSession: input.accountId, status: res.status },
        "webhook do Telegram recusou o lote",
      );
      return null;
    }
    const confirmed = ackedIds(await res.json().catch(() => null));
    if (!confirmed) {
      logger.warn(
        { tgSession: input.accountId, status: res.status },
        "webhook do Telegram não confirmou o lote",
      );
      return null;
    }
    return { ackedIds: confirmed };
  } catch {
    logger.warn(
      { tgSession: input.accountId, status: 0 },
      "falha ao gravar mensagens do Telegram",
    );
    return null;
  }
}
