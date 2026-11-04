/**
 * Webhook interno do gateway → gravação das mensagens da conta Telegram.
 * Quem chama é o gateway, na rede interna, com `x-tg-sync-secret`.
 * O tenant do corpo é o da sessão cifrada; se não bater com a conta já
 * gravada, nada é escrito. O texto não entra em log.
 */

import crypto from "node:crypto";
import { isSpaceId } from "@backend/lib/spaces/config";
import {
  ServiceUnavailableError,
  UnauthorizedError,
} from "@backend/lib/api-errors";
import { isValidWebhookSecret } from "./config";
import {
  normalizeAccountMessage,
  telegramAccountBatchSchema,
} from "./account-inbound";
import { ingestTelegramMessages } from "@backend/lib/channels/ingest";

export const TG_SYNC_HEADER = "x-tg-sync-secret";

function timingSafeEqualUtf8(a: string, b: string): boolean {
  const digestA = crypto.createHash("sha256").update(a, "utf8").digest();
  const digestB = crypto.createHash("sha256").update(b, "utf8").digest();
  return crypto.timingSafeEqual(digestA, digestB);
}

/** Sem segredo válido: 503. Header ausente ou errado: 401. */
export function requireTelegramAccountSyncSecret(
  provided: string | undefined,
): void {
  const expected = process.env.TG_SYNC_WEBHOOK_SECRET?.trim();
  if (!expected || !isValidWebhookSecret(expected)) {
    throw new ServiceUnavailableError(
      "Recebimento do Telegram desligado: TG_SYNC_WEBHOOK_SECRET ausente.",
    );
  }
  if (!provided || !timingSafeEqualUtf8(provided, expected)) {
    throw new UnauthorizedError();
  }
}

export function telegramAckKey(peerId: string, id: string): string {
  return `${peerId}:${id}`;
}

/**
 * Separa o que será gravado do que a fila pode esquecer.
 * Mensagem válida só entra em `ackedIds` depois da gravação.
 * Corpo inválido não confirma nada: a fila tenta de novo e depois pausa.
 */
export function planTelegramAccountSync(body: unknown): {
  rejected: boolean;
  tenantId?: string;
  accountId?: string;
  items: ReturnType<typeof normalizeAccountMessage>[];
  ackedIds: string[];
} {
  const parsed = telegramAccountBatchSchema.safeParse(body);
  if (!parsed.success || !isSpaceId(parsed.data.accountId)) {
    return { rejected: true, items: [], ackedIds: [] };
  }
  const items: NonNullable<ReturnType<typeof normalizeAccountMessage>>[] = [];
  const ackedIds: string[] = [];
  for (const message of parsed.data.messages) {
    const normalized = normalizeAccountMessage(message);
    if (!normalized) {
      ackedIds.push(telegramAckKey(message.peerId, message.id));
      continue;
    }
    items.push(normalized);
  }
  return {
    rejected: false,
    tenantId: parsed.data.tenantId,
    accountId: parsed.data.accountId,
    items,
    ackedIds,
  };
}

export async function handleTelegramAccountSync(body: unknown): Promise<{
  ok: true;
  stored: number;
  duplicates: number;
  ignored: number;
  ackedIds: string[];
  rejected: boolean;
}> {
  const plan = planTelegramAccountSync(body);
  if (plan.rejected || !plan.tenantId || !plan.accountId) {
    return {
      ok: true,
      stored: 0,
      duplicates: 0,
      ignored: 0,
      ackedIds: [],
      rejected: true,
    };
  }
  const items = plan.items.flatMap((item) => (item ? [item] : []));
  if (items.length === 0) {
    return {
      ok: true,
      stored: 0,
      duplicates: 0,
      ignored: plan.ackedIds.length,
      ackedIds: plan.ackedIds,
      rejected: false,
    };
  }
  const result = await ingestTelegramMessages({
    tenantId: plan.tenantId,
    space: plan.accountId,
    items,
  });
  const ackedIds = [
    ...plan.ackedIds,
    ...items.map((item) =>
      telegramAckKey(
        item.message.conversationExternalId,
        item.message.externalId,
      ),
    ),
  ];
  return {
    ok: true,
    ...result,
    ignored: plan.ackedIds.length,
    ackedIds,
    rejected: false,
  };
}
