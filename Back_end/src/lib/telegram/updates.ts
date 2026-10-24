/**
 * Update do Telegram → comando de vínculo, e as respostas ao usuário.
 * Regras puras, sem rede e sem banco.
 *
 * Só o subconjunto que o vínculo usa é validado (`update_id`, `message.chat`,
 * `message.text`). O resto do update é descartado pelo Zod — o Telegram manda
 * muitos campos, e nenhum deles decide nada aqui.
 */

import { z } from "zod";
import type { TelegramLinkFailureReason } from "./link";

/** Teto do texto de uma mensagem no Telegram. */
export const TELEGRAM_MAX_TEXT = 4096;

/** `update_id` e `chat` — o mesmo contrato para o vínculo e para o
 *  atendimento (`./inbound.ts`). */
export const telegramUpdateIdSchema = z.number().int().nonnegative().safe();
export const telegramChatSchema = z.object({
  id: z.number().int().safe(),
  type: z.string().max(32),
});

export const telegramUpdateSchema = z.object({
  update_id: telegramUpdateIdSchema,
  message: z
    .object({
      message_id: z.number().int(),
      chat: telegramChatSchema,
      text: z.string().max(TELEGRAM_MAX_TEXT).optional(),
    })
    .optional(),
});

export type TelegramUpdate = z.infer<typeof telegramUpdateSchema>;

export type LinkCommand =
  | { kind: "link"; code: string }
  /** Comando de vínculo sem código válido: responde com as instruções. */
  | { kind: "help" };

const COMMAND_RE =
  /^\/(start|vincular)(?:@([A-Za-z0-9_]+))?(?:\s+([\s\S]*))?$/i;

/**
 * `/vincular <código>` e `/start <código>` (o deep link `t.me/<bot>?start=`
 * chega como `/start <código>`). Qualquer outro texto = `null`: não é com o
 * vínculo, e o bot fica calado.
 *
 * `/vincular@OutroBot` é para outro bot: ignorado quando o nosso usuário está
 * configurado. O código tem o formato que `generateTelegramLinkCode` gera —
 * 6 dígitos; qualquer outra coisa vira instrução, sem gastar tentativa do
 * rate limit.
 */
export function parseLinkCommand(
  text: string,
  botUsername: string | null,
): LinkCommand | null {
  const match = COMMAND_RE.exec(text.trim());
  if (!match) return null;
  const [, , mention, rest] = match;
  if (
    mention &&
    botUsername &&
    mention.toLowerCase() !== botUsername.toLowerCase()
  ) {
    return null;
  }
  const arg = rest?.trim() ?? "";
  if (/^\d{6}$/.test(arg)) return { kind: "link", code: arg };
  return { kind: "help" };
}

const COMO_GERAR =
  "Gere um código no painel da LeadForge, em Minha conta → Telegram, e envie /vincular seguido do código (6 dígitos).";

export type LinkReplyKey =
  | "linked"
  | "replay"
  | "help"
  | TelegramLinkFailureReason;

/** Texto curto que o bot responde. Nunca repete o código nem o chatId. */
export const LINK_REPLIES: Record<LinkReplyKey, string> = {
  linked: "Pronto! Este chat está conectado à sua conta da LeadForge.",
  replay: "Este chat já está conectado à sua conta da LeadForge.",
  help: COMO_GERAR,
  invalid: `Código inválido. ${COMO_GERAR}`,
  expired: "Este código expirou. Gere um novo em Minha conta → Telegram.",
  used: "Este código já foi usado. Gere um novo em Minha conta → Telegram.",
  rate_limited:
    "Muitas tentativas seguidas. Aguarde 10 minutos e tente de novo.",
  chat_already_linked:
    "Este chat já está conectado a outra conta da LeadForge. Desconecte por lá antes de usar este código.",
};
