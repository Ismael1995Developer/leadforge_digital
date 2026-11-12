/**
 * Chat do cliente SaaS com a LeadForge (Feature-021.7), por polling.
 *
 * - Cliente: uma conversa por organização, escolhida pela SESSÃO. Lê só as
 *   mensagens dela; envia texto puro com chave de idempotência (duplo clique
 *   não duplica) e limite por pessoa.
 * - Equipe (Master): vê as conversas de todas as organizações e responde.
 * - Contadores de não lida nas duas pontas são atualizados no servidor, na
 *   mesma transação da mensagem.
 */

import { Prisma, type PrismaClient } from "@prisma/client";
import { z } from "zod";
import { NotFoundError, TooManyRequestsError } from "@backend/lib/api-errors";
import { cleanText } from "@backend/lib/saas-help/validation";
import type { AdminChatThreadDTO, ChatMessageDTO, ChatPageDTO } from "./status";

type Db = PrismaClient | Prisma.TransactionClient;

export const chatSendSchema = z
  .object({
    text: z.string().transform(cleanText).pipe(z.string().min(1).max(2000)),
    key: z.string().min(8).max(80).optional(),
  })
  .strict();

export const chatAfterSchema = z.object({
  after: z.string().datetime({ offset: true }).optional(),
});

/** Mensagens do cliente por hora, por pessoa. */
export const CLIENT_HOURLY_LIMIT = 30;
const PAGE = 100;
/**
 * Sobreposição do cursor do polling (Bug-025). `createdAt` é o início da
 * transação: uma gravação lenta comita depois de outra mais nova e fica com
 * data anterior ao cursor. A janela repete o que já foi visto (o cliente
 * deduplica por id) em vez de perder a mensagem tardia.
 */
export const CURSOR_OVERLAP_MS = 30_000;

const toDTO = (m: {
  id: string;
  direction: "CLIENT" | "STAFF";
  authorName: string | null;
  text: string;
  createdAt: Date;
}): ChatMessageDTO => ({
  id: m.id,
  direction: m.direction,
  authorName: m.direction === "STAFF" ? (m.authorName ?? "LeadForge") : null,
  text: m.text,
  createdAt: m.createdAt.toISOString(),
});

async function threadOf(db: Db, organizationId: string) {
  const existing = await db.saasChatThread.findUnique({
    where: { organizationId },
  });
  if (existing) return existing;
  try {
    return await db.saasChatThread.create({ data: { organizationId } });
  } catch (e) {
    if (
      e instanceof Prisma.PrismaClientKnownRequestError &&
      e.code === "P2002"
    ) {
      return db.saasChatThread.findUniqueOrThrow({ where: { organizationId } });
    }
    throw e;
  }
}

async function page(
  db: Db,
  threadId: string,
  after: string | undefined,
): Promise<ChatMessageDTO[]> {
  const rows = await db.saasChatMessage.findMany({
    where: {
      threadId,
      ...(after
        ? {
            createdAt: {
              gte: new Date(new Date(after).getTime() - CURSOR_OVERLAP_MS),
            },
          }
        : {}),
    },
    orderBy: { createdAt: "asc" },
    take: PAGE,
  });
  return rows.map(toDTO);
}

/** Cliente: lê as mensagens (novas desde `after`) e zera as respostas não vistas. */
export async function readClientChat(
  db: PrismaClient,
  input: { organizationId: string; after?: string },
): Promise<ChatPageDTO> {
  const thread = await threadOf(db, input.organizationId);
  const messages = await page(db, thread.id, input.after);
  if (thread.clientUnread > 0) {
    await db.saasChatThread.update({
      where: { id: thread.id },
      data: { clientUnread: 0 },
    });
  }
  return { messages, unread: 0 };
}

/** Quantas respostas a equipe mandou que o cliente ainda não abriu. */
export async function clientUnreadCount(
  db: Db,
  organizationId: string,
): Promise<number> {
  const t = await db.saasChatThread.findUnique({
    where: { organizationId },
    select: { clientUnread: true },
  });
  return t?.clientUnread ?? 0;
}

async function append(
  db: PrismaClient,
  threadId: string,
  data: {
    direction: "CLIENT" | "STAFF";
    authorUserId: string;
    authorName: string | null;
    text: string;
    key?: string;
  },
): Promise<{ message: ChatMessageDTO; created: boolean }> {
  try {
    const message = await db.$transaction(async (tx) => {
      const row = await tx.saasChatMessage.create({
        data: {
          threadId,
          direction: data.direction,
          authorUserId: data.authorUserId,
          authorName: data.authorName,
          text: data.text,
          idempotencyKey: data.key ?? null,
        },
      });
      await tx.saasChatThread.update({
        where: { id: threadId },
        data: {
          lastMessageAt: row.createdAt,
          ...(data.direction === "CLIENT"
            ? { staffUnread: { increment: 1 } }
            : { clientUnread: { increment: 1 } }),
        },
      });
      return row;
    });
    return { message: toDTO(message), created: true };
  } catch (e) {
    if (
      data.key &&
      e instanceof Prisma.PrismaClientKnownRequestError &&
      e.code === "P2002"
    ) {
      // Mesma chave: devolve o que já foi gravado, sem duplicar nem contar de novo.
      const row = await db.saasChatMessage.findFirstOrThrow({
        where: { threadId, idempotencyKey: data.key },
      });
      return { message: toDTO(row), created: false };
    }
    throw e;
  }
}

export async function sendClientMessage(
  db: PrismaClient,
  input: {
    organizationId: string;
    userId: string;
    userName: string | null;
    data: z.infer<typeof chatSendSchema>;
    now?: Date;
  },
): Promise<{ message: ChatMessageDTO; created: boolean }> {
  const thread = await threadOf(db, input.organizationId);
  const since = new Date((input.now ?? new Date()).getTime() - 3_600_000);
  const recent = await db.saasChatMessage.count({
    where: {
      threadId: thread.id,
      direction: "CLIENT",
      authorUserId: input.userId,
      createdAt: { gte: since },
    },
  });
  if (recent >= CLIENT_HOURLY_LIMIT) {
    throw new TooManyRequestsError("Muitas mensagens. Aguarde um pouco.");
  }
  return append(db, thread.id, {
    direction: "CLIENT",
    authorUserId: input.userId,
    authorName: input.userName,
    text: input.data.text,
    key: input.data.key,
  });
}

// ── Equipe ────────────────────────────────────────────────────────────────

export async function listAdminThreads(db: Db): Promise<AdminChatThreadDTO[]> {
  const rows = await db.saasChatThread.findMany({
    where: { lastMessageAt: { not: null } },
    orderBy: [{ staffUnread: "desc" }, { lastMessageAt: "desc" }],
    take: 200,
    include: {
      organization: { select: { name: true } },
      messages: { orderBy: { createdAt: "desc" }, take: 1 },
    },
  });
  return rows.map((t) => ({
    id: t.id,
    organizationId: t.organizationId,
    organizationName: t.organization.name,
    preview: t.messages[0]?.text.slice(0, 120) ?? "",
    lastMessageAt: t.lastMessageAt?.toISOString() ?? null,
    unread: t.staffUnread,
  }));
}

/** Equipe: lê uma conversa (novas desde `after`) e zera as não vistas. */
export async function readAdminThread(
  db: PrismaClient,
  threadId: string,
  after?: string,
): Promise<ChatPageDTO> {
  const thread = await db.saasChatThread.findUnique({
    where: { id: threadId },
    select: { id: true, staffUnread: true },
  });
  if (!thread) throw new NotFoundError("conversa inexistente");
  const messages = await page(db, thread.id, after);
  if (thread.staffUnread > 0) {
    await db.saasChatThread.update({
      where: { id: thread.id },
      data: { staffUnread: 0 },
    });
  }
  return { messages, unread: 0 };
}

export async function sendStaffMessage(
  db: PrismaClient,
  input: {
    threadId: string;
    actorId: string;
    actorName: string | null;
    data: z.infer<typeof chatSendSchema>;
  },
): Promise<{ message: ChatMessageDTO; created: boolean }> {
  const thread = await db.saasChatThread.findUnique({
    where: { id: input.threadId },
    select: { id: true },
  });
  if (!thread) throw new NotFoundError("conversa inexistente");
  return append(db, thread.id, {
    direction: "STAFF",
    authorUserId: input.actorId,
    authorName: input.actorName,
    text: input.data.text,
    key: input.data.key,
  });
}
