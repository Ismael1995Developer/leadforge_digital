export type SessionStatus = "disconnected" | "connecting" | "qr" | "connected";

export type WaMessageType =
  | "text"
  | "image"
  | "video"
  | "audio"
  | "document"
  | "sticker"
  | "location"
  | "contact"
  | "other";

export interface WaContact {
  id: string;
  name?: string;
  notify?: string;
}

export interface WaChat {
  /** JID da conversa (ex.: `5554....@s.whatsapp.net` ou `...@g.us`). */
  id: string;
  name: string;
  unread: number;
  /** Timestamp (segundos) da última atividade — usado para ordenar a lista. */
  timestamp: number;
  lastText: string;
  lastFromMe: boolean;
  isGroup: boolean;
  /** Silenciada — não dispara notificação do navegador (independente do `notify` da conta). */
  muted?: boolean;
  /** Fixada no topo da lista. */
  pinned?: boolean;
  /** Arquivada — some da lista principal, fica só na visão "Arquivadas". */
  archived?: boolean;
  /** Nome customizado definido pelo atendente — sobrepõe o nome do WhatsApp. */
  customName?: string;
}

/** Uma reação (emoji) de um participante a uma mensagem. Texto vazio = removida. */
export interface WaReaction {
  emoji: string;
  fromMe: boolean;
  /** JID de quem reagiu (participante, em grupos). */
  participant?: string;
}

/**
 * Preview de link (título/descrição/miniatura) embutido pelo WhatsApp de quem
 * enviou a mensagem — só extraímos o que já vem pronto, sem buscar a URL nós
 * mesmos (evita atraso de rede por mensagem).
 */
export interface WaLinkPreview {
  url: string;
  title?: string;
  description?: string;
  /** Data URL (base64) — miniatura pequena, já vem embutida na mensagem. */
  thumbnail?: string;
}

export interface WaMessage {
  id: string;
  chatId: string;
  fromMe: boolean;
  /** Timestamp em segundos (epoch). */
  timestamp: number;
  text: string;
  type: WaMessageType;
  pushName?: string;
  /** Mídia: MIME e nome do arquivo (quando aplicável). */
  mimetype?: string;
  fileName?: string;
  /** Status de entrega (só em mensagens `fromMe`): 1=pendente, 2=enviada ao
   *  servidor, 3=entregue (✓✓ cinza), 4=lida (✓✓ azul), 5=nota de voz ouvida. */
  ackStatus?: number;
  /** Citação (resposta a outra mensagem) — metadados só de exibição. */
  quotedId?: string;
  quotedText?: string;
  quotedFromMe?: boolean;
  quotedType?: WaMessageType;
  /** `true` quando apagada (localmente ou revogada para todos) — texto/mídia zerados. */
  deleted?: boolean;
  reactions?: WaReaction[];
  linkPreview?: WaLinkPreview;
}

/** Presença ao vivo de alguém numa conversa (equivalente ao WAPresence do Baileys). */
export type WaPresenceValue =
  | "composing"
  | "recording"
  | "available"
  | "paused"
  | "unavailable";

export interface SessionState {
  id: string;
  status: SessionStatus;
  /** Número conectado (somente dígitos), quando `status === "connected"`. */
  phone?: string;
  /** String bruta do QR, quando `status === "qr"`. */
  qr?: string;
  /** Nome exibido no atendimento (override do nome do espaço). */
  displayName?: string;
  /** Notificações do navegador ligadas para esta conta. */
  notify?: boolean;
  updatedAt: number;
}

/** Configuração por conta (persistida na pasta da sessão). */
export interface SessionConfig {
  displayName?: string;
  autoReply: boolean;
  autoReplyText?: string;
  /** Mostra notificações no navegador para esta conta (default true). */
  notify: boolean;
}

/** Eventos publicados no barramento de cada sessão (e via SSE). */
export type SessionEvent =
  | { type: "qr"; qr: string }
  | { type: "status"; state: SessionState }
  | { type: "message"; message: WaMessage }
  | { type: "chat"; chat: WaChat }
  | { type: "chat-deleted"; chatId: string }
  | { type: "presence"; chatId: string; presence: WaPresenceValue };
