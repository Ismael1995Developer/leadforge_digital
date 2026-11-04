/**
 * Mensagem privada de uma pessoa, já sem o objeto do GramJS. Grupo, canal,
 * bot e texto vazio não passam daqui. A identidade é o id numérico do peer.
 */

export interface TgPrivateText {
  id: string;
  peerId: string;
  out: boolean;
  /** Epoch em segundos. */
  sentAt: number;
  text: string;
  peerName?: string;
  peerUsername?: string;
}

const PEER = /^[0-9]{1,20}$/;
const MAX_TEXT = 4096;

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" ? (value as Record<string, unknown>) : null;
}

function idString(value: unknown): string {
  if (typeof value === "bigint" || typeof value === "number") return String(value);
  if (typeof value === "string") return value;
  const record = asRecord(value);
  if (record && typeof record.toString === "function") {
    const text = record.toString();
    if (text && text !== "[object Object]") return text;
  }
  const userId = record?.userId;
  if (userId !== undefined) return idString(userId);
  return "";
}

function cleanText(value: unknown): string {
  if (typeof value !== "string") return "";
  const cleaned = value
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "")
    .trim();
  return cleaned.slice(0, MAX_TEXT);
}

function displayName(sender: Record<string, unknown> | null): string | undefined {
  if (!sender) return undefined;
  const name = [sender.firstName, sender.lastName]
    .filter((part) => typeof part === "string" && part.trim())
    .join(" ")
    .trim()
    .slice(0, 128);
  return name || undefined;
}

function username(sender: Record<string, unknown> | null): string | undefined {
  const raw = sender?.username;
  if (typeof raw !== "string") return undefined;
  const handle = raw.replace(/^@/, "").trim();
  return /^[A-Za-z0-9_]{5,32}$/.test(handle) ? handle : undefined;
}

/**
 * Aceita o formato solto do GramJS (`isPrivate`, `peerId.channelId`/`chatId`,
 * `sender.bot`). Devolve `null` para tudo que não é conversa privada com pessoa.
 */
export function mapGramPrivate(message: unknown): TgPrivateText | null {
  const msg = asRecord(message);
  if (!msg) return null;
  if (msg.isPrivate === false) return null;

  const peer = asRecord(msg.peerId);
  const className = typeof peer?.className === "string" ? peer.className : "";
  if (className && className !== "PeerUser") return null;
  if (peer?.channelId !== undefined || peer?.chatId !== undefined) return null;

  const sender = asRecord(msg.sender);
  if (sender?.bot === true) return null;

  const peerId = idString(msg.chatId ?? sender?.id ?? peer?.userId);
  const id = idString(msg.id);
  const text = cleanText(msg.message ?? msg.text);
  const sentAt = Number(msg.date);
  if (!PEER.test(peerId) || !PEER.test(id) || !text) return null;
  if (!Number.isInteger(sentAt) || sentAt <= 0 || sentAt > 8_640_000_000_000) {
    return null;
  }

  const peerName = displayName(sender);
  const peerUsername = username(sender);
  return {
    id,
    peerId,
    out: msg.out === true,
    sentAt,
    text,
    ...(peerName ? { peerName } : {}),
    ...(peerUsername ? { peerUsername } : {}),
  };
}
