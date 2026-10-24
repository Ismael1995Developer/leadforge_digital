import type { ChannelProviderType } from "@prisma/client";

/**
 * Origem de uma mensagem enviada — neutra de canal. Gravada em
 * `Message.senderType` (e, no WhatsApp, em `WaMessage.senderType`, cujo tipo
 * `WaMessageSenderType` é mantido idêntico a este — ver provider.test.ts).
 * `ai` é reservado: nenhum consumidor envia mensagem por IA hoje.
 */
export type ChannelSenderType =
  | "agent"
  | "auto_reply"
  | "away_message"
  | "flow"
  | "ai";

/** Quem/o que está mandando — propagado até a mensagem persistida, para
 *  identificar o autor na UI (atendente humano, resposta automática, fluxo). */
export interface SendChannelSender {
  userId?: string;
  userName?: string;
  type: ChannelSenderType;
  automationId?: string;
}

export interface SendChannelTextInput {
  recipientId: string;
  text: string;
  quotedMessageId?: string;
  /** Ausente = mensagem sem autoria marcada (mensagens antigas, ou chamador
   *  que ainda não foi atualizado) — não bloqueia o envio. */
  sender?: SendChannelSender;
}

/**
 * O mínimo que todo canal devolve depois de enviar — o suficiente para gravar
 * a `Message` de saída. Os nomes são os que o gateway do WhatsApp já devolve
 * (`WaMessage` satisfaz este contrato sem conversão), para o adaptador atual
 * não precisar mudar.
 */
export interface SentChannelMessage {
  /** Id da mensagem NO PROVEDOR (vira `Message.externalId`). */
  id: string;
  /** Id externo da conversa de destino (`Conversation.externalId`). */
  chatId: string;
  /** Instante do envio, epoch em SEGUNDOS. */
  timestamp: number;
  text: string;
}

/**
 * Fronteira entre o domínio de atendimento e cada fornecedor de canal.
 * Rotas e automações não devem chamar Baileys/Meta/Bot API diretamente.
 *
 * `TSent` deixa um adaptador declarar um retorno mais rico (o do WhatsApp
 * devolve a `WaMessage` completa, que a rota do painel repassa ao browser);
 * quem só conhece o núcleo enxerga `SentChannelMessage`.
 */
export interface ChannelProvider<
  TSent extends SentChannelMessage = SentChannelMessage,
> {
  readonly provider: ChannelProviderType;
  readonly accountExternalId: string;

  sendText(input: SendChannelTextInput): Promise<TSent>;
}
