/**
 * Mensagem otimista: mostra o envio na hora, antes do eco do servidor (SSE ou
 * polling de segurança). Sem isto, a mensagem só aparecia quando o eco
 * voltasse — o campo já tinha sido limpo, sem nenhuma confirmação visual.
 *
 * O id temporário (`local:...`) nunca colide com um id real do WhatsApp; ao
 * resolver, ele é trocado pelo id real — a dedup por id já existente em
 * `Conversation.tsx` (handler SSE e polling de 4s) cuida do resto.
 */
import type { WaMessage, WaMessageType } from "./types";

let counter = 0;

export function createOptimisticId(): string {
  counter += 1;
  return `local:${Date.now()}-${counter}-${Math.random().toString(36).slice(2, 8)}`;
}

export function createOptimisticTextMessage(params: {
  chatId: string;
  text: string;
  quotedId?: string;
}): WaMessage {
  return {
    id: createOptimisticId(),
    chatId: params.chatId,
    fromMe: true,
    timestamp: Math.floor(Date.now() / 1000),
    text: params.text,
    type: "text",
    quotedId: params.quotedId,
    pending: true,
  };
}

function mediaMessageType(mimetype: string): WaMessageType {
  if (mimetype.startsWith("image/")) return "image";
  if (mimetype.startsWith("video/")) return "video";
  if (mimetype.startsWith("audio/")) return "audio";
  return "document";
}

export function createOptimisticMediaMessage(params: {
  chatId: string;
  mimetype: string;
  fileName?: string;
  caption?: string;
  quotedId?: string;
}): WaMessage {
  return {
    id: createOptimisticId(),
    chatId: params.chatId,
    fromMe: true,
    timestamp: Math.floor(Date.now() / 1000),
    text: params.caption ?? "",
    type: mediaMessageType(params.mimetype),
    mimetype: params.mimetype,
    fileName: params.fileName,
    quotedId: params.quotedId,
    pending: true,
  };
}

export function appendMessage(
  list: WaMessage[],
  message: WaMessage,
): WaMessage[] {
  return [...list, message];
}

/**
 * Troca a entrada temporária pela mensagem real do servidor. Remove também
 * qualquer entrada que já tenha o id real (o eco do SSE pode chegar antes da
 * promise de envio resolver, criando uma segunda entrada) — o resultado
 * final tem sempre uma única entrada para a mensagem, nunca duas.
 */
export function resolveMessage(
  list: WaMessage[],
  tempId: string,
  real: WaMessage,
): WaMessage[] {
  const withoutDuplicates = list.filter(
    (m) => m.id !== tempId && m.id !== real.id,
  );
  return [...withoutDuplicates, real];
}

export function markMessageFailed(
  list: WaMessage[],
  tempId: string,
): WaMessage[] {
  return list.map((m) =>
    m.id === tempId ? { ...m, pending: false, failed: true } : m,
  );
}
