/**
 * Contrato de ENTRADA do núcleo de canais: o que um adaptador (hoje, o
 * Telegram — `lib/telegram/inbound.ts`) entrega depois de validar e
 * normalizar o payload do provedor, já sem nada do formato de origem.
 *
 * Só tipos. Quem grava Contact/Conversation/Message é outra etapa, e recebe
 * tenant e espaço da ChannelAccount da conta que recebeu — nunca daqui.
 */

/**
 * Tipo da mensagem — o mesmo vocabulário de `WaMessageType` (paridade checada
 * em inbound.test.ts), para `Message.type` falar uma língua só entre canais.
 */
export type ChannelMessageType =
  | "text"
  | "image"
  | "video"
  | "audio"
  | "document"
  | "sticker"
  | "location"
  | "contact"
  | "other";

/**
 * Metadados de mídia DECLARADOS pelo provedor. Nada foi baixado: tamanho e
 * tipo são o que o remetente/provedor informou, não uma verificação.
 */
export interface InboundMediaMetadata {
  /**
   * Referência OPACA do provedor para baixar depois (Telegram: `file_id`).
   * Não é URL e sozinha não baixa nada (exige a credencial da conta). Nunca
   * vai para log nem para o browser.
   */
  fileRef: string;
  mimeType?: string;
  /** Só o nome-base, limpo para exibição — nunca caminho de gravação. */
  fileName?: string;
  /** Bytes. */
  fileSize?: number;
  durationSeconds?: number;
  width?: number;
  height?: number;
}

/**
 * Como mostrar o contato. O provedor deixa o próprio usuário trocar estes
 * valores quando quiser: são exibição, NUNCA identidade nem critério de
 * vínculo (a identidade é `contactExternalId`).
 */
export interface InboundContactDisplay {
  name?: string;
  /** @usuário, sem o "@". */
  handle?: string;
}

export interface InboundMessage {
  /** Id da mensagem no provedor → `Message.externalId`. Repetido num replay. */
  externalId: string;
  /** Id da conversa no provedor → `Conversation.externalId`. */
  conversationExternalId: string;
  /** Identidade do remetente no provedor → `Contact.externalId`. */
  contactExternalId: string;
  /** Instante declarado pelo provedor (não o de chegada). */
  sentAt: Date;
  type: ChannelMessageType;
  /** Texto ou legenda, PURO (sem formatação/entidades); "" quando não há. */
  text: string;
  contactDisplay: InboundContactDisplay;
  /** Presente só nos tipos de mídia. */
  media?: InboundMediaMetadata;
}
