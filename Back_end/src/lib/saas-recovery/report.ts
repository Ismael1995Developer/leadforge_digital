/**
 * Indicadores da recuperação (Feature-057.3). Só contagem e valor: sem texto de
 * cliente. Receita recuperada = cobranças PAGAS da organização desde a PRIMEIRA
 * mensagem até `RECOVERY_REVENUE_DAYS` dias depois de recuperada, uma só vez por
 * organização (o pagamento que regulariza acontece antes de o job marcar a
 * recuperação, por isso a janela começa na mensagem).
 */

import type { Prisma, PrismaClient } from "@prisma/client";
import { RECOVERY_REASONS, type RecoveryReason } from "./detect";

type Db = PrismaClient | Prisma.TransactionClient;
const DAY_MS = 24 * 60 * 60 * 1000;
export const RECOVERY_REVENUE_DAYS = 30;

export interface RecoveryReport {
  byReason: Array<{
    reason: RecoveryReason;
    sent: number;
    recovered: number;
  }>;
  totalSent: number;
  recoveredOrganizations: number;
  recoveredRevenueCents: number;
  revenueWindowDays: number;
}

export async function recoveryReport(db: Db): Promise<RecoveryReport> {
  const [grouped, recovered] = await Promise.all([
    db.saasRecoveryAttempt.groupBy({
      by: ["reason", "status"],
      _count: { _all: true },
    }),
    db.saasRecoveryAttempt.findMany({
      where: { status: "RECOVERED", recoveredAt: { not: null } },
      orderBy: { recoveredAt: "asc" },
      take: 1000,
      select: { organizationId: true, recoveredAt: true, sentAt: true },
    }),
  ]);
  const count = (reason: string, status: string) =>
    grouped.find((g) => g.reason === reason && g.status === status)?._count
      ._all ?? 0;

  // Primeira recuperação de cada organização: a receita conta uma vez.
  const first = new Map<string, { from: Date; until: Date }>();
  for (const r of recovered) {
    if (!r.recoveredAt) continue;
    const cur = first.get(r.organizationId);
    const until = new Date(
      r.recoveredAt.getTime() + RECOVERY_REVENUE_DAYS * DAY_MS,
    );
    first.set(r.organizationId, {
      from: cur && cur.from < r.sentAt ? cur.from : r.sentAt,
      until: cur && cur.until < until ? cur.until : until,
    });
  }
  let revenue = 0;
  if (first.size > 0) {
    const charges = await db.saasCharge.findMany({
      where: {
        organizationId: { in: [...first.keys()] },
        status: "paid",
        paidAt: { not: null },
      },
      select: { organizationId: true, amountCents: true, paidAt: true },
    });
    for (const c of charges) {
      const window = first.get(c.organizationId);
      if (!window || !c.paidAt) continue;
      if (c.paidAt >= window.from && c.paidAt <= window.until) {
        revenue += c.amountCents;
      }
    }
  }
  const byReason = RECOVERY_REASONS.map((reason) => ({
    reason,
    sent: count(reason, "SENT") + count(reason, "RECOVERED"),
    recovered: count(reason, "RECOVERED"),
  }));
  return {
    byReason,
    totalSent: byReason.reduce((sum, r) => sum + r.sent, 0),
    recoveredOrganizations: first.size,
    recoveredRevenueCents: revenue,
    revenueWindowDays: RECOVERY_REVENUE_DAYS,
  };
}
