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
  /** Silenciada — não dispara notificação (independente do `notify` da conta). */
  muted?: boolean;
  /** Fixada no topo da lista. */
  pinned?: boolean;
  /** Arquivada — some da lista principal, fica só na visão "Arquivadas". */
  archived?: boolean;
  /** Nome customizado definido pelo atendente — sobrepõe o nome do WhatsApp. */
  customName?: string;
}

/** Uma reação (emoji) de um participante a uma mensagem. */
export interface WaReaction {
  emoji: string;
  fromMe: boolean;
  participant?: string;
}

/** Preview de link (título/descrição/miniatura) já embutido pelo WhatsApp de quem enviou. */
export interface WaLinkPreview {
  url: string;
  title?: string;
  description?: string;
  thumbnail?: string;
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
  /** Status de entrega (só em mensagens `fromMe`): 1=pendente, 2=enviada,
   *  3=entregue (✓✓ cinza), 4=lida (✓✓ azul), 5=nota de voz ouvida. */
  ackStatus?: number;
  /** Citação (resposta a outra mensagem) — metadados só de exibição. */
  quotedId?: string;
  quotedText?: string;
  quotedFromMe?: boolean;
  quotedType?: WaMessageType;
  /** `true` quando apagada (localmente ou revogada para todos). */
  deleted?: boolean;
  reactions?: WaReaction[];
  linkPreview?: WaLinkPreview;
}

/** Presença ao vivo de alguém numa conversa. */
export type WaPresenceValue =
  | "composing"
  | "recording"
  | "available"
  | "paused"
  | "unavailable";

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
  | { type: "chat"; chat: WaChat }
  | { type: "chat-deleted"; chatId: string }
  | { type: "presence"; chatId: string; presence: WaPresenceValue };
