/**
 * Central de Notificações persistente (Fase 11) — CRUD de `Notification`.
 * Toda leitura/escrita aqui é escopada por destinatário (`userId`) e pelos
 * Spaces permitidos ao usuário — quem resolve "permitido" é o caller (rota de
 * API, via `getAllowedSpaceIds()`); este módulo nunca decide autorização
 * sozinho, só aplica o filtro que recebe.
 *
 * Idempotência de criação é responsabilidade do BANCO (índice único
 * `tenantId+dedupKey`, ver schema) — este módulo não faz "check antes de
 * gravar" em código. Quem reavalia a mesma ocorrência a cada varredura usa
 * `createNotificationIfAbsent` (ON CONFLICT DO NOTHING, sem erro);
 * `createNotification` deixa o Postgres rejeitar a duplicata (P2002) e o
 * caller decide o que fazer com ela.
 */

import { prisma } from "@backend/lib/prisma";
import { Prisma } from "@prisma/client";
import type {
  Notification,
  NotificationChannel,
  NotificationDelivery,
} from "@prisma/client";
import { NotFoundError } from "@backend/lib/api-errors";
import type {
  CreateNotificationInput,
  NotificationListFilters,
  NotificationListItem,
  NotificationListResult,
  NotificationScope,
} from "./types";

/**
 * Só o DEFAULT de CRIAÇÃO (`createNotification`, usado pelo monitor de
 * atividade e pela varredura de e-mail, que operam no tenant padrão). Leitura
 * e marcação NÃO usam esta constante — recebem o tenant no `NotificationScope`.
 */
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
      ...(input.createdAt ? { createdAt: input.createdAt } : {}),
    },
  });
}

/**
 * Cria UMA notificação se a sua `dedupKey` ainda não existe no tenant.
 *
 * Para os produtores periódicos (lembrete de tarefa atrasada, aviso de
 * ausência, metas semanais), a colisão é o caso comum: a mesma ocorrência é
 * reavaliada a cada varredura. Com `create`, cada colisão virava um P2002 que
 * o Prisma registra como `prisma:error` antes de o caller tratá-lo, e que
 * dentro de uma transação interativa aborta a transação no Postgres.
 * `createMany` + `skipDuplicates` vira `INSERT ... ON CONFLICT DO NOTHING`:
 * a duplicata não gera erro e a garantia continua sendo do índice único
 * `(tenantId, dedupKey)`, nunca de um "checa e grava" em código.
 *
 * `created: false` = a ocorrência já estava registrada. Nada da linha
 * existente é tocado (`readAt`, `createdAt`, `message` ficam como estão).
 * Sem `dedupKey` não há idempotência a garantir: cai no `create` normal.
 * Mesmo default de tenant de `createNotification`.
 */
export async function createNotificationIfAbsent(
  client: PrismaOrTx,
  input: CreateNotificationInput,
): Promise<{ created: boolean }> {
  if (!input.dedupKey) {
    await createNotification(client, input);
    return { created: true };
  }
  const result = await client.notification.createMany({
    data: [
      {
        tenantId: input.tenantId ?? TENANT_ID,
        space: input.space,
        userId: input.userId,
        type: input.type,
        title: input.title,
        message: input.message,
        entityType: input.entityType ?? null,
        entityId: input.entityId ?? null,
        metadata: (input.metadata ?? undefined) as Prisma.InputJsonValue,
        dedupKey: input.dedupKey,
        ...(input.createdAt ? { createdAt: input.createdAt } : {}),
      },
    ],
    skipDuplicates: true,
  });
  return { created: result.count === 1 };
}

/**
 * Cria várias notificações de uma vez, IGNORANDO as que já existem.
 *
 * Diferente de `createNotification` (que propaga o P2002 para o caller
 * decidir), aqui a colisão de `dedupKey` é o resultado ESPERADO: quem chama
 * é um evento que pode ser processado mais de uma vez (reenvio, replay,
 * duas execuções concorrentes) e o que se quer é "cada destinatário recebe
 * cada ocorrência uma vez". `skipDuplicates` vira `ON CONFLICT DO NOTHING` no
 * Postgres, então a garantia continua sendo do BANCO — não há "checa e grava"
 * em código, que duas execuções simultâneas furariam.
 *
 * Exige `dedupKey` em toda entrada: NULL não colide no índice único, e uma
 * notificação sem chave passaria por "idempotente" sem ser.
 */
export async function createNotificationsIdempotent(
  client: PrismaOrTx,
  inputs: CreateNotificationInput[],
): Promise<{ created: number }> {
  if (inputs.length === 0) return { created: 0 };
  if (inputs.some((i) => !i.dedupKey)) {
    throw new Error(
      "createNotificationsIdempotent: toda notificação precisa de dedupKey.",
    );
  }
  // Sem default de tenant: um evento multi-tenant que esquecesse o tenant
  // cairia em silêncio no tenant padrão — exatamente o tipo de vazamento que
  // um default esconde.
  if (inputs.some((i) => !i.tenantId)) {
    throw new Error(
      "createNotificationsIdempotent: toda notificação precisa de tenantId explícito.",
    );
  }
  const result = await client.notification.createMany({
    data: inputs.map((input) => ({
      tenantId: input.tenantId as string,
      space: input.space,
      userId: input.userId,
      type: input.type,
      title: input.title,
      message: input.message,
      entityType: input.entityType ?? null,
      entityId: input.entityId ?? null,
      metadata: (input.metadata ?? undefined) as Prisma.InputJsonValue,
      dedupKey: input.dedupKey,
    })),
    skipDuplicates: true,
  });
  return { created: result.count };
}

/**
 * Recusa um escopo incompleto.
 *
 * Não é formalidade de tipo: no Prisma, `where: { tenantId: undefined }` NÃO
 * filtra por tenant — apaga o filtro. Um `undefined` que escapasse por um
 * `as any`, por um campo opcional lido de um JWT antigo ou por um erro de
 * digitação alargaria a consulta em silêncio, sem erro nenhum. Melhor lançar.
 */
function assertScope(scope: NotificationScope): void {
  if (!scope || typeof scope.tenantId !== "string" || !scope.tenantId) {
    throw new Error("Escopo de notificação sem tenantId.");
  }
  if (typeof scope.userId !== "string" || !scope.userId) {
    throw new Error("Escopo de notificação sem userId.");
  }
  if (!Array.isArray(scope.allowedSpaces)) {
    throw new Error("Escopo de notificação sem allowedSpaces.");
  }
}

/** O `where` comum de toda operação: destinatário + tenant + Spaces. */
function scopedWhere(scope: NotificationScope): Prisma.NotificationWhereInput {
  assertScope(scope);
  return {
    tenantId: scope.tenantId,
    userId: scope.userId,
    space: { in: scope.allowedSpaces },
  };
}

/**
 * Lista as notificações do usuário, mais nova primeiro — só as do SEU tenant
 * e dos Spaces que ele acessa AGORA (uma notificação de um Space do qual o
 * usuário perdeu acesso depois de criada não aparece mais).
 */
export async function listNotifications(
  scope: NotificationScope,
  filters: NotificationListFilters = {},
): Promise<NotificationListResult> {
  const page = Math.max(1, Math.trunc(filters.page ?? 1) || 1);
  const pageSize = Math.min(
    MAX_PAGE_SIZE,
    Math.max(1, Math.trunc(filters.pageSize ?? DEFAULT_PAGE_SIZE) || 1),
  );

  const where = scopedWhere(scope);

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
  scope: NotificationScope,
): Promise<number> {
  return prisma.notification.count({
    where: { ...scopedWhere(scope), readAt: null },
  });
}

/**
 * Marca UMA notificação como lida. Sempre filtra por destinatário, tenant e
 * Space — nunca confia num `id` isolado (é assim que "usuário A não lê/edita
 * notificação de B" é garantido). `id` inexistente, de outro usuário, de outro
 * tenant ou de um Space sem acesso dão o MESMO 404, de propósito: não
 * confirmar a quem pergunta que o id "existe mas não é seu".
 */
export async function markNotificationRead(
  id: string,
  scope: NotificationScope,
): Promise<void> {
  const where = { ...scopedWhere(scope), id };
  const result = await prisma.notification.updateMany({
    where: { ...where, readAt: null },
    data: { readAt: new Date() },
  });
  if (result.count > 0) return;

  // count 0 pode ser "já estava lida" (não é erro) ou "não existe/não é
  // sua" (404) — só o segundo caso deve lançar.
  const exists = await prisma.notification.findFirst({
    where,
    select: { id: true },
  });
  if (!exists) throw new NotFoundError("Notificação não encontrada.");
}

export async function markAllNotificationsRead(
  scope: NotificationScope,
): Promise<{ count: number }> {
  const result = await prisma.notification.updateMany({
    where: { ...scopedWhere(scope), readAt: null },
    data: { readAt: new Date() },
  });
  return { count: result.count };
}

// ---------------------------------------------------------------------------
// Entrega por canal (Fase 13) — `NotificationDelivery` é deliberadamente uma
// entidade separada de `Notification` (não campos `emailSentAt`/`emailStatus`
// direto nela): cada canal (EMAIL e TELEGRAM) tem seu próprio status/tentativas/
// erro, sem a tabela de notificações virar uma coleção de colunas por canal
// à medida que novos canais (Telegram, Web Push) forem chegando.
// ---------------------------------------------------------------------------

/**
 * Notificações elegíveis pra um canal: mais velhas que `createdBefore`, do
 * tipo/Space pedidos, e que AINDA NÃO têm uma entrega desse canal concluída
 * com sucesso nem esgotada (`SENT`, ou `FAILED` com `attempts >= maxAttempts`).
 * Uma notificação SEM nenhuma linha de entrega ainda (nunca tentada) também é
 * elegível, por definição de `deliveries: { none: ... } `.
 *
 * `createdAfter` (opcional) limita a idade: um canal de mensagem curta não
 * tem por que reavaliar, a cada varredura, notificações de dias atrás.
 */
export async function findEligibleNotificationsForChannel(params: {
  space: string;
  type: string;
  channel: NotificationChannel;
  createdBefore: Date;
  createdAfter?: Date;
  maxAttempts: number;
}): Promise<Notification[]> {
  return prisma.notification.findMany({
    where: {
      tenantId: TENANT_ID,
      space: params.space,
      type: params.type,
      createdAt: {
        lte: params.createdBefore,
        ...(params.createdAfter ? { gte: params.createdAfter } : {}),
      },
      deliveries: {
        none: {
          channel: params.channel,
          OR: [
            { status: "SENT" },
            { status: "FAILED", attempts: { gte: params.maxAttempts } },
          ],
        },
      },
    },
    orderBy: { createdAt: "asc" },
  });
}

/**
 * Cria (ou recupera, se já existir) a linha de entrega do canal — é o
 * "claim" idempotente: o índice único `(notificationId, channel)` garante
 * que só UMA linha existe por Notification+canal, mesmo com duas execuções
 * concorrentes tentando processar a MESMA notificação ao mesmo tempo (a
 * perdedora do `create` recebe P2002 e simplesmente lê o que a vencedora já
 * criou, em vez de tentar de novo por conta própria).
 */
export async function claimDelivery(
  notificationId: string,
  channel: NotificationChannel,
): Promise<NotificationDelivery> {
  try {
    return await prisma.notificationDelivery.create({
      data: { notificationId, channel },
    });
  } catch (err) {
    if (
      err instanceof Prisma.PrismaClientKnownRequestError &&
      err.code === "P2002"
    ) {
      const existing = await prisma.notificationDelivery.findUnique({
        where: { notificationId_channel: { notificationId, channel } },
      });
      if (existing) return existing;
    }
    throw err;
  }
}

/**
 * Reserva a PRÓXIMA tentativa de envio da entrega — compare-and-swap no
 * banco. `claimDelivery` garante uma linha por notificação+canal, mas não
 * impede duas varreduras de enviarem pela mesma linha ao mesmo tempo; esta
 * reserva impede: só um `updateMany` encontra a linha livre e marca
 * `attemptedAt`. A linha volta a ficar livre `leaseMs` depois da última
 * tentativa — é também o intervalo mínimo entre um retry e outro.
 *
 * `true` = esta chamada pode enviar. `false` = já entregue, tentativas
 * esgotadas, ou outra execução tentou há menos de `leaseMs`.
 */
export async function reserveDeliveryAttempt(
  id: string,
  opts: { maxAttempts: number; leaseMs: number; now?: Date },
): Promise<boolean> {
  const now = opts.now ?? new Date();
  const { count } = await prisma.notificationDelivery.updateMany({
    where: {
      id,
      status: { not: "SENT" },
      attempts: { lt: opts.maxAttempts },
      OR: [
        { attemptedAt: null },
        { attemptedAt: { lt: new Date(now.getTime() - opts.leaseMs) } },
      ],
    },
    data: { attemptedAt: now },
  });
  return count === 1;
}

export async function markDeliverySent(id: string): Promise<void> {
  await prisma.notificationDelivery.update({
    where: { id },
    data: {
      status: "SENT",
      deliveredAt: new Date(),
      attemptedAt: new Date(),
      error: null,
    },
  });
}

/** Falha recuperável (ex.: SMTP fora do ar) — soma 1 tentativa, mantém FAILED
 *  disponível pra retry até `maxAttempts` (a query de elegibilidade decide
 *  quando parar, não esta função). */
export async function markDeliveryFailed(
  id: string,
  error: string,
): Promise<void> {
  await prisma.notificationDelivery.update({
    where: { id },
    data: {
      status: "FAILED",
      attemptedAt: new Date(),
      error,
      attempts: { increment: 1 },
    },
  });
}

/** Falha PERMANENTE e conhecida de antemão (usuário sem e-mail/inativo) —
 *  já nasce com as tentativas esgotadas: retry não adianta nada até um admin
 *  corrigir o cadastro, então não vale gastar os próximos ciclos do cron
 *  tentando de novo (Regra 4 do briefing: não é falha sistêmica). */
export async function markDeliveryUndeliverable(
  id: string,
  error: string,
  maxAttempts: number,
): Promise<void> {
  await prisma.notificationDelivery.update({
    where: { id },
    data: {
      status: "FAILED",
      attemptedAt: new Date(),
      error,
      attempts: maxAttempts,
    },
  });
}
