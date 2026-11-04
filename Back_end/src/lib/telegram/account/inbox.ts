/**
 * Leitura e resposta do chat Telegram no espaço. Toda consulta filtra
 * tenant + espaço + conta MTProto. O texto enviado reserva a chave de
 * idempotência antes de chamar o gateway, para o duplo clique não mandar duas.
 */

import { Prisma } from "@prisma/client";
import { prisma } from "@backend/lib/prisma";
import { NotFoundError } from "@backend/lib/api-errors";
import { getProviderForAccount } from "@backend/lib/channels/registry";
import type { SpaceId } from "@backend/lib/spaces/config";
import { tgStatus } from "./gateway";

const PEER = /^[0-9]{1,20}$/;
const PAGE = 50;

export interface TgConversationSummary {
  peerId: string;
  name: string;
  handle: string | null;
  preview: string;
  lastMessageAt: string | null;
  unreadCount: number;
}

export interface TgInboxMessage {
  id: string;
  externalId: string;
  direction: "INBOUND" | "OUTBOUND";
  text: string;
  sentAt: string;
  senderName: string | null;
  deliveryStatus: string;
}

function isUnique(err: unknown): boolean {
  return (
    err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002"
  );
}

async function mtprotoAccount(tenantId: string, space: string) {
  return prisma.channelAccount.findFirst({
    where: {
      tenantId,
      space,
      channel: "TELEGRAM",
      provider: "TELEGRAM_MTPROTO",
      active: true,
    },
  });
}

export async function telegramAccountConnected(
  tenantId: string,
  account: string,
): Promise<boolean> {
  try {
    const { state } = await tgStatus(tenantId, account);
    return state.status === "connected";
  } catch {
    return false;
  }
}

export async function listTelegramConversations(
  tenantId: string,
  space: SpaceId,
): Promise<TgConversationSummary[]> {
  const account = await mtprotoAccount(tenantId, space);
  if (!account) return [];
  const rows = await prisma.conversation.findMany({
    where: { tenantId, space, channelAccountId: account.id },
    orderBy: [{ lastMessageAt: "desc" }, { id: "desc" }],
    take: PAGE,
    include: {
      contact: { select: { name: true, handle: true } },
      messages: {
        orderBy: { sentAt: "desc" },
        take: 1,
        select: { text: true },
      },
    },
  });
  return rows.map((row) => ({
    peerId: row.externalId,
    name: row.contact?.name || row.subject || row.externalId,
    handle: row.contact?.handle ?? null,
    preview: (row.messages[0]?.text ?? "").slice(0, 140),
    lastMessageAt: row.lastMessageAt?.toISOString() ?? null,
    unreadCount: row.unreadCount,
  }));
}

export async function listTelegramMessages(
  tenantId: string,
  space: SpaceId,
  peerId: string,
  cursor?: string,
): Promise<{ messages: TgInboxMessage[]; nextCursor: string | null }> {
  if (!PEER.test(peerId)) throw new NotFoundError("Conversa não encontrada.");
  const account = await mtprotoAccount(tenantId, space);
  if (!account) return { messages: [], nextCursor: null };
  const conversation = await prisma.conversation.findFirst({
    where: {
      tenantId,
      space,
      channelAccountId: account.id,
      externalId: peerId,
    },
  });
  if (!conversation) return { messages: [], nextCursor: null };
  const cursorDate = cursor ? new Date(cursor) : null;
  const rows = await prisma.message.findMany({
    where: {
      tenantId,
      space,
      conversationId: conversation.id,
      ...(cursorDate && !Number.isNaN(cursorDate.getTime())
        ? { sentAt: { lt: cursorDate } }
        : {}),
    },
    orderBy: { sentAt: "desc" },
    take: PAGE,
  });
  if (!cursor) {
    await prisma.conversation.updateMany({
      where: { id: conversation.id, tenantId, space },
      data: { unreadCount: 0 },
    });
  }
  const oldest = rows[rows.length - 1];
  return {
    messages: rows
      .slice()
      .reverse()
      .map((row) => ({
        id: row.id,
        externalId: row.externalId,
        direction: row.direction,
        text: row.text,
        sentAt: row.sentAt.toISOString(),
        senderName: row.senderName,
        deliveryStatus: row.deliveryStatus,
      })),
    nextCursor:
      rows.length === PAGE && oldest ? oldest.sentAt.toISOString() : null,
  };
}

async function conversationForPeer(
  tenantId: string,
  space: string,
  channelAccountId: string,
  peerId: string,
) {
  const contact = await prisma.contact.upsert({
    where: {
      channelAccountId_externalId: { channelAccountId, externalId: peerId },
    },
    create: { tenantId, space, channelAccountId, externalId: peerId },
    update: {},
  });
  return prisma.conversation.upsert({
    where: {
      channelAccountId_externalId: { channelAccountId, externalId: peerId },
    },
    create: {
      tenantId,
      space,
      channelAccountId,
      contactId: contact.id,
      externalId: peerId,
    },
    update: { contactId: contact.id },
  });
}

function toInbox(row: {
  id: string;
  externalId: string;
  direction: "INBOUND" | "OUTBOUND";
  text: string;
  sentAt: Date;
  senderName: string | null;
  deliveryStatus: string;
}): TgInboxMessage {
  return {
    id: row.id,
    externalId: row.externalId,
    direction: row.direction,
    text: row.text,
    sentAt: row.sentAt.toISOString(),
    senderName: row.senderName,
    deliveryStatus: row.deliveryStatus,
  };
}

/** Reserva, envia e grava. A mesma chave devolve a mensagem já criada. */
export async function sendTelegramText(input: {
  tenantId: string;
  space: SpaceId;
  peerId: string;
  text: string;
  idempotencyKey: string;
  userId: string;
  userName: string | null;
}): Promise<TgInboxMessage> {
  if (!PEER.test(input.peerId)) {
    throw new NotFoundError("Conversa não encontrada.");
  }
  const account = await mtprotoAccount(input.tenantId, input.space);
  if (!account) throw new NotFoundError("Conta do Telegram não conectada.");
  const conversation = await conversationForPeer(
    input.tenantId,
    input.space,
    account.id,
    input.peerId,
  );
  const existing = await prisma.message.findFirst({
    where: {
      tenantId: input.tenantId,
      space: input.space,
      conversationId: conversation.id,
      idempotencyKey: input.idempotencyKey,
    },
  });
  if (existing) return toInbox(existing);

  let reserved: { id: string };
  try {
    reserved = await prisma.message.create({
      data: {
        tenantId: input.tenantId,
        space: input.space,
        channelAccountId: account.id,
        conversationId: conversation.id,
        externalId: `local:${input.idempotencyKey}`,
        direction: "OUTBOUND",
        sentAt: new Date(),
        text: input.text,
        type: "text",
        deliveryStatus: "PENDING",
        senderUserId: input.userId,
        senderName: input.userName,
        senderType: "agent",
        idempotencyKey: input.idempotencyKey,
      },
      select: { id: true },
    });
  } catch (err) {
    if (!isUnique(err)) throw err;
    const raced = await prisma.message.findFirst({
      where: {
        conversationId: conversation.id,
        idempotencyKey: input.idempotencyKey,
      },
    });
    if (!raced) throw err;
    return toInbox(raced);
  }

  try {
    const provider = getProviderForAccount(account);
    const sent = await provider.sendText({
      recipientId: input.peerId,
      text: input.text,
      sender: {
        userId: input.userId,
        userName: input.userName ?? undefined,
        type: "agent",
      },
    });
    const sentAt = new Date(sent.timestamp * 1000);
    const saved = await prisma.$transaction(async (tx) => {
      const real = await tx.message.findUnique({
        where: {
          conversationId_externalId: {
            conversationId: conversation.id,
            externalId: sent.id,
          },
        },
      });
      if (real && real.id !== reserved.id) {
        await tx.message.delete({ where: { id: reserved.id } });
        return tx.message.update({
          where: { id: real.id },
          data: {
            idempotencyKey: input.idempotencyKey,
            senderUserId: input.userId,
            senderName: input.userName,
            senderType: "agent",
            deliveryStatus: "SENT",
            text: input.text,
          },
        });
      }
      return tx.message.update({
        where: { id: reserved.id },
        data: {
          externalId: sent.id,
          sentAt,
          deliveryStatus: "SENT",
        },
      });
    });
    await prisma.conversation.updateMany({
      where: {
        id: conversation.id,
        tenantId: input.tenantId,
        space: input.space,
      },
      data: { lastMessageAt: saved.sentAt },
    });
    return toInbox(saved);
  } catch (err) {
    await prisma.message.updateMany({
      where: { id: reserved.id, tenantId: input.tenantId, space: input.space },
      data: { deliveryStatus: "FAILED" },
    });
    throw err;
  }
}
