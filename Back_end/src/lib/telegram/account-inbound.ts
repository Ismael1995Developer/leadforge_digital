/**
 * Lote do gateway (conta via QR) → mensagens do núcleo de canais.
 * Sem banco e sem tenant: quem grava confere o tenant na ChannelAccount.
 * Grupo, canal e bot nem chegam neste formato; texto vazio é ignorado.
 */

import { z } from "zod";
import type { InboundMessage } from "@backend/lib/channels/inbound";

const idSchema = z.string().regex(/^[0-9]{1,20}$/);

export const telegramAccountMessageSchema = z.object({
  id: idSchema,
  peerId: idSchema,
  out: z.boolean(),
  sentAt: z.number().int().positive().max(8_640_000_000_000),
  text: z.string().max(4096),
  peerName: z.string().max(128).optional(),
  peerUsername: z.string().max(32).optional(),
});

export const telegramAccountBatchSchema = z.object({
  tenantId: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/),
  accountId: z.string().regex(/^[a-z0-9_-]{1,32}$/),
  messages: z.array(telegramAccountMessageSchema).min(1).max(100),
});

export type TelegramAccountBatch = z.infer<typeof telegramAccountBatchSchema>;

export interface NormalizedAccountMessage {
  direction: "INBOUND" | "OUTBOUND";
  message: InboundMessage;
}

function clean(text: string): string {
  return text
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "")
    .trim();
}

/** Mensagem utilizável, ou `null` quando não há texto de pessoa. */
export function normalizeAccountMessage(
  raw: z.infer<typeof telegramAccountMessageSchema>,
): NormalizedAccountMessage | null {
  const text = clean(raw.text).slice(0, 4096);
  if (!text) return null;
  const handle = raw.peerUsername?.replace(/^@/, "");
  return {
    direction: raw.out ? "OUTBOUND" : "INBOUND",
    message: {
      externalId: raw.id,
      conversationExternalId: raw.peerId,
      contactExternalId: raw.peerId,
      sentAt: new Date(raw.sentAt * 1000),
      type: "text",
      text,
      contactDisplay: {
        ...(raw.peerName ? { name: raw.peerName.slice(0, 128) } : {}),
        ...(handle && /^[A-Za-z0-9_]{5,32}$/.test(handle) ? { handle } : {}),
      },
    },
  };
}
