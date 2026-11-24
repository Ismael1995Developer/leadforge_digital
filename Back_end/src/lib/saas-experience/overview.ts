/**
 * Visão geral da Experiência do Cliente (Feature-057.3): um número de cada
 * frente (NPS, onboarding, lista de espera, fidelidade, recuperação). Cada
 * bloco falha sozinho (vira `null`): um módulo fora do ar não esconde os outros.
 * Só números, nunca texto de cliente.
 */

import type { PrismaClient } from "@prisma/client";
import { loadMetrics } from "@backend/lib/saas-onboarding/admin";
import { loadNpsReport } from "@backend/lib/saas-nps/report";
import { loyaltyResults } from "@backend/lib/saas-loyalty/views";
import { recoveryReport } from "@backend/lib/saas-recovery/report";

export interface ExperienceOverview {
  nps: { score: number | null; responses: number } | null;
  onboarding: {
    organizations: number;
    completed: number;
    abandoned: number;
  } | null;
  waitlist: { subscribed: number; invited: number; converted: number } | null;
  loyalty: { issuedCents: number; returnedCents: number } | null;
  recovery: {
    sent: number;
    recoveredOrganizations: number;
    recoveredRevenueCents: number;
  } | null;
}

async function safe<T>(fn: () => Promise<T>): Promise<T | null> {
  try {
    return await fn();
  } catch {
    return null;
  }
}

export async function experienceOverview(
  db: PrismaClient,
  now: Date = new Date(),
): Promise<ExperienceOverview> {
  const [nps, onboarding, waitlist, loyalty, recovery] = await Promise.all([
    safe(async () => {
      const r = await loadNpsReport(
        db,
        { from: new Date(now.getTime() - 90 * 86_400_000), to: now },
        now,
      );
      return { score: r.nps, responses: r.total };
    }),
    safe(async () => {
      const m = await loadMetrics(db, "erp_juridico");
      return {
        organizations: m.organizations,
        completed: m.completed,
        abandoned: m.abandoned,
      };
    }),
    safe(async () => {
      const rows = await db.saasWaitlistEntry.groupBy({
        by: ["status"],
        where: { deletedAt: null },
        _count: { _all: true },
      });
      const n = (s: string) =>
        rows.find((r) => r.status === s)?._count._all ?? 0;
      return {
        subscribed: n("SUBSCRIBED"),
        invited: n("INVITED"),
        converted: n("CONVERTED"),
      };
    }),
    safe(async () => {
      const r = await loyaltyResults(db);
      return {
        issuedCents: r.programs.reduce((s, p) => s + p.issuedCents, 0),
        returnedCents: r.programs.reduce((s, p) => s + p.returnedCents, 0),
      };
    }),
    safe(async () => {
      const r = await recoveryReport(db);
      return {
        sent: r.totalSent,
        recoveredOrganizations: r.recoveredOrganizations,
        recoveredRevenueCents: r.recoveredRevenueCents,
      };
    }),
  ]);
  return { nps, onboarding, waitlist, loyalty, recovery };
}
