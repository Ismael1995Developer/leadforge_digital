import { Prisma } from "@prisma/client";
import { BadRequestError } from "@/lib/api";
import { prisma } from "@/lib/prisma";
import { isSpaceId, type SpaceId } from "@/lib/spaces/config";
import {
  touchInboxOnChat,
  touchInboxOnMessage,
  type WaAwayReplyJob,
} from "@/lib/whatsapp/inbox/repository";
import type {
  WaChat,
  WaContact,
  WaLinkPreview,
  WaMessage,
  WaMessageType,
  WaReaction,
} from "./types";

const TENANT_ID = "leadforge";

export type WaSyncPayload =
  | { type: "contact"; account: string; contact: WaContact }
  | { type: "chat"; account: string; chat: WaChat }
  | { type: "message"; account: string; message: WaMessage }
  | { type: "chat-deleted"; account: string; chatId: string }
  | {
      type: "snapshot";
      account: string;
      contacts?: WaContact[];
      chats?: WaChat[];
      messages?: WaMessage[];
      deletedChatIds?: string[];
    };

export interface WaSyncResult {
  contacts: number;
  chats: number;
  messages: number;
  deletedChats: number;
  awayReplies: WaAwayReplyJob[];
}

function emptyResult(): WaSyncResult {
  return {
    contacts: 0,
    chats: 0,
    messages: 0,
    deletedChats: 0,
    awayReplies: [],
  };
}

function accountOf(account: string): SpaceId {
  if (!isSpaceId(account)) {
    throw new BadRequestError("Conta de WhatsApp inválida.");
  }
  return account;
}

function jsonOrNull(
  value: unknown,
): Prisma.InputJsonValue | typeof Prisma.JsonNull {
  if (value === undefined || value === null) return Prisma.JsonNull;
  return value as Prisma.InputJsonValue;
}

function jsonArray<T>(value: Prisma.JsonValue | null): T[] | undefined {
  return Array.isArray(value) ? (value as T[]) : undefined;
}

function jsonObject<T>(value: Prisma.JsonValue | null): T | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return undefined;
  }
  return value as T;
}

async function syncContact(space: SpaceId, contact: WaContact): Promise<void> {
  if (!contact.id) return;
  await prisma.waSyncedContact.upsert({
    where: {
      tenantId_space_jid: {
        tenantId: TENANT_ID,
        space,
        jid: contact.id,
      },
    },
    create: {
      tenantId: TENANT_ID,
      space,
      jid: contact.id,
      name: contact.name ?? null,
      notify: contact.notify ?? null,
    },
    update: {
      name: contact.name ?? null,
      notify: contact.notify ?? null,
    },
  });
}

async function syncChat(space: SpaceId, chat: WaChat): Promise<void> {
  if (!chat.id) return;
  await prisma.waSyncedChat.upsert({
    where: {
      tenantId_space_jid: {
        tenantId: TENANT_ID,
        space,
        jid: chat.id,
      },
    },
    create: {
      tenantId: TENANT_ID,
      space,
      jid: chat.id,
      name: chat.name,
      unread: chat.unread,
      timestamp: chat.timestamp,
      lastText: chat.lastText,
      lastFromMe: chat.lastFromMe,
      isGroup: chat.isGroup,
      muted: Boolean(chat.muted),
      pinned: Boolean(chat.pinned),
      archived: Boolean(chat.archived),
      customName: chat.customName ?? null,
    },
    update: {
      name: chat.name,
      unread: chat.unread,
      timestamp: chat.timestamp,
      lastText: chat.lastText,
      lastFromMe: chat.lastFromMe,
      isGroup: chat.isGroup,
      muted: Boolean(chat.muted),
      pinned: Boolean(chat.pinned),
      archived: Boolean(chat.archived),
      customName: chat.customName ?? null,
    },
  });
  await touchInboxOnChat(space, chat);
}

async function syncMessage(
  space: SpaceId,
  message: WaMessage,
): Promise<WaAwayReplyJob | null> {
  if (!message.id || !message.chatId) return null;
  await prisma.waSyncedMessage.upsert({
    where: {
      tenantId_space_chatJid_messageId: {
        tenantId: TENANT_ID,
        space,
        chatJid: message.chatId,
        messageId: message.id,
      },
    },
    create: {
      tenantId: TENANT_ID,
      space,
      chatJid: message.chatId,
      messageId: message.id,
      fromMe: message.fromMe,
      timestamp: message.timestamp,
      text: message.text,
      type: message.type,
      pushName: message.pushName ?? null,
      mimetype: message.mimetype ?? null,
      fileName: message.fileName ?? null,
      ackStatus: message.ackStatus ?? null,
      quotedId: message.quotedId ?? null,
      quotedText: message.quotedText ?? null,
      quotedFromMe: message.quotedFromMe ?? null,
      quotedType: message.quotedType ?? null,
      deleted: Boolean(message.deleted),
      reactions: jsonOrNull(message.reactions),
      linkPreview: jsonOrNull(message.linkPreview),
    },
    update: {
      fromMe: message.fromMe,
      timestamp: message.timestamp,
      text: message.text,
      type: message.type,
      pushName: message.pushName ?? null,
      mimetype: message.mimetype ?? null,
      fileName: message.fileName ?? null,
      ackStatus: message.ackStatus ?? null,
      quotedId: message.quotedId ?? null,
      quotedText: message.quotedText ?? null,
      quotedFromMe: message.quotedFromMe ?? null,
      quotedType: message.quotedType ?? null,
      deleted: Boolean(message.deleted),
      reactions: jsonOrNull(message.reactions),
      linkPreview: jsonOrNull(message.linkPreview),
    },
  });
  return touchInboxOnMessage(space, message);
}

async function syncChatDeleted(space: SpaceId, chatId: string): Promise<void> {
  if (!chatId) return;
  await prisma.$transaction([
    prisma.waSyncedMessage.deleteMany({
      where: { tenantId: TENANT_ID, space, chatJid: chatId },
    }),
    prisma.waSyncedChat.deleteMany({
      where: { tenantId: TENANT_ID, space, jid: chatId },
    }),
  ]);
}

export async function syncWhatsAppPayload(
  payload: WaSyncPayload,
): Promise<WaSyncResult> {
  const space = accountOf(payload.account);
  const result = emptyResult();

  if (payload.type === "contact") {
    await syncContact(space, payload.contact);
    result.contacts = 1;
    return result;
  }

  if (payload.type === "chat") {
    await syncChat(space, payload.chat);
    result.chats = 1;
    return result;
  }

  if (payload.type === "message") {
    const away = await syncMessage(space, payload.message);
    if (away) result.awayReplies.push(away);
    result.messages = 1;
    return result;
  }

  if (payload.type === "chat-deleted") {
    await syncChatDeleted(space, payload.chatId);
    result.deletedChats = 1;
    return result;
  }

  for (const contact of payload.contacts ?? []) {
    await syncContact(space, contact);
    result.contacts++;
  }
  for (const chat of payload.chats ?? []) {
    await syncChat(space, chat);
    result.chats++;
  }
  for (const message of payload.messages ?? []) {
    const away = await syncMessage(space, message);
    if (away) result.awayReplies.push(away);
    result.messages++;
  }
  for (const chatId of payload.deletedChatIds ?? []) {
    await syncChatDeleted(space, chatId);
    result.deletedChats++;
  }

  return result;
}

type SyncedChatRow = {
  jid: string;
  name: string;
  unread: number;
  timestamp: number;
  lastText: string;
  lastFromMe: boolean;
  isGroup: boolean;
  muted: boolean;
  pinned: boolean;
  archived: boolean;
  customName: string | null;
};

type SyncedMessageRow = {
  chatJid: string;
  messageId: string;
  fromMe: boolean;
  timestamp: number;
  text: string;
  type: string;
  pushName: string | null;
  mimetype: string | null;
  fileName: string | null;
  ackStatus: number | null;
  quotedId: string | null;
  quotedText: string | null;
  quotedFromMe: boolean | null;
  quotedType: string | null;
  deleted: boolean;
  reactions: Prisma.JsonValue | null;
  linkPreview: Prisma.JsonValue | null;
};

function toWaChat(row: SyncedChatRow): WaChat {
  return {
    id: row.jid,
    name: row.name,
    unread: row.unread,
    timestamp: row.timestamp,
    lastText: row.lastText,
    lastFromMe: row.lastFromMe,
    isGroup: row.isGroup,
    muted: row.muted,
    pinned: row.pinned,
    archived: row.archived,
    customName: row.customName ?? undefined,
  };
}

function toWaMessage(row: SyncedMessageRow): WaMessage {
  return {
    id: row.messageId,
    chatId: row.chatJid,
    fromMe: row.fromMe,
    timestamp: row.timestamp,
    text: row.text,
    type: row.type as WaMessageType,
    pushName: row.pushName ?? undefined,
    mimetype: row.mimetype ?? undefined,
    fileName: row.fileName ?? undefined,
    ackStatus: row.ackStatus ?? undefined,
    quotedId: row.quotedId ?? undefined,
    quotedText: row.quotedText ?? undefined,
    quotedFromMe: row.quotedFromMe ?? undefined,
    quotedType: (row.quotedType as WaMessageType | null) ?? undefined,
    deleted: row.deleted,
    reactions: jsonArray<WaReaction>(row.reactions),
    linkPreview: jsonObject<WaLinkPreview>(row.linkPreview),
  };
}

export async function listSyncedChats(account: string): Promise<WaChat[]> {
  const space = accountOf(account);
  const rows = await prisma.waSyncedChat.findMany({
    where: { tenantId: TENANT_ID, space },
    orderBy: [{ timestamp: "desc" }, { updatedAt: "desc" }],
  });
  return rows.map(toWaChat);
}

export async function listSyncedMessages(
  account: string,
  jid: string,
  limit: number,
): Promise<WaMessage[]> {
  const space = accountOf(account);
  const safeLimit = Math.max(1, Math.min(500, Math.floor(limit) || 50));
  const rows = await prisma.waSyncedMessage.findMany({
    where: { tenantId: TENANT_ID, space, chatJid: jid },
    orderBy: [{ timestamp: "desc" }, { updatedAt: "desc" }],
    take: safeLimit,
  });
  return rows.reverse().map(toWaMessage);
}
