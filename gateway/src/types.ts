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
}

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
  | { type: "chat"; chat: WaChat };
