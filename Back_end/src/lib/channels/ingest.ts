/**
 * Gravação da conta Telegram (MTProto) em Contact/Conversation/Message.
 * O dual-write do WhatsApp (`sync.ts`) não passa por aqui: o caminho dele
 * permanece o que já está em produção.
 *
 * O tenant e o espaço vêm da conta já conferida pelo chamador. Um lote cujo
 * par provedor+espaço já pertence a outro tenant é recusado, sem gravar.
 */

import { Prisma } from "@prisma/client";
import { prisma } from "@backend/lib/prisma";
import type { InboundMessage } from "./inbound";

export class IngestScopeError extends Error {
  constructor() {
    super("Conta de canal fora do tenant ou do espaço.");
    this.name = "IngestScopeError";
  }
}

export interface IngestItem {
  direction: "INBOUND" | "OUTBOUND";
  message: InboundMessage;
  senderUserId?: string;
  senderName?: string;
  idempotencyKey?: string;
}

function isUnique(err: unknown): boolean {
  return (
    err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002"
  );
}

async function accountFor(tenantId: string, space: string) {
  const where = {
    provider_externalId: {
      provider: "TELEGRAM_MTPROTO" as const,
      externalId: space,
    },
  };
  const existing = await prisma.channelAccount.findUnique({ where });
  if (existing) {
    if (existing.tenantId !== tenantId || existing.space !== space) {
      throw new IngestScopeError();
    }
    if (!existing.active) {
      await prisma.channelAccount.update({
        where: { id: existing.id },
        data: { active: true },
      });
    }
    return existing;
  }
  const tenant = await prisma.tenant.findFirst({
    where: { id: tenantId, active: true },
    select: { id: true },
  });
  if (!tenant) throw new IngestScopeError();
  try {
    return await prisma.channelAccount.create({
      data: {
        tenantId,
        space,
        channel: "TELEGRAM",
        provider: "TELEGRAM_MTPROTO",
        externalId: space,
        displayName: space,
        active: true,
      },
    });
  } catch (err) {
    if (!isUnique(err)) throw err;
    const raced = await prisma.channelAccount.findUnique({ where });
    if (!raced || raced.tenantId !== tenantId || raced.space !== space) {
      throw new IngestScopeError();
    }
    return raced;
  }
}

async function persistOne(
  tenantId: string,
  space: string,
  channelAccountId: string,
  item: IngestItem,
): Promise<"created" | "duplicate"> {
  const { message, direction } = item;
  return prisma.$transaction(async (tx) => {
    const contact = await tx.contact.upsert({
      where: {
        channelAccountId_externalId: {
          channelAccountId,
          externalId: message.contactExternalId,
        },
      },
      create: {
        tenantId,
        space,
        channelAccountId,
        externalId: message.contactExternalId,
        name: message.contactDisplay.name ?? null,
        handle: message.contactDisplay.handle ?? null,
      },
      update: {
        ...(message.contactDisplay.name
          ? { name: message.contactDisplay.name }
          : {}),
        ...(message.contactDisplay.handle
          ? { handle: message.contactDisplay.handle }
          : {}),
      },
    });
    const conversation = await tx.conversation.upsert({
      where: {
        channelAccountId_externalId: {
          channelAccountId,
          externalId: message.conversationExternalId,
        },
      },
      create: {
        tenantId,
        space,
        channelAccountId,
        contactId: contact.id,
        externalId: message.conversationExternalId,
        subject: message.contactDisplay.name ?? null,
        lastMessageAt: message.sentAt,
        unreadCount: 0,
      },
      update: {
        contactId: contact.id,
        ...(message.contactDisplay.name
          ? { subject: message.contactDisplay.name }
          : {}),
      },
    });
    const already = await tx.message.findUnique({
      where: {
        conversationId_externalId: {
          conversationId: conversation.id,
          externalId: message.externalId,
        },
      },
      select: { id: true },
    });
    if (already) return "duplicate";
    try {
      await tx.message.create({
        data: {
          tenantId,
          space,
          channelAccountId,
          conversationId: conversation.id,
          externalId: message.externalId,
          direction,
          sentAt: message.sentAt,
          text: message.text,
          type: message.type,
          deliveryStatus: direction === "OUTBOUND" ? "SENT" : "DELIVERED",
          senderUserId: item.senderUserId ?? null,
          senderName: item.senderName ?? null,
          senderType: item.senderUserId ? "agent" : null,
          idempotencyKey: item.idempotencyKey ?? null,
        },
      });
    } catch (err) {
      if (isUnique(err)) return "duplicate";
      throw err;
    }
    const newer =
      !conversation.lastMessageAt ||
      message.sentAt > conversation.lastMessageAt;
    await tx.conversation.update({
      where: { id: conversation.id },
      data: {
        ...(newer ? { lastMessageAt: message.sentAt } : {}),
        ...(direction === "INBOUND" ? { unreadCount: { increment: 1 } } : {}),
      },
    });
    return "created";
  });
}

export async function ingestTelegramMessages(input: {
  tenantId: string;
  space: string;
  items: IngestItem[];
}): Promise<{ stored: number; duplicates: number }> {
  if (input.items.length === 0) return { stored: 0, duplicates: 0 };
  const account = await accountFor(input.tenantId, input.space);
  let stored = 0;
  let duplicates = 0;
  for (const item of input.items) {
    const result = await persistOne(
      input.tenantId,
      input.space,
      account.id,
      item,
    );
    if (result === "created") stored += 1;
    else duplicates += 1;
  }
  return { stored, duplicates };
}
