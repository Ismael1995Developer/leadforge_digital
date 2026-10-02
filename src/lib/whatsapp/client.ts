/**
 * Helpers de fetch do browser para o módulo de WhatsApp. Falam com as rotas do
 * painel (`/api/painel/whatsapp/*`) — nunca com o gateway direto. A autenticação
 * vai pelo cookie do next-auth automaticamente.
 */

import type {
  SessionError,
  SessionState,
  WaAccount,
  WaAccountConfig,
  WaChat,
  WaContact,
  WaInboxConversation,
  WaInboxDetails,
  WaInboxNote,
  WaInboxSettings,
  WaInboxMetrics,
  WaInboxStatus,
  WaMessage,
} from "./types";
import type { WaDepartmentDTO } from "./departments/types";

/**
 * Erro de uma rota do painel. Carrega o `code` do gateway (ex.:
 * `WA_CONNECTION_405`) para a UI escolher a mensagem certa em vez de mostrar
 * um "Erro 409" que não diz nada a quem está tentando conectar o número.
 */
export class WhatsAppApiError extends Error {
  constructor(
    message: string,
    public code?: string,
    public retryable?: boolean,
    public state?: SessionState,
  ) {
    super(message);
    this.name = "WhatsAppApiError";
  }

  /** Formato que o painel já usa para renderizar um erro de sessão. */
  toSessionError(): SessionError {
    return {
      code: this.code ?? "WA_START_FAILED",
      message: this.message,
      retryable: this.retryable ?? true,
    };
  }
}

async function toJson<T>(res: Response): Promise<T> {
  if (!res.ok) {
    let body: {
      error?: string;
      errorCode?: string;
      retryable?: boolean;
      state?: SessionState;
    } = {};
    try {
      body = (await res.json()) as typeof body;
    } catch {
      /* corpo não-JSON */
    }
    throw new WhatsAppApiError(
      body.error || `Erro ${res.status}`,
      body.errorCode,
      body.retryable,
      body.state,
    );
  }
  return (await res.json()) as T;
}

const base = (account: string) => `/api/painel/whatsapp/${account}`;

export async function fetchAccounts(): Promise<WaAccount[]> {
  const data = await toJson<{ accounts: WaAccount[] }>(
    await fetch("/api/painel/whatsapp/accounts"),
  );
  return data.accounts;
}

export async function fetchChats(account: string): Promise<WaChat[]> {
  const data = await toJson<{ chats: WaChat[] }>(
    await fetch(`${base(account)}/chats`),
  );
  return data.chats;
}

export interface ChatFilters {
  status?: WaInboxStatus;
  department?: string;
  assigneeId?: string;
  tag?: string;
  unreadOnly?: boolean;
  groupsOnly?: boolean;
  q?: string;
  /** Cursor de paginação (epoch em segundos) — devolvido como `nextCursor`. */
  before?: number;
  /** Filtro de período (epoch em segundos) — só conversas com última mensagem neste instante ou depois. */
  since?: number;
  limit?: number;
}

export interface ChatListPage {
  chats: WaChat[];
  nextCursor: number | null;
}

/** Busca filtrada e paginada no servidor — usada quando algum filtro está ativo em ChatList. */
export async function fetchFilteredChats(
  account: string,
  filters: ChatFilters,
): Promise<ChatListPage> {
  const sp = new URLSearchParams();
  if (filters.status) sp.set("status", filters.status);
  if (filters.department) sp.set("department", filters.department);
  if (filters.assigneeId) sp.set("assigneeId", filters.assigneeId);
  if (filters.tag) sp.set("tag", filters.tag);
  if (filters.unreadOnly) sp.set("unread", "1");
  if (filters.groupsOnly) sp.set("groups", "1");
  if (filters.q) sp.set("q", filters.q);
  if (filters.before) sp.set("before", String(filters.before));
  if (filters.since) sp.set("since", String(filters.since));
  sp.set("limit", String(filters.limit ?? 30));
  return toJson<ChatListPage>(
    await fetch(`${base(account)}/chats?${sp.toString()}`),
  );
}

/**
 * Página de mensagens da conversa (as mais recentes por padrão). `before`
 * (epoch em segundos) busca a página anterior a esse instante — é como o
 * histórico antigo é carregado sob demanda.
 */
export async function fetchMessages(
  account: string,
  jid: string,
  opts?: { limit?: number; before?: number },
): Promise<WaMessage[]> {
  const params = new URLSearchParams({ jid });
  if (opts?.limit) params.set("limit", String(opts.limit));
  if (opts?.before) params.set("before", String(opts.before));
  const data = await toJson<{ messages: WaMessage[] }>(
    await fetch(`${base(account)}/messages?${params.toString()}`),
  );
  return data.messages;
}

export async function fetchInboxDetails(
  account: string,
  jid: string,
): Promise<WaInboxDetails> {
  return toJson<WaInboxDetails>(
    await fetch(`${base(account)}/inbox?jid=${encodeURIComponent(jid)}`),
  );
}

export async function updateInboxConversation(
  account: string,
  jid: string,
  patch: {
    status?: WaInboxConversation["status"];
    department?: string;
    assigneeId?: string | null;
    tagNames?: string[];
  },
): Promise<WaInboxConversation> {
  const data = await toJson<{ conversation: WaInboxConversation }>(
    await fetch(`${base(account)}/inbox?jid=${encodeURIComponent(jid)}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(patch),
    }),
  );
  return data.conversation;
}

export async function addInboxNote(
  account: string,
  jid: string,
  text: string,
): Promise<WaInboxNote> {
  const data = await toJson<{ note: WaInboxNote }>(
    await fetch(`${base(account)}/inbox/notes?jid=${encodeURIComponent(jid)}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text }),
    }),
  );
  return data.note;
}

export async function updateInboxNote(
  account: string,
  jid: string,
  noteId: string,
  text: string,
): Promise<WaInboxNote> {
  const data = await toJson<{ note: WaInboxNote }>(
    await fetch(
      `${base(account)}/inbox/notes/${noteId}?jid=${encodeURIComponent(jid)}`,
      {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ text }),
      },
    ),
  );
  return data.note;
}

export async function deleteInboxNote(
  account: string,
  jid: string,
  noteId: string,
): Promise<void> {
  await toJson<{ ok: true }>(
    await fetch(
      `${base(account)}/inbox/notes/${noteId}?jid=${encodeURIComponent(jid)}`,
      { method: "DELETE" },
    ),
  );
}

/** Departamentos/fila ativos do espaço — mesmo campo de `WaInboxConversation.department`. */
export async function fetchDepartments(
  account: string,
): Promise<WaDepartmentDTO[]> {
  const data = await toJson<{ departments: WaDepartmentDTO[] }>(
    await fetch(
      `/api/painel/whatsapp/departments?space=${encodeURIComponent(account)}`,
    ),
  );
  return data.departments;
}

export async function fetchInboxSettings(
  account: string,
): Promise<WaInboxSettings> {
  const data = await toJson<{ settings: WaInboxSettings }>(
    await fetch(`${base(account)}/inbox/settings`),
  );
  return data.settings;
}

export async function fetchInboxMetrics(
  account: string,
  page = 1,
  pageSize = 8,
): Promise<WaInboxMetrics> {
  const data = await toJson<{ metrics: WaInboxMetrics }>(
    await fetch(
      `${base(account)}/inbox/metrics?page=${page}&pageSize=${pageSize}`,
      { cache: "no-store" },
    ),
  );
  return data.metrics;
}

export async function saveInboxSettings(
  account: string,
  settings: Partial<WaInboxSettings>,
): Promise<WaInboxSettings> {
  const data = await toJson<{ settings: WaInboxSettings }>(
    await fetch(`${base(account)}/inbox/settings`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(settings),
    }),
  );
  return data.settings;
}

export async function fetchContacts(account: string): Promise<WaContact[]> {
  const data = await toJson<{ contacts: WaContact[] }>(
    await fetch(`${base(account)}/contacts`),
  );
  return data.contacts;
}

export async function fetchAvatarUrl(
  account: string,
  jid: string,
): Promise<string | null> {
  const data = await toJson<{ url: string | null }>(
    await fetch(`${base(account)}/avatar?jid=${encodeURIComponent(jid)}`),
  );
  return data.url;
}

export async function checkNumber(
  account: string,
  number: string,
): Promise<{ exists: boolean; jid?: string }> {
  return toJson<{ exists: boolean; jid?: string }>(
    await fetch(`${base(account)}/check?number=${encodeURIComponent(number)}`),
  );
}

export async function fetchAccountConfig(
  account: string,
): Promise<WaAccountConfig> {
  const data = await toJson<{ config: WaAccountConfig }>(
    await fetch(`${base(account)}/config`),
  );
  return data.config;
}

export async function saveAccountConfig(
  account: string,
  config: Partial<WaAccountConfig>,
): Promise<WaAccountConfig> {
  const data = await toJson<{ config: WaAccountConfig }>(
    await fetch(`${base(account)}/config`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(config),
    }),
  );
  return data.config;
}

export async function fetchStatus(account: string): Promise<SessionState> {
  const data = await toJson<{ state: SessionState }>(
    await fetch(`${base(account)}/status`),
  );
  return data.state;
}

export async function connectAccount(account: string): Promise<SessionState> {
  const data = await toJson<{ state: SessionState }>(
    await fetch(`${base(account)}/connect`, { method: "POST" }),
  );
  return data.state;
}

export async function logoutAccount(account: string): Promise<void> {
  await toJson(await fetch(`${base(account)}/logout`, { method: "POST" }));
}

/**
 * Apaga as credenciais desta conta (e só dela) e pede um QR novo. Resolve
 * quando o gateway tem QR/conexão; rejeita com `WhatsAppApiError` (contendo o
 * `errorCode`) se o WhatsApp recusar de novo.
 */
export async function resetAccount(account: string): Promise<SessionState> {
  const data = await toJson<{ state: SessionState }>(
    await fetch(`${base(account)}/reset`, { method: "POST" }),
  );
  return data.state;
}

/** Redispara o envio do snapshot local (conversas/contatos/mensagens) pro Postgres. */
export async function resyncAccount(account: string): Promise<void> {
  await toJson(await fetch(`${base(account)}/sync/resync`, { method: "POST" }));
}

export async function sendMessage(
  account: string,
  jid: string,
  text: string,
  quotedId?: string,
  clientMessageId?: string,
): Promise<WaMessage> {
  const data = await toJson<{ message: WaMessage }>(
    await fetch(`${base(account)}/send`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jid, text, quotedId, clientMessageId }),
    }),
  );
  return data.message;
}

export async function forwardMessage(
  account: string,
  mid: string,
  toJid: string,
): Promise<WaMessage> {
  const data = await toJson<{ message: WaMessage }>(
    await fetch(`${base(account)}/forward`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ mid, toJid }),
    }),
  );
  return data.message;
}

export async function deleteMessage(
  account: string,
  jid: string,
  mid: string,
  mode: "me" | "everyone",
): Promise<WaMessage> {
  const data = await toJson<{ message: WaMessage }>(
    await fetch(`${base(account)}/delete-message`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jid, mid, mode }),
    }),
  );
  return data.message;
}

/** Reage a uma mensagem; `emoji: ""` remove a nossa reação. */
export async function reactToMessage(
  account: string,
  jid: string,
  mid: string,
  emoji: string,
): Promise<WaMessage> {
  const data = await toJson<{ message: WaMessage }>(
    await fetch(`${base(account)}/react`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jid, mid, emoji }),
    }),
  );
  return data.message;
}

/** URL do proxy de mídia (para <img src>, <a href>, etc.). */
export function mediaUrl(account: string, mid: string): string {
  return `${base(account)}/media?mid=${encodeURIComponent(mid)}`;
}

export async function sendMedia(
  account: string,
  jid: string,
  file: File,
  caption?: string,
  quotedId?: string,
): Promise<WaMessage> {
  const form = new FormData();
  form.append("file", file);
  form.append("jid", jid);
  if (caption) form.append("caption", caption);
  if (quotedId) form.append("quotedId", quotedId);
  const data = await toJson<{ message: WaMessage }>(
    await fetch(`${base(account)}/send-media`, { method: "POST", body: form }),
  );
  return data.message;
}

export async function sendVoice(
  account: string,
  jid: string,
  blob: Blob,
  quotedId?: string,
): Promise<WaMessage> {
  const form = new FormData();
  form.append("file", blob, "voice");
  form.append("jid", jid);
  if (quotedId) form.append("quotedId", quotedId);
  const data = await toJson<{ message: WaMessage }>(
    await fetch(`${base(account)}/send-voice`, { method: "POST", body: form }),
  );
  return data.message;
}

export async function markChatRead(
  account: string,
  jid: string,
): Promise<void> {
  await fetch(`${base(account)}/read`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jid }),
  }).catch(() => undefined);
}

export async function sendPresence(
  account: string,
  jid: string,
  presence: "composing" | "paused",
): Promise<void> {
  await fetch(`${base(account)}/presence`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jid, presence }),
  }).catch(() => undefined);
}

export async function markChatUnread(
  account: string,
  jid: string,
): Promise<WaChat> {
  const data = await toJson<{ chat: WaChat }>(
    await fetch(`${base(account)}/chats/mark-unread`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jid }),
    }),
  );
  return data.chat;
}

/** Silencia/fixa/arquiva uma conversa (patch parcial). */
export async function setChatFlags(
  account: string,
  jid: string,
  patch: { muted?: boolean; pinned?: boolean; archived?: boolean },
): Promise<WaChat> {
  const data = await toJson<{ chat: WaChat }>(
    await fetch(`${base(account)}/chats/flags`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jid, ...patch }),
    }),
  );
  return data.chat;
}

/** Apaga a conversa do cache local — não apaga do WhatsApp. */
export async function deleteChat(account: string, jid: string): Promise<void> {
  await toJson(
    await fetch(`${base(account)}/chats/delete`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jid }),
    }),
  );
}

/** Define (nome não-vazio) ou remove (`""`) o nome customizado do contato. */
export async function setChatName(
  account: string,
  jid: string,
  name: string,
): Promise<WaChat> {
  const data = await toJson<{ chat: WaChat }>(
    await fetch(`${base(account)}/chats/name`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jid, name }),
    }),
  );
  return data.chat;
}
