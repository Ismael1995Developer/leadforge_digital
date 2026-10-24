/**
 * Estados possíveis de uma sessão. `qr_ready` (antes só `qr`) e `error`/
 * `resetting` são explícitos de propósito: o painel precisa distinguir "ainda
 * tentando" de "parou por um erro definitivo" — senão o spinner de
 * "Conectando…" gira para sempre quando o WhatsApp recusa o registro.
 */
export type SessionStatus =
  | "disconnected"
  | "connecting"
  | "qr_ready"
  | "connected"
  | "error"
  | "resetting";

/** Códigos de erro estáveis expostos pela API (o painel usa para a mensagem). */
export const SESSION_ERROR_CODES = {
  /** WhatsApp recusou o registro do dispositivo antes de emitir o QR. */
  connection405: "WA_CONNECTION_405",
  /** Número deslogado no celular (Aparelhos conectados → sair). */
  loggedOut: "WA_LOGGED_OUT",
  /** WhatsApp bloqueou/baniu a conta. */
  forbidden: "WA_FORBIDDEN",
  /** Versão do WhatsApp Web incompatível com o pareamento multi-dispositivo. */
  multideviceMismatch: "WA_MULTIDEVICE_MISMATCH",
  /** Nenhum QR (nem conexão, nem erro) dentro da janela esperada. */
  qrTimeout: "QR_GENERATION_TIMEOUT",
  /** Tentativas automáticas esgotadas sem estabilizar. */
  reconnectExhausted: "WA_RECONNECT_EXHAUSTED",
  /** Falha ao preparar a conexão (credenciais em disco, versão, socket). */
  startFailed: "WA_START_FAILED",
} as const;

export type SessionErrorCode =
  (typeof SESSION_ERROR_CODES)[keyof typeof SESSION_ERROR_CODES];

/**
 * Erro visível da sessão. `retryable: false` significa que o gateway NÃO vai
 * tentar de novo sozinho — só um reset explícito (ou nova ação do usuário)
 * reinicia o ciclo.
 */
export interface SessionError {
  code: SessionErrorCode;
  /** Mensagem pronta para exibição (pt-BR). Nunca contém token/QR/credencial. */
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
  /** Quando quem enviou editou o texto (epoch em segundos) — a UI mostra "editada". */
  editedAt?: number;
  reactions?: WaReaction[];
  linkPreview?: WaLinkPreview;
  /** Preenchidos só em `type: "location"`. */
  latitude?: number;
  longitude?: number;
  locationName?: string;
  locationAddress?: string;
  /** Preenchidos só em `type: "contact"` (extraídos do vCard). */
  contactName?: string;
  contactPhone?: string;
  /** > 1 quando vieram vários contatos juntos (vCard múltiplo). */
  contactCount?: number;
  /** Autoria (só em `fromMe: true`) — ausente em mensagens antigas/recebidas. */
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

/** Quem/o que está mandando uma mensagem — propagado da rota do painel (ou
 *  de uma automação) até o `WaMessage` sincronizado ao Postgres. */
export interface WaMessageSender {
  userId?: string;
  userName?: string;
  type: WaMessageSenderType;
  automationId?: string;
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
  /** String bruta do QR, quando `status === "qr_ready"`. */
  qr?: string;
  /** Motivo real da parada, quando `status === "error"`. */
  error?: SessionError;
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
  /**
   * Envio pausado nesta conta: toda mensagem de saída é recusada (painel,
   * agentes, fluxo, resposta automática, ausência) — nada fica em fila para
   * sair depois. Receber, ler e as outras contas seguem normais. Default false.
   */
  sendPaused: boolean;
}

/** Eventos publicados no barramento de cada sessão (e via SSE). */
export type SessionEvent =
  | { type: "qr"; qr: string }
  | { type: "status"; state: SessionState }
  | { type: "message"; message: WaMessage }
  | { type: "chat"; chat: WaChat }
  | { type: "chat-deleted"; chatId: string }
  | { type: "presence"; chatId: string; presence: WaPresenceValue };
