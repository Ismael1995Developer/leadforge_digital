/**
 * Números das notificações ao cliente para o Master (Feature-053.4): por
 * categoria, quantas foram emitidas nos últimos 30 dias, quantas leituras e
 * arquivamentos houve e a taxa de leitura. Só contagem: sem título, texto,
 * organização nem pessoa.
 */

import type { Prisma, PrismaClient } from "@prisma/client";
import { CLIENT_CATEGORIES, type ClientCategory } from "./types";

type Db = PrismaClient | Prisma.TransactionClient;

export const SUMMARY_DAYS = 30;

export interface CategorySummary {
  category: ClientCategory;
  emitted: number;
  reads: number;
  archived: number;
  /** Leituras por notificação emitida (1 casa), ou `null` sem emissão. */
  readsPerNotification: number | null;
}

export async function notificationSummary(
  db: Db,
  now: Date = new Date(),
): Promise<{ days: number; categories: CategorySummary[] }> {
  const since = new Date(now.getTime() - SUMMARY_DAYS * 86_400_000);
  const [emitted, states] = await Promise.all([
    db.saasClientNotification.groupBy({
      by: ["category"],
      where: { startsAt: { gte: since, lte: now } },
      _count: { _all: true },
    }),
    db.saasClientNotificationState.findMany({
      where: { notification: { startsAt: { gte: since, lte: now } } },
      select: {
        readAt: true,
        archivedAt: true,
        notification: { select: { category: true } },
      },
      take: 20_000,
    }),
  ]);
  const categories = CLIENT_CATEGORIES.map((category) => {
    const sent = emitted.find((e) => e.category === category)?._count._all ?? 0;
    const mine = states.filter((s) => s.notification.category === category);
    const reads = mine.filter((s) => s.readAt).length;
    return {
      category,
      emitted: sent,
      reads,
      archived: mine.filter((s) => s.archivedAt).length,
      readsPerNotification:
        sent > 0 ? Math.round((reads / sent) * 10) / 10 : null,
    };
  });
  return { days: SUMMARY_DAYS, categories };
}
