/**
 * Leitura e estado das notificações do cliente (Feature-053). Toda consulta é
 * presa à ORGANIZAÇÃO (vinda da sessão ou do slug da ponte, nunca do corpo) e
 * o estado (lida, arquivada) é da PESSOA. Notificação de outra organização é
 * "inexistente" (404), nunca "proibida".
 */

import type { Prisma, PrismaClient } from "@prisma/client";
import { z } from "zod";
import { NotFoundError } from "@backend/lib/api-errors";
import {
  CLIENT_CATEGORIES,
  isDeliverable,
  type ClientCategory,
  type ClientNotificationDTO,
} from "./types";

type Db = PrismaClient | Prisma.TransactionClient;

/** Teto de candidatas por consulta; o contador mostra no máximo 99. */
const WINDOW = 100;
export const UNREAD_CAP = 99;

export const listQuerySchema = z
  .object({
    category: z.enum(CLIENT_CATEGORIES).optional(),
    archived: z.boolean().default(false),
    limit: z.number().int().min(1).max(50).default(30),
  })
  .strict();

export const preferenceSchema = z
  .object({ category: z.enum(CLIENT_CATEGORIES), enabled: z.boolean() })
  .strict();

async function prefMap(db: Db, organizationId: string, subjectKey: string) {
  const rows = await db.saasClientNotificationPreference.findMany({
    where: { organizationId, subjectKey },
    select: { category: true, enabled: true },
  });
  return new Map(rows.map((r) => [r.category as ClientCategory, r.enabled]));
}

/** Visíveis agora: já começaram, não venceram. */
function windowWhere(organizationId: string, now: Date) {
  return {
    organizationId,
    startsAt: { lte: now },
    OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
  } satisfies Prisma.SaasClientNotificationWhereInput;
}

/** Candidatas da pessoa, já filtradas pela preferência (regra pura em `types`). */
async function deliverable(
  db: Db,
  organizationId: string,
  subjectKey: string,
  now: Date,
  category?: ClientCategory,
  allowed?: readonly ClientCategory[],
) {
  if (category && allowed && !allowed.includes(category)) return [];
  const [rows, prefs] = await Promise.all([
    db.saasClientNotification.findMany({
      where: {
        ...windowWhere(organizationId, now),
        ...(category
          ? { category }
          : allowed
            ? { category: { in: [...allowed] } }
            : {}),
      },
      orderBy: [{ startsAt: "desc" }, { id: "desc" }],
      take: WINDOW,
      include: { states: { where: { subjectKey } } },
    }),
    prefMap(db, organizationId, subjectKey),
  ]);
  return rows.filter((n) =>
    isDeliverable(
      { category: n.category, critical: n.critical },
      prefs.get(n.category),
    ),
  );
}

export async function listNotifications(
  db: Db,
  organizationId: string,
  subjectKey: string,
  query: z.infer<typeof listQuerySchema>,
  now: Date = new Date(),
  allowed?: readonly ClientCategory[],
): Promise<ClientNotificationDTO[]> {
  const rows = await deliverable(
    db,
    organizationId,
    subjectKey,
    now,
    query.category,
    allowed,
  );
  return rows
    .filter((n) => Boolean(n.states[0]?.archivedAt) === query.archived)
    .slice(0, query.limit)
    .map((n) => ({
      id: n.id,
      category: n.category,
      critical: n.critical,
      priority: n.priority,
      title: n.title,
      body: n.body,
      href: n.href,
      createdAt: n.startsAt.toISOString(),
      readAt: n.states[0]?.readAt?.toISOString() ?? null,
      archivedAt: n.states[0]?.archivedAt?.toISOString() ?? null,
    }));
}

export async function countUnread(
  db: Db,
  organizationId: string,
  subjectKey: string,
  now: Date = new Date(),
  allowed?: readonly ClientCategory[],
): Promise<number> {
  const rows = await deliverable(
    db,
    organizationId,
    subjectKey,
    now,
    undefined,
    allowed,
  );
  const n = rows.filter(
    (r) => !r.states[0]?.readAt && !r.states[0]?.archivedAt,
  ).length;
  return Math.min(n, UNREAD_CAP);
}

async function ownedOrThrow(db: Db, organizationId: string, id: string) {
  const n = await db.saasClientNotification.findFirst({
    where: { id, organizationId },
    select: { id: true },
  });
  if (!n) throw new NotFoundError("notificação inexistente");
}

async function setState(
  db: Db,
  organizationId: string,
  subjectKey: string,
  id: string,
  data: { readAt?: Date; archivedAt?: Date },
) {
  await ownedOrThrow(db, organizationId, id);
  await db.saasClientNotificationState.upsert({
    where: { notificationId_subjectKey: { notificationId: id, subjectKey } },
    create: { notificationId: id, subjectKey, ...data },
    update: data,
  });
}

export function markRead(
  db: Db,
  organizationId: string,
  subjectKey: string,
  id: string,
  now: Date = new Date(),
) {
  return setState(db, organizationId, subjectKey, id, { readAt: now });
}

/** Arquivar também marca como lida: arquivada não conta como pendente. */
export function archive(
  db: Db,
  organizationId: string,
  subjectKey: string,
  id: string,
  now: Date = new Date(),
) {
  return setState(db, organizationId, subjectKey, id, {
    readAt: now,
    archivedAt: now,
  });
}

export async function markAllRead(
  db: Db,
  organizationId: string,
  subjectKey: string,
  now: Date = new Date(),
  allowed?: readonly ClientCategory[],
): Promise<number> {
  const rows = await deliverable(
    db,
    organizationId,
    subjectKey,
    now,
    undefined,
    allowed,
  );
  const pending = rows.filter((r) => !r.states[0]?.readAt);
  for (const r of pending) {
    await db.saasClientNotificationState.upsert({
      where: {
        notificationId_subjectKey: { notificationId: r.id, subjectKey },
      },
      create: { notificationId: r.id, subjectKey, readAt: now },
      update: { readAt: now },
    });
  }
  return pending.length;
}

export interface PreferenceDTO {
  category: ClientCategory;
  enabled: boolean;
  /** Obrigatória: não pode ser desligada. */
  locked: boolean;
}

export async function listPreferences(
  db: Db,
  organizationId: string,
  subjectKey: string,
  allowed?: readonly ClientCategory[],
): Promise<PreferenceDTO[]> {
  const prefs = await prefMap(db, organizationId, subjectKey);
  return CLIENT_CATEGORIES.filter(
    (category) => !allowed || allowed.includes(category),
  ).map((category) => ({
    category,
    locked: isDeliverable({ category, critical: false }, false),
    enabled: isDeliverable({ category, critical: false }, prefs.get(category)),
  }));
}

export async function setPreference(
  db: Db,
  organizationId: string,
  subjectKey: string,
  input: z.infer<typeof preferenceSchema>,
): Promise<void> {
  await db.saasClientNotificationPreference.upsert({
    where: {
      organizationId_subjectKey_category: {
        organizationId,
        subjectKey,
        category: input.category,
      },
    },
    create: { organizationId, subjectKey, ...input },
    update: { enabled: input.enabled },
  });
}
