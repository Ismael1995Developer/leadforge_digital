/**
 * Central de Notificações persistente (Fase 11) — CRUD de `Notification`.
 * Toda leitura/escrita aqui é escopada por destinatário (`userId`) e pelos
 * Spaces permitidos ao usuário — quem resolve "permitido" é o caller (rota de
 * API, via `getAllowedSpaceIds()`); este módulo nunca decide autorização
 * sozinho, só aplica o filtro que recebe.
 *
 * Idempotência de criação é responsabilidade do BANCO (índice único
 * `tenantId+dedupKey`, ver schema) — este módulo não faz "check antes de
 * gravar" em código; deixa o Postgres rejeitar a duplicata (P2002), e quem
 * decide o que fazer com isso é o caller (ver `evaluateUserActivity` em
 * `lib/tarefas/activity-monitor.ts`, que trata a colisão como "outra
 * varredura concorrente já registrou este evento").
 */

import { prisma } from "@/lib/prisma";
import type { Prisma, Notification } from "@prisma/client";
import { NotFoundError } from "@/lib/api-errors";
import type {
  CreateNotificationInput,
  NotificationListFilters,
  NotificationListItem,
  NotificationListResult,
} from "./types";

const TENANT_ID = "leadforge";
const DEFAULT_PAGE_SIZE = 20;
const MAX_PAGE_SIZE = 50;

type PrismaOrTx = typeof prisma | Prisma.TransactionClient;

function toListItem(row: Notification): NotificationListItem {
  return {
    id: row.id,
    space: row.space,
    type: row.type,
    title: row.title,
    message: row.message,
    entityType: row.entityType,
    entityId: row.entityId,
    metadata: row.metadata,
    readAt: row.readAt ? row.readAt.toISOString() : null,
    createdAt: row.createdAt.toISOString(),
  };
}

/**
 * Cria a notificação. Recebe `client` (o `prisma` global OU um
 * `Prisma.TransactionClient`) para permitir ao caller gravar dentro da MESMA
 * transação de outra escrita relacionada (ver `evaluateUserActivity`, que
 * precisa que "notificação criada" e "UserActivityAlert.remindedAt marcado"
 * sejam tudo-ou-nada). Propaga qualquer erro (incluindo P2002 de
 * `dedupKey` duplicado) — não engole nada aqui; decidir o que fazer com uma
 * colisão de idempotência é do caller, não deste repositório.
 */
export async function createNotification(
  client: PrismaOrTx,
  input: CreateNotificationInput,
): Promise<Notification> {
  return client.notification.create({
    data: {
      tenantId: input.tenantId ?? TENANT_ID,
      space: input.space,
      userId: input.userId,
      type: input.type,
      title: input.title,
      message: input.message,
      entityType: input.entityType ?? null,
      entityId: input.entityId ?? null,
      metadata: (input.metadata ?? undefined) as Prisma.InputJsonValue,
      dedupKey: input.dedupKey ?? null,
    },
  });
}

/**
 * Lista as notificações do usuário, mais nova primeiro. `allowedSpaces`
 * restringe a Spaces que o usuário TEM acesso agora — uma notificação de um
 * Space do qual o usuário perdeu acesso depois de criada não aparece mais
 * (mesma disciplina de escopo tenant+space do resto do projeto).
 */
export async function listNotifications(
  userId: string,
  allowedSpaces: string[],
  filters: NotificationListFilters = {},
): Promise<NotificationListResult> {
  const page = Math.max(1, Math.trunc(filters.page ?? 1) || 1);
  const pageSize = Math.min(
    MAX_PAGE_SIZE,
    Math.max(1, Math.trunc(filters.pageSize ?? DEFAULT_PAGE_SIZE) || 1),
  );

  const where: Prisma.NotificationWhereInput = {
    tenantId: TENANT_ID,
    userId,
    space: { in: allowedSpaces },
  };

  const [rows, total] = await Promise.all([
    prisma.notification.findMany({
      where,
      orderBy: { createdAt: "desc" },
      skip: (page - 1) * pageSize,
      take: pageSize,
    }),
    prisma.notification.count({ where }),
  ]);

  return { notifications: rows.map(toListItem), total, page, pageSize };
}

export async function countUnreadNotifications(
  userId: string,
  allowedSpaces: string[],
): Promise<number> {
  return prisma.notification.count({
    where: {
      tenantId: TENANT_ID,
      userId,
      space: { in: allowedSpaces },
      readAt: null,
    },
  });
}

/**
 * Marca UMA notificação como lida. Sempre filtra por `userId` — nunca
 * confia num `id` isolado (é assim que "usuário A não lê/edita notificação
 * de B" é garantido). `id` inexistente OU de outro usuário dão o MESMO 404,
 * de propósito: não confirmar pra quem pergunta se o id "existe mas não é
 * seu" (não vaza a existência do registro de outra pessoa).
 */
export async function markNotificationRead(
  id: string,
  userId: string,
): Promise<void> {
  const result = await prisma.notification.updateMany({
    where: { id, userId, tenantId: TENANT_ID, readAt: null },
    data: { readAt: new Date() },
  });
  if (result.count > 0) return;

  // count 0 pode ser "já estava lida" (não é erro) ou "não existe/não é
  // sua" (404) — só o segundo caso deve lançar.
  const exists = await prisma.notification.findFirst({
    where: { id, userId, tenantId: TENANT_ID },
    select: { id: true },
  });
  if (!exists) throw new NotFoundError("Notificação não encontrada.");
}

export async function markAllNotificationsRead(
  userId: string,
  allowedSpaces: string[],
): Promise<{ count: number }> {
  const result = await prisma.notification.updateMany({
    where: {
      tenantId: TENANT_ID,
      userId,
      space: { in: allowedSpaces },
      readAt: null,
    },
    data: { readAt: new Date() },
  });
  return { count: result.count };
}
