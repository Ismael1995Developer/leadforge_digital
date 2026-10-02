import type { ChannelProviderType } from "@prisma/client";
import type { WaMessage, WaMessageSenderType } from "@/lib/whatsapp/types";

/** Quem/o que está mandando — propagado até o `WaMessage` sincronizado, para
 *  identificar o autor na UI (atendente humano, resposta automática, fluxo). */
export interface SendChannelSender {
  userId?: string;
  userName?: string;
  type: WaMessageSenderType;
  automationId?: string;
}

export interface SendChannelTextInput {
  recipientId: string;
  text: string;
  quotedMessageId?: string;
  /** Ausente = mensagem sem autoria marcada (mensagens antigas, ou chamador
   *  que ainda não foi atualizado) — não bloqueia o envio. */
  sender?: SendChannelSender;
  /**
   * Id do envio no painel (o id otimista da bolha). Com ele o gateway nunca
   * manda a mesma mensagem duas vezes — ver `session.send` no gateway.
   */
  clientMessageId?: string;
}

/**
 * Fronteira entre o domínio de atendimento e cada fornecedor de canal.
 * Rotas e automações não devem chamar Baileys/Meta diretamente.
 */
export interface ChannelProvider {
  readonly provider: ChannelProviderType;
  readonly accountExternalId: string;

  sendText(input: SendChannelTextInput): Promise<WaMessage>;
}
