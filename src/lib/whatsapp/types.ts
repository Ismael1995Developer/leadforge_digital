/**
 * Tipos compartilhados do módulo de WhatsApp (client + server). Espelham o
 * contrato do wpp-gateway. Sem runtime — seguro para importar em qualquer lugar.
 */

import type { SpaceId } from "@/lib/spaces/config";

export type SessionStatus =
  | "disconnected"
  | "connecting"
  | "qr"
  | "connected"
  | "unknown";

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
  id: string;
  name: string;
  unread: number;
  timestamp: number;
  lastText: string;
  lastFromMe: boolean;
  isGroup: boolean;
}

export interface WaMessage {
  id: string;
  chatId: string;
  fromMe: boolean;
  timestamp: number;
  text: string;
  type: WaMessageType;
  pushName?: string;
  mimetype?: string;
  fileName?: string;
}

export interface SessionState {
  id: string;
  status: SessionStatus;
  phone?: string;
  qr?: string;
  displayName?: string;
  notify?: boolean;
  updatedAt: number;
}

/** Configuração por conta (nome exibido + resposta automática + notificações). */
export interface WaAccountConfig {
  displayName?: string;
  autoReply: boolean;
  autoReplyText?: string;
  notify: boolean;
}

/** Conta de WhatsApp exposta ao painel (id = espaço). */
export interface WaAccount {
  id: SpaceId;
  label: string;
  status: SessionStatus;
  phone?: string;
  displayName?: string;
  notify?: boolean;
}

/** Eventos recebidos via SSE (mesma forma do gateway). */
export type WaSseEvent =
  | { type: "qr"; qr: string }
  | { type: "status"; state: SessionState }
  | { type: "message"; message: WaMessage }
  | { type: "chat"; chat: WaChat };
