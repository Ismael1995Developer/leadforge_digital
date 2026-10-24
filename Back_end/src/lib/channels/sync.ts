import { Prisma } from "@prisma/client";
import { prisma } from "@backend/lib/prisma";
import type { WaSyncBatch } from "@backend/lib/whatsapp/sync/types";
import type { WaMessage } from "@backend/lib/whatsapp/types";

const WRITE_CHUNK = 150;

function chunks<T>(items: T[]): T[][] {
  const result: T[][] = [];
  for (let index = 0; index < items.length; index += WRITE_CHUNK) {
    result.push(items.slice(index, index + WRITE_CHUNK));
  }
  return result;
}

function deliveryStatus(
  message: WaMessage,
): "UNKNOWN" | "PENDING" | "SENT" | "DELIVERED" | "READ" {
  const ack = message.ackStatus ?? 0;
  if (ack >= 4) return "READ";
  if (ack === 3) return "DELIVERED";
  if (ack === 2) return "SENT";
  if (ack === 1) return "PENDING";
  return "UNKNOWN";
}

/**
 * Dual-write temporário da migração Wa* -> modelos omnichannel. As tabelas
 * legadas continuam sendo a fonte de leitura da UI durante a Fase 1.
 */
export async function ingestGenericChannelBatch(
  tenantId: string,
  batch: WaSyncBatch,
): Promise<void> {
  const space = batch.account;
  const account = await prisma.channelAccount.upsert({
    where: {
      provider_externalId: {
        provider: "WHATSAPP_GATEWAY",
        externalId: space,
      },
    },
    create: {
      tenantId,
      space,
      channel: "WHATSAPP",
      provider: "WHATSAPP_GATEWAY",
      externalId: space,
      displayName: space,
    },
    update: { tenantId, space, active: true },
  });

  for (const part of chunks(batch.contacts)) {
    await prisma.$transaction(
      part.map((contact) =>
        prisma.contact.upsert({
          where: {
            channelAccountId_externalId: {
              channelAccountId: account.id,
              externalId: contact.id,
            },
          },
          create: {
            tenantId,
            space,
            channelAccountId: account.id,
            externalId: contact.id,
            name: contact.name ?? contact.notify ?? null,
            phone: contact.id.split("@")[0] || null,
          },
          update: {
            name: contact.name ?? contact.notify ?? undefined,
          },
        }),
      ),
    );
  }

  const knownContacts = await prisma.contact.findMany({
    where: {
      channelAccountId: account.id,
      externalId: { in: batch.chats.map((chat) => chat.id) },
    },
    select: { id: true, externalId: true },
  });
  const contactByExternalId = new Map(
    knownContacts.map((contact) => [contact.externalId, contact.id]),
  );

  for (const part of chunks(batch.chats)) {
    await prisma.$transaction(
      part.map((chat) =>
        prisma.conversation.upsert({
          where: {
            channelAccountId_externalId: {
              channelAccountId: account.id,
              externalId: chat.id,
            },
          },
          create: {
            tenantId,
            space,
            channelAccountId: account.id,
            contactId: contactByExternalId.get(chat.id),
            externalId: chat.id,
            subject: chat.customName || chat.name,
            unreadCount: chat.unread,
            lastMessageAt: new Date(chat.timestamp * 1000),
          },
          update: {
            contactId: contactByExternalId.get(chat.id),
            subject: chat.customName || chat.name,
            unreadCount: chat.unread,
            lastMessageAt: new Date(chat.timestamp * 1000),
          },
        }),
      ),
    );
  }

  const messageChatIds = [...new Set(batch.messages.map((m) => m.chatId))];
  const conversations = await prisma.conversation.findMany({
    where: {
      channelAccountId: account.id,
      externalId: { in: messageChatIds },
    },
    select: { id: true, externalId: true },
  });
  const conversationByExternalId = new Map(
    conversations.map((conversation) => [
      conversation.externalId,
      conversation.id,
    ]),
  );

  for (const part of chunks(batch.messages)) {
    const operations = part.flatMap((message) => {
      const conversationId = conversationByExternalId.get(message.chatId);
      if (!conversationId) return [];
      const payload = {
        mimetype: message.mimetype ?? null,
        fileName: message.fileName ?? null,
        quotedId: message.quotedId ?? null,
        deleted: message.deleted ?? false,
        reactions: message.reactions ?? null,
        linkPreview: message.linkPreview ?? null,
      } as Prisma.InputJsonValue;
      return [
        prisma.message.upsert({
          where: {
            conversationId_externalId: {
              conversationId,
              externalId: message.id,
            },
          },
          create: {
            tenantId,
            space,
            channelAccountId: account.id,
            conversationId,
            externalId: message.id,
            direction: message.fromMe ? "OUTBOUND" : "INBOUND",
            sentAt: new Date(message.timestamp * 1000),
            text: message.text,
            type: message.type,
            deliveryStatus: deliveryStatus(message),
            payload,
          },
          update: {
            deliveryStatus: deliveryStatus(message),
            payload,
          },
        }),
      ];
    });
    if (operations.length > 0) await prisma.$transaction(operations);
  }

  if (batch.deletedChatJids.length > 0) {
    await prisma.conversation.updateMany({
      where: {
        channelAccountId: account.id,
        externalId: { in: batch.deletedChatJids },
      },
      data: { status: "CLOSED" },
    });
  }
}
