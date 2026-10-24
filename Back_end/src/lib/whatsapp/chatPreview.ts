/**
 * Aplica ao estado local de `chats` o que uma mensagem chegando por SSE já
 * revela sobre a conversa (prévia, horário, remetente) — sem esperar o
 * evento "chat" separado do backend, que hoje só chega de forma confiável
 * via reconciliação/polling (ver WhatsAppProvider.tsx). Sem isto, a lista só
 * reordenava e atualizava a prévia depois do próximo polling (até 15s).
 */
import { mediaLabel } from "./ui";
import type { WaChat, WaMessage } from "./types";

/**
 * Devolve uma lista nova só se `message` pertencer a um chat já conhecido e
 * for mais recente que o que o chat já tinha (protege contra eventos fora de
 * ordem/replay). Se o chat ainda não existe localmente, devolve a mesma
 * referência — cabe ao chamador buscar a lista completa nesse caso.
 */
export function applyMessagePreview(
  chats: WaChat[],
  message: WaMessage,
): WaChat[] {
  const idx = chats.findIndex((c) => c.id === message.chatId);
  if (idx === -1) return chats;
  const chat = chats[idx]!;
  if (message.timestamp < chat.timestamp) return chats;
  const next = [...chats];
  next[idx] = {
    ...chat,
    timestamp: message.timestamp,
    lastText: message.deleted
      ? "Mensagem apagada"
      : message.text || mediaLabel(message.type),
    lastFromMe: message.fromMe,
  };
  return next;
}

/**
 * Mesma regra de "conversa focada" já usada em `WhatsAppProvider.notify()`
 * para suprimir notificações do sistema — uma mensagem não conta como não
 * lida se foi o próprio atendente que mandou, ou se a conversa já está
 * aberta na tela.
 */
export function shouldCountUnread(params: {
  message: WaMessage;
  isChatOpen: boolean;
}): boolean {
  if (params.message.fromMe) return false;
  if (params.isChatOpen) return false;
  return true;
}
