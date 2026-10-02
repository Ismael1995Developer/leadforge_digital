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
  WaMessageSenderType,
  WaMessageType,
  WaReaction,
} from "@/lib/whatsapp/types";
import type { WaSyncBatch } from "./types";
import { ingestGenericChannelBatch } from "@/lib/channels/sync";
import { resolveTenantIdForChannelAccount } from "@/lib/tenant/context";
import { mergeInboxConversation } from "../inbox/repository";

/**
 * Itens por rodada de escrita. A ingestão inteira já rodou dentro de uma única
 * `$transaction` interativa, com um `findUnique` + um `create` por mensagem —
 * um backfill de histórico (milhares de mensagens) passava fácil do timeout
 * padrão de 5s do Prisma, a transação inteira era desfeita e o lote sumia sem
 * deixar rastro no painel. Agora o trabalho é fatiado e feito em massa.
 */
const WRITE_CHUNK = 200;

function chunk<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    out.push(items.slice(i, i + size));
  }
  return out;
}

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
  const tenantId = await resolveTenantIdForChannelAccount(space);

  // Cada etapa é idempotente por si só (upsert por chave única), então não há
  // nada a desfazer em conjunto: se uma falhar no meio, o gateway reenvia o
  // mesmo lote e o resultado final é o mesmo. As correspondências @lid vêm
  // antes de tudo: as mensagens do lote já pertencem à conversa do número.
  await mergeChatAliases(tenantId, space, batch.jidAliases ?? []);
  await ingestContacts(tenantId, space, batch.contacts);
  const chatRowIdByJid = await ingestChats(tenantId, space, batch.chats);
  await softDeleteChats(tenantId, space, batch.deletedChatJids);
  await ingestMessages(tenantId, space, batch.messages, chatRowIdByJid);

  // Dual-write experimental para os modelos genéricos de canal (Fase 1, ver
  // docs/architecture/phase-1-foundation.md) — a inbox ainda lê só dos
  // modelos legados acima. Uma falha aqui não pode derrubar a ingestão que
  // já foi persistida com sucesso: sem este isolamento, o webhook respondia
  // erro mesmo com os dados corretos já gravados, e o SyncClient do gateway
  // reenfileirava o mesmo lote na frente da fila (nunca avançava para os
  // itens seguintes), travando toda sincronização nova daquela conta até o
  // gateway reiniciar.
  try {
    await ingestGenericChannelBatch(tenantId, batch);
  } catch (err) {
    console.error(
      `[whatsapp-sync] dual-write genérico falhou para "${space}" (ingestão legada já persistida, seguindo sem bloquear):`,
      err,
    );
  }
}

/**
 * Junta a conversa `@lid` (`from`) na do número (`to`) — o gateway manda o par
 * quando aprende que são a mesma pessoa, e reenvia todos a cada reconexão
 * (é o que junta também as duplicatas de antes desta correção).
 *
 * Nada é apagado: as mensagens mudam de conversa (as que já existem no
 * destino ficam na de origem), a conversa `@lid` fica arquivada (soft delete)
 * e o atendimento — status, notas, histórico — vai junto. A prévia e as não
 * lidas só se somam na PRIMEIRA vez (a conversa de origem ainda ativa); o
 * reenvio do mesmo par não conta duas vezes.
 */
async function mergeChatAliases(
  tenantId: string,
  space: string,
  aliases: Array<{ from: string; to: string }>,
): Promise<void> {
  for (const { from, to } of aliases) {
    if (!from?.endsWith("@lid") || !to?.endsWith("@s.whatsapp.net")) continue;
    await prisma.$transaction(async (tx) => {
      const source = await tx.waChat.findUnique({
        where: { tenantId_space_jid: { tenantId, space, jid: from } },
      });
      if (source) {
        const target = await tx.waChat.upsert({
          where: { tenantId_space_jid: { tenantId, space, jid: to } },
          create: {
            tenantId,
            space,
            jid: to,
            name: source.name,
            isGroup: false,
            lastMessageAt: source.lastMessageAt,
            lastText: source.lastText,
            lastFromMe: source.lastFromMe,
            customName: source.customName,
            clientId: source.clientId,
          },
          update: {},
        });
        await tx.$executeRaw`
          UPDATE "WaMessage" m
          SET "chatRowId" = ${target.id}, "chatJid" = ${to}
          WHERE m."chatRowId" = ${source.id}
            AND NOT EXISTS (
              SELECT 1 FROM "WaMessage" d
              WHERE d."chatRowId" = ${target.id}
                AND d."waMessageId" = m."waMessageId"
            )
        `;
        if (!source.deletedAt) {
          const sourceIsNewer =
            (source.lastMessageAt?.getTime() ?? 0) >
            (target.lastMessageAt?.getTime() ?? 0);
          await tx.waChat.update({
            where: { id: target.id },
            data: {
              deletedAt: null,
              unread: target.unread + source.unread,
              customName: target.customName ?? source.customName,
              clientId: target.clientId ?? source.clientId,
              ...(sourceIsNewer
                ? {
                    lastMessageAt: source.lastMessageAt,
                    lastText: source.lastText,
                    lastFromMe: source.lastFromMe,
                  }
                : {}),
            },
          });
          await tx.waChat.update({
            where: { id: source.id },
            data: { deletedAt: new Date() },
          });
        }
      }
      await mergeInboxConversation(tx, tenantId, space, from, to);
    });
  }
}

async function ingestContacts(
  tenantId: string,
  space: string,
  contacts: WaContact[],
): Promise<void> {
  for (const part of chunk(contacts, WRITE_CHUNK)) {
    await prisma.$transaction(
      part.map((c) =>
        prisma.waContact.upsert({
          where: {
            tenantId_space_jid: { tenantId, space, jid: c.id },
          },
          create: {
            tenantId,
            space,
            jid: c.id,
            name: c.name ?? null,
            notify: c.notify ?? null,
          },
          // Update parcial de propósito: o `contacts.update` do Baileys manda
          // só o campo que mudou, e gravar `null` no que não veio apagava o
          // nome já conhecido (a conversa voltava a se chamar pelo número).
          update: { name: c.name ?? undefined, notify: c.notify ?? undefined },
        }),
      ),
    );
  }
}

/** Faz upsert das conversas e devolve o id interno de cada uma por jid. */
async function ingestChats(
  tenantId: string,
  space: string,
  chats: WaChat[],
): Promise<Map<string, string>> {
  const chatRowIdByJid = new Map<string, string>();
  for (const part of chunk(chats, WRITE_CHUNK)) {
    const rows = await prisma.$transaction(
      part.map((c) => {
        const data = {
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
        };
        return prisma.waChat.upsert({
          where: {
            tenantId_space_jid: { tenantId, space, jid: c.id },
          },
          create: { tenantId, space, jid: c.id, ...data },
          // `deletedAt: null` ressuscita uma conversa que tinha sido apagada
          // no painel e voltou a receber mensagem — sem isso ela ficava
          // invisível para sempre, junto com todo o histórico novo.
          update: { ...data, deletedAt: null },
          select: { id: true },
        });
      }),
    );
    part.forEach((c, i) => {
      const row = rows[i];
      if (row) chatRowIdByJid.set(c.id, row.id);
    });
  }
  return chatRowIdByJid;
}

async function softDeleteChats(
  tenantId: string,
  space: string,
  deletedChatJids: string[],
): Promise<void> {
  if (deletedChatJids.length === 0) return;
  await prisma.waChat.updateMany({
    where: { tenantId, space, jid: { in: deletedChatJids } },
    data: { deletedAt: new Date() },
  });
}

/**
 * Grava as mensagens em massa: uma consulta para descobrir o que já existe,
 * um `createMany` para o que é novo e updates só para as linhas que realmente
 * mudaram (ack/apagada/reações). Reenviar o mesmo lote é inofensivo.
 */
async function ingestMessages(
  tenantId: string,
  space: string,
  messages: WaMessage[],
  chatRowIdByJid: Map<string, string>,
): Promise<void> {
  if (messages.length === 0) return;
  await ensureChatRows(tenantId, space, messages, chatRowIdByJid);

  for (const part of chunk(messages, WRITE_CHUNK)) {
    const rowIds = [
      ...new Set(
        part
          .map((m) => chatRowIdByJid.get(m.chatId))
          .filter((id): id is string => Boolean(id)),
      ),
    ];
    const existingRows = await prisma.waMessage.findMany({
      where: {
        chatRowId: { in: rowIds },
        waMessageId: { in: part.map((m) => m.id) },
      },
      select: {
        id: true,
        chatRowId: true,
        waMessageId: true,
        ackStatus: true,
        deleted: true,
        type: true,
        text: true,
        editedAt: true,
      },
    });
    const existingByKey = new Map(
      existingRows.map((row) => [`${row.chatRowId}|${row.waMessageId}`, row]),
    );

    const toCreate: Prisma.WaMessageCreateManyInput[] = [];
    const toUpdate: Prisma.PrismaPromise<unknown>[] = [];
    const seen = new Set<string>();

    for (const m of part) {
      const chatRowId = chatRowIdByJid.get(m.chatId);
      if (!chatRowId) continue; // conversa não resolvida — reenviada no próximo lote
      const key = `${chatRowId}|${m.id}`;
      if (seen.has(key)) continue;
      seen.add(key);

      const existing = existingByKey.get(key);
      if (!existing) {
        toCreate.push(messageCreateData(tenantId, space, chatRowId, m));
        continue;
      }
      // ack/deleted/reactions são atualizáveis; o conteúdo só nas duas
      // exceções de `contentUpdate` (placeholder decifrado e edição).
      const ackStatus = nextAckStatus(existing.ackStatus, m.ackStatus);
      const deleted = existing.deleted || (m.deleted ?? false);
      const content = contentUpdate(existing, m);
      const unchanged =
        ackStatus === existing.ackStatus &&
        deleted === existing.deleted &&
        m.reactions === undefined &&
        !content;
      if (unchanged) continue;
      toUpdate.push(
        prisma.waMessage.update({
          where: { id: existing.id },
          data: {
            ...content,
            ackStatus,
            deleted,
            reactions: (m.reactions ?? undefined) as
              | Prisma.InputJsonValue
              | undefined,
          },
        }),
      );
    }

    if (toCreate.length > 0) {
      await prisma.waMessage.createMany({
        data: toCreate,
        skipDuplicates: true,
      });
    }
    if (toUpdate.length > 0) await prisma.$transaction(toUpdate);
  }
}

/**
 * Garante uma linha de conversa para toda mensagem do lote. Acontece quando o
 * lote foi fatiado e a conversa veio noutro pedaço, ou quando o WhatsApp
 * mandou a mensagem antes dos metadados da conversa — o nome aqui é
 * provisório e o upsert seguinte da conversa o corrige.
 */
async function ensureChatRows(
  tenantId: string,
  space: string,
  messages: WaMessage[],
  chatRowIdByJid: Map<string, string>,
): Promise<void> {
  const missing = [
    ...new Set(
      messages.map((m) => m.chatId).filter((jid) => !chatRowIdByJid.has(jid)),
    ),
  ];
  if (missing.length === 0) return;

  const known = await prisma.waChat.findMany({
    where: { tenantId, space, jid: { in: missing } },
    select: { id: true, jid: true },
  });
  for (const row of known) chatRowIdByJid.set(row.jid, row.id);

  const stillMissing = missing.filter((jid) => !chatRowIdByJid.has(jid));
  // Melhor palpite de "última atividade" enquanto a conversa de verdade não
  // chega: a mensagem mais recente que veio no lote.
  const latestTimestampByJid = new Map<string, number>();
  for (const m of messages) {
    const current = latestTimestampByJid.get(m.chatId);
    if (current === undefined || m.timestamp > current) {
      latestTimestampByJid.set(m.chatId, m.timestamp);
    }
  }

  for (const part of chunk(stillMissing, WRITE_CHUNK)) {
    const rows = await prisma.$transaction(
      part.map((jid) =>
        prisma.waChat.upsert({
          where: { tenantId_space_jid: { tenantId, space, jid } },
          create: {
            tenantId,
            space,
            jid,
            name: jid,
            isGroup: jid.endsWith("@g.us"),
            lastMessageAt: new Date(
              (latestTimestampByJid.get(jid) ?? 0) * 1000,
            ),
          },
          update: {},
          select: { id: true },
        }),
      ),
    );
    part.forEach((jid, i) => {
      const row = rows[i];
      if (row) chatRowIdByJid.set(jid, row.id);
    });
  }
}

/** Os campos de CONTEÚDO da mensagem — o que `contentUpdate` pode reescrever. */
function messageContentData(m: WaMessage) {
  return {
    text: m.text,
    type: m.type,
    pushName: m.pushName ?? null,
    mimetype: m.mimetype ?? null,
    fileName: m.fileName ?? null,
    quotedId: m.quotedId ?? null,
    quotedText: m.quotedText ?? null,
    quotedFromMe: m.quotedFromMe ?? null,
    quotedType: m.quotedType ?? null,
    editedAt: m.editedAt ? new Date(m.editedAt * 1000) : null,
    linkPreview: (m.linkPreview ?? undefined) as
      | Prisma.InputJsonValue
      | undefined,
    latitude: m.latitude ?? null,
    longitude: m.longitude ?? null,
    locationName: m.locationName ?? null,
    locationAddress: m.locationAddress ?? null,
    contactName: m.contactName ?? null,
    contactPhone: m.contactPhone ?? null,
    contactCount: m.contactCount ?? null,
  };
}

/**
 * Conteúdo que um reenvio do gateway pode reescrever numa linha que já
 * existe. Em regra o conteúdo é imutável (e o de mensagem apagada fica
 * guardado); as exceções são as mesmas do store do gateway:
 * - placeholder (`other` sem texto) — o WhatsApp entregou antes de decifrar
 *   e agora chegou o conteúdo de verdade: todos os campos de conteúdo;
 * - edição feita por quem enviou (`editedAt` mais novo): texto e `editedAt`.
 */
export function contentUpdate(
  existing: Pick<WaMessageRow, "type" | "text" | "deleted" | "editedAt">,
  m: WaMessage,
):
  | ReturnType<typeof messageContentData>
  | { text: string; editedAt: Date }
  | null {
  if (existing.deleted || m.deleted) return null;
  if (existing.type === "other" && !existing.text && m.type !== "other") {
    return messageContentData(m);
  }
  if (
    m.editedAt !== undefined &&
    (!existing.editedAt || m.editedAt * 1000 > existing.editedAt.getTime())
  ) {
    return { text: m.text, editedAt: new Date(m.editedAt * 1000) };
  }
  return null;
}

export function messageCreateData(
  tenantId: string,
  space: string,
  chatRowId: string,
  m: WaMessage,
): Prisma.WaMessageCreateManyInput {
  return {
    tenantId,
    space,
    chatRowId,
    chatJid: m.chatId,
    waMessageId: m.id,
    fromMe: m.fromMe,
    timestamp: new Date(m.timestamp * 1000),
    ...messageContentData(m),
    ackStatus: m.ackStatus ?? null,
    deleted: m.deleted ?? false,
    reactions: (m.reactions ?? undefined) as Prisma.InputJsonValue | undefined,
    senderUserId: m.senderUserId ?? null,
    senderName: m.senderName ?? null,
    senderType: m.senderType ?? null,
    automationId: m.automationId ?? null,
  };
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
    editedAt: row.editedAt
      ? Math.floor(row.editedAt.getTime() / 1000)
      : undefined,
    reactions: (row.reactions as unknown as WaReaction[] | null) ?? undefined,
    linkPreview:
      (row.linkPreview as unknown as WaLinkPreview | null) ?? undefined,
    latitude: row.latitude ?? undefined,
    longitude: row.longitude ?? undefined,
    locationName: row.locationName ?? undefined,
    locationAddress: row.locationAddress ?? undefined,
    contactName: row.contactName ?? undefined,
    contactPhone: row.contactPhone ?? undefined,
    contactCount: row.contactCount ?? undefined,
    senderUserId: row.senderUserId ?? undefined,
    senderName: row.senderName ?? undefined,
    senderType: (row.senderType as WaMessageSenderType | null) ?? undefined,
    automationId: row.automationId ?? undefined,
  };
}

export interface ChatListFilters {
  /** Busca textual (nome, nome customizado, texto da última mensagem). */
  q?: string;
  unreadOnly?: boolean;
  /** Só conversas de grupo. */
  groupsOnly?: boolean;
  /**
   * Restringe aos jids deste conjunto — usado quando há filtro por
   * status/departamento/responsável/tag, que vivem em `WaInboxConversation`
   * (ver `findChatJidsByInboxFilters` em `inbox/repository.ts`); esta função
   * não conhece esse model, mantendo a separação já existente entre os dois
   * módulos.
   */
  chatJidIn?: string[];
  /** Cursor de paginação (epoch em segundos, mesmo padrão de `listMessages`/`before`) — só chats com `lastMessageAt` anterior a este instante. */
  before?: number;
  /** Filtro de período (epoch em segundos) — só chats com `lastMessageAt` neste instante ou depois. Distinto de `before`: não é cursor de paginação, é limite inferior do período escolhido. */
  since?: number;
  /** Presença deste campo ativa a paginação (`take`); ausente = comportamento
   *  histórico (devolve tudo numa query só, usado pela lista ao vivo do
   *  WhatsAppProvider — nunca muda de página). */
  limit?: number;
}

export interface ChatListPage {
  chats: WaChat[];
  /** `lastMessageAt` (epoch em segundos) do último item da página, ou `null` quando não há mais. */
  nextCursor: number | null;
}

/** Conversas não-arquivadas e arquivadas (o client filtra a exibição); exclui soft-deleted. */
export async function listChats(
  space: string,
  filters: ChatListFilters = {},
): Promise<ChatListPage> {
  const tenantId = await resolveTenantIdForChannelAccount(space);
  const where: Prisma.WaChatWhereInput = {
    tenantId,
    space,
    deletedAt: null,
  };
  if (filters.chatJidIn) where.jid = { in: filters.chatJidIn };
  if (filters.unreadOnly) where.unread = { gt: 0 };
  // Pelo jid, não por `isGroup`: é o que o WhatsApp garante para grupo, e a
  // coluna depende de a conversa ter vindo com metadados.
  if (filters.groupsOnly) where.AND = [{ jid: { endsWith: "@g.us" } }];
  if (filters.q?.trim()) {
    const q = filters.q.trim();
    where.OR = [
      { name: { contains: q, mode: "insensitive" } },
      { customName: { contains: q, mode: "insensitive" } },
      { lastText: { contains: q, mode: "insensitive" } },
    ];
  }
  if (filters.before || filters.since) {
    where.lastMessageAt = {
      ...(filters.before ? { lt: new Date(filters.before * 1000) } : {}),
      ...(filters.since ? { gte: new Date(filters.since * 1000) } : {}),
    };
  }

  // Sem `limit` explícito: comportamento idêntico ao anterior (tudo numa
  // query só, sem paginação) — é o caminho usado pela lista ao vivo.
  if (filters.limit === undefined) {
    const rows = await prisma.waChat.findMany({
      where,
      orderBy: { lastMessageAt: "desc" },
    });
    return { chats: rows.map(chatToWire), nextCursor: null };
  }

  const limit = Math.min(Math.max(filters.limit, 1), 100);
  const rows = await prisma.waChat.findMany({
    where,
    orderBy: { lastMessageAt: "desc" },
    take: limit + 1,
  });
  const hasMore = rows.length > limit;
  const page = hasMore ? rows.slice(0, limit) : rows;
  const last = page[page.length - 1];
  return {
    chats: page.map(chatToWire),
    nextCursor:
      hasMore && last?.lastMessageAt
        ? Math.floor(last.lastMessageAt.getTime() / 1000)
        : null,
  };
}

/** Mesmo filtro/ordenação de gateway/src/store.ts `getContacts()`. */
export async function listContacts(space: string): Promise<WaContact[]> {
  const tenantId = await resolveTenantIdForChannelAccount(space);
  const rows = await prisma.waContact.findMany({
    where: {
      tenantId,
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

/**
 * Últimas `limit` mensagens da conversa, em ordem crescente de tempo.
 *
 * `before` (epoch em segundos) pagina para trás — é o que permite carregar
 * histórico antigo sem trazer a conversa inteira de uma vez. O corte é
 * inclusivo (`lte`) de propósito: várias mensagens podem dividir o mesmo
 * segundo, e um corte exclusivo pularia as vizinhas. Quem chama deduplica por
 * id (a UI já faz isso ao mesclar).
 */
export async function listMessages(
  space: string,
  jid: string,
  limit = 50,
  before?: number,
): Promise<WaMessage[]> {
  const tenantId = await resolveTenantIdForChannelAccount(space);
  const chat = await prisma.waChat.findUnique({
    where: { tenantId_space_jid: { tenantId, space, jid } },
    select: { id: true },
  });
  if (!chat) return [];
  const rows = await prisma.waMessage.findMany({
    where: {
      chatRowId: chat.id,
      ...(before ? { timestamp: { lte: new Date(before * 1000) } } : {}),
    },
    orderBy: { timestamp: "desc" },
    take: limit,
  });
  return rows.map(messageToWire).reverse();
}
