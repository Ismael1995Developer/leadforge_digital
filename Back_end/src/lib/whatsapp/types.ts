/**
 * Tipos compartilhados do módulo de WhatsApp (client + server). Espelham o
 * contrato do wpp-gateway. Sem runtime — seguro para importar em qualquer lugar.
 */

import type { SpaceId } from "@backend/lib/spaces/config";

/**
 * Estados de uma conta. `"qr"` é o nome antigo de `"qr_ready"`: o gateway novo
 * só emite `qr_ready`, mas o site e o gateway sobem em deploys separados (o CD
 * do gateway é manual), então o painel precisa entender os dois durante a
 * transição — ver `normalizeStatus`. `"unknown"` é só do lado do site: gateway
 * fora do ar / resposta não reconhecida.
 */
export type SessionStatus =
  | "disconnected"
  | "connecting"
  | "qr_ready"
  | "connected"
  | "error"
  | "resetting"
  | "qr"
  | "unknown";

/** Códigos de erro estáveis vindos do gateway (contrato com o painel). */
export type SessionErrorCode =
  | "WA_CONNECTION_405"
  | "WA_LOGGED_OUT"
  | "WA_FORBIDDEN"
  | "WA_MULTIDEVICE_MISMATCH"
  | "QR_GENERATION_TIMEOUT"
  | "WA_RECONNECT_EXHAUSTED"
  | "WA_START_FAILED";

/**
 * Motivo real da parada, quando `status === "error"`. `retryable: false`
 * significa que o gateway não vai tentar sozinho — só reset explícito.
 */
export interface SessionError {
  code: SessionErrorCode | (string & {});
  message: string;
  retryable: boolean;
}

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
  inbox?: WaInboxConversation;
}

export type WaInboxStatus =
  | "novo"
  | "aguardando"
  | "em_atendimento"
  | "pendente"
  | "encerrado";

export interface WaInboxConversation {
  id: string;
  space: string;
  chatJid: string;
  status: WaInboxStatus;
  department: string;
  assigneeId?: string;
  assigneeName?: string;
  assignedAt?: string;
  assignedById?: string;
  tagNames: string[];
  lastInboundAt?: string;
  lastOutboundAt?: string;
  firstInboundAt?: string;
  firstResponseAt?: string;
  firstResponseDueAt?: string;
  resolutionDueAt?: string;
  lastAwayAt?: string;
  closedAt?: string;
  reopenedCount: number;
  lastReopenedAt?: string;
  createdAt: string;
  updatedAt: string;
}

export interface WaInboxNote {
  id: string;
  chatJid: string;
  authorId?: string;
  authorName?: string;
  text: string;
  createdAt: string;
  updatedAt: string;
  /** Presente quando a nota já foi editada depois de criada. */
  editedAt?: string;
}

export interface WaInboxTag {
  id: string;
  name: string;
  color?: string;
}

export interface WaInboxAgent {
  id: string;
  name: string;
  email?: string;
}

export interface WaBusinessDay {
  weekday: number;
  enabled: boolean;
  start: string;
  end: string;
}

export interface WaInboxSettings {
  space: string;
  departments: string[];
  autoAssign: boolean;
  awayEnabled: boolean;
  awayMessage: string;
  timezone: string;
  businessHours: WaBusinessDay[];
  firstResponseSlaMinutes: number;
  resolutionSlaMinutes: number;
}

export interface WaInboxEvent {
  id: string;
  type: string;
  actorId?: string;
  actorName?: string;
  payload?: unknown;
  createdAt: string;
}

export interface WaInboxDetails {
  conversation: WaInboxConversation;
  notes: WaInboxNote[];
  events: WaInboxEvent[];
  tags: WaInboxTag[];
  agents: WaInboxAgent[];
  settings: WaInboxSettings;
}

export interface WaInboxMetrics {
  open: number;
  waiting: number;
  firstResponseSlaBreached: number;
  resolutionSlaBreached: number;
  averageFirstResponseMinutes: number | null;
  averageResolutionMinutes: number | null;
  reopenRate: number;
  productivity: Array<{
    key: string;
    label: string;
    open: number;
    resolved: number;
  }>;
  pagination: {
    page: number;
    pageSize: number;
    total: number;
    totalPages: number;
  };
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
  /** Quando quem enviou editou o texto (epoch em segundos) — exibe "editada". */
  editedAt?: number;
  reactions?: WaReaction[];
  linkPreview?: WaLinkPreview;
  /** Preenchidos só em `type: "location"` recebida depois do suporte a geo no gateway — ausentes em mensagens antigas. */
  latitude?: number;
  longitude?: number;
  locationName?: string;
  locationAddress?: string;
  /** Preenchidos só em `type: "contact"` (extraídos do vCard) — ausentes em mensagens antigas. */
  contactName?: string;
  contactPhone?: string;
  /** > 1 quando vieram vários contatos juntos (vCard múltiplo). */
  contactCount?: number;
  /** Só existe no cliente enquanto o envio está em voo — nunca vem do servidor. */
  pending?: boolean;
  /** Só existe no cliente quando o envio falhou — nunca vem do servidor. */
  failed?: boolean;
  /**
   * Autoria (só em `fromMe: true`) — ausente em mensagens antigas, tratado
   * como fallback na UI (nenhum rótulo), não como erro.
   */
  senderUserId?: string;
  senderName?: string;
  senderType?: WaMessageSenderType;
  /** Id do `WaFlow`, quando `senderType === "flow"`. */
  automationId?: string;
}

/** IA reservado — sem consumidor que envie mensagem de WhatsApp via IA hoje. */
export type WaMessageSenderType =
  | "agent"
  | "auto_reply"
  | "away_message"
  | "flow"
  | "ai";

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
  /** Preenchido quando `status === "error"`. */
  error?: SessionError;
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
  /** Envio pausado nesta conta (gateway recusa toda saída; receber segue). */
  sendPaused?: boolean;
}

/** Conta de WhatsApp exposta ao painel (id = espaço). */
export interface WaAccount {
  id: SpaceId;
  label: string;
  status: SessionStatus;
  phone?: string;
  error?: SessionError;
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
