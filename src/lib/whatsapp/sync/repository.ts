/**
 * Espelho durável (Postgres) das conversas/mensagens/contatos de WhatsApp.
 * Alimentado pelo webhook de sync (ver route.ts) — upsert idempotente, nunca
 * reimplementa regra de negócio (nomes, contagem de não-lidas etc. já vêm
 * calculados do gateway). Também expõe as leituras usadas pelas rotas
 * chats/messages/contacts do painel (ver src/app/api/painel/whatsapp).
 */

import { prisma } from "@/lib/prisma";
import type {
  Prisma,
  WaChat as WaChatRow,
  WaContact as WaContactRow,
  WaMessage as WaMessageRow,
} from "@prisma/client";
import type {
  WaChat,
  WaContact,
  WaLinkPreview,
  WaMessage,
  WaMessageType,
  WaReaction,
} from "@/lib/whatsapp/types";
import type { WaSyncBatch } from "./types";

const TENANT_ID = "leadforge";

/**
 * Status de entrega só avança, nunca regride — updates do Baileys podem
 * chegar fora de ordem (ex.: "lida" antes de "entregue" se o replay do
 * webhook atrasar). Sem `incoming`, mantém o que já está gravado.
 */
export function nextAckStatus(
  existing: number | null,
  incoming: number | undefined,
): number | null {
  if (incoming === undefined) return existing;
  return Math.max(existing ?? 0, incoming);
}

// ---------------------------------------------------------------------------
// Ingestão (webhook do gateway)
// ---------------------------------------------------------------------------

export async function ingestSyncBatch(batch: WaSyncBatch): Promise<void> {
  const space = batch.account;

  await prisma.$transaction(async (tx) => {
    for (const c of batch.contacts) {
      await tx.waContact.upsert({
        where: {
          tenantId_space_jid: { tenantId: TENANT_ID, space, jid: c.id },
        },
        create: {
          tenantId: TENANT_ID,
          space,
          jid: c.id,
          name: c.name ?? null,
          notify: c.notify ?? null,
        },
        update: {
          name: c.name ?? null,
          notify: c.notify ?? null,
        },
      });
    }

    // Guarda o id interno de cada chat já processado neste lote — evita
    // reconsultar o mesmo jid ao resolver as mensagens logo abaixo.
    const chatRowIdByJid = new Map<string, string>();
    for (const c of batch.chats) {
      const row = await tx.waChat.upsert({
        where: {
          tenantId_space_jid: { tenantId: TENANT_ID, space, jid: c.id },
        },
        create: {
          tenantId: TENANT_ID,
          space,
          jid: c.id,
          name: c.name,
          isGroup: c.isGroup,
          unread: c.unread,
          lastText: c.lastText,
          lastFromMe: c.lastFromMe,
          lastMessageAt: new Date(c.timestamp * 1000),
          muted: c.muted ?? false,
          pinned: c.pinned ?? false,
          archived: c.archived ?? false,
          customName: c.customName ?? null,
        },
        update: {
          name: c.name,
          isGroup: c.isGroup,
          unread: c.unread,
          lastText: c.lastText,
          lastFromMe: c.lastFromMe,
          lastMessageAt: new Date(c.timestamp * 1000),
          muted: c.muted ?? false,
          pinned: c.pinned ?? false,
          archived: c.archived ?? false,
          customName: c.customName ?? null,
        },
        select: { id: true },
      });
      chatRowIdByJid.set(c.id, row.id);
    }

    if (batch.deletedChatJids.length > 0) {
      await tx.waChat.updateMany({
        where: {
          tenantId: TENANT_ID,
          space,
          jid: { in: batch.deletedChatJids },
        },
        data: { deletedAt: new Date() },
      });
    }

    for (const m of batch.messages) {
      let chatRowId = chatRowIdByJid.get(m.chatId);
      if (!chatRowId) {
        // Mensagem chegou sem o chat correspondente no mesmo lote (não
        // deveria acontecer — session.ts sempre emite chat+message juntos —
        // mas o FK exige uma linha existente, então criamos um placeholder
        // mínimo em vez de perder a mensagem).
        const chat = await tx.waChat.upsert({
          where: {
            tenantId_space_jid: { tenantId: TENANT_ID, space, jid: m.chatId },
          },
          create: {
            tenantId: TENANT_ID,
            space,
            jid: m.chatId,
            name: m.chatId,
            lastMessageAt: new Date(m.timestamp * 1000),
          },
          update: {},
          select: { id: true },
        });
        chatRowId = chat.id;
        chatRowIdByJid.set(m.chatId, chatRowId);
      }

      const existing = await tx.waMessage.findUnique({
        where: { chatRowId_waMessageId: { chatRowId, waMessageId: m.id } },
        select: { id: true, ackStatus: true, deleted: true },
      });

      if (!existing) {
        await tx.waMessage.create({
          data: {
            tenantId: TENANT_ID,
            space,
            chatRowId,
            chatJid: m.chatId,
            waMessageId: m.id,
            fromMe: m.fromMe,
            timestamp: new Date(m.timestamp * 1000),
            text: m.text,
            type: m.type,
            pushName: m.pushName ?? null,
            mimetype: m.mimetype ?? null,
            fileName: m.fileName ?? null,
            ackStatus: m.ackStatus ?? null,
            quotedId: m.quotedId ?? null,
            quotedText: m.quotedText ?? null,
            quotedFromMe: m.quotedFromMe ?? null,
            quotedType: m.quotedType ?? null,
            deleted: m.deleted ?? false,
            reactions: (m.reactions ?? undefined) as
              | Prisma.InputJsonValue
              | undefined,
            linkPreview: (m.linkPreview ?? undefined) as
              | Prisma.InputJsonValue
              | undefined,
          },
        });
      } else {
        // Conteúdo nunca muda depois de criado — só ack/deleted/reactions
        // são atualizáveis.
        await tx.waMessage.update({
          where: { id: existing.id },
          data: {
            ackStatus: nextAckStatus(existing.ackStatus, m.ackStatus),
            deleted: existing.deleted || (m.deleted ?? false),
            reactions: (m.reactions ?? undefined) as
              | Prisma.InputJsonValue
              | undefined,
          },
        });
      }
    }
  });
}

// ---------------------------------------------------------------------------
// Leitura (rotas chats/messages/contacts do painel)
// ---------------------------------------------------------------------------

export function chatToWire(row: WaChatRow): WaChat {
  return {
    id: row.jid,
    name: row.name,
    unread: row.unread,
    timestamp: row.lastMessageAt
      ? Math.floor(row.lastMessageAt.getTime() / 1000)
      : 0,
    lastText: row.lastText,
    lastFromMe: row.lastFromMe,
    isGroup: row.isGroup,
    muted: row.muted,
    pinned: row.pinned,
    archived: row.archived,
    customName: row.customName ?? undefined,
  };
}

export function contactToWire(row: WaContactRow): WaContact {
  return {
    id: row.jid,
    name: row.name ?? undefined,
    notify: row.notify ?? undefined,
  };
}

export function messageToWire(row: WaMessageRow): WaMessage {
  return {
    id: row.waMessageId,
    chatId: row.chatJid,
    fromMe: row.fromMe,
    timestamp: Math.floor(row.timestamp.getTime() / 1000),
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
    reactions: (row.reactions as unknown as WaReaction[] | null) ?? undefined,
    linkPreview:
      (row.linkPreview as unknown as WaLinkPreview | null) ?? undefined,
  };
}

/** Conversas não-arquivadas e arquivadas (o client filtra a exibição); exclui soft-deleted. */
export async function listChats(space: string): Promise<WaChat[]> {
  const rows = await prisma.waChat.findMany({
    where: { tenantId: TENANT_ID, space, deletedAt: null },
    orderBy: { lastMessageAt: "desc" },
  });
  return rows.map(chatToWire);
}

/** Mesmo filtro/ordenação de gateway/src/store.ts `getContacts()`. */
export async function listContacts(space: string): Promise<WaContact[]> {
  const rows = await prisma.waContact.findMany({
    where: {
      tenantId: TENANT_ID,
      space,
      jid: { endsWith: "@s.whatsapp.net" },
      OR: [{ name: { not: null } }, { notify: { not: null } }],
    },
  });
  return rows
    .map(contactToWire)
    .sort((a, b) =>
      (a.name || a.notify || a.id).localeCompare(b.name || b.notify || b.id),
    );
}

/** Últimas `limit` mensagens da conversa, em ordem crescente de tempo. */
export async function listMessages(
  space: string,
  jid: string,
  limit = 50,
): Promise<WaMessage[]> {
  const chat = await prisma.waChat.findUnique({
    where: { tenantId_space_jid: { tenantId: TENANT_ID, space, jid } },
    select: { id: true },
  });
  if (!chat) return [];
  const rows = await prisma.waMessage.findMany({
    where: { chatRowId: chat.id },
    orderBy: { timestamp: "desc" },
    take: limit,
  });
  return rows.map(messageToWire).reverse();
}
