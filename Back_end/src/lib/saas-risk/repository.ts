/**
 * Risco de cancelamento por organização (Feature-021.4): lê os fatos no banco,
 * aplica a regra pura (`score.ts`) e, na rotina diária, avisa a equipe dos
 * casos de risco alto. Só leitura de dados do cliente: nada é gravado neles.
 */

import type { Prisma, PrismaClient } from "@prisma/client";
import { logCommercialEvent } from "@backend/lib/comercial/eventos";
import { createNotificationsIdempotent } from "@backend/lib/notificacoes/repository";
import { ANNOUNCEMENT_OWNER } from "@backend/lib/saas-announcements/owner";
import { SAAS_SPACE } from "@backend/lib/spaces/config";
import {
  parseLegisproFacts,
  usageItems,
  type LegisproFacts,
} from "@backend/lib/saas-legispro-bridge/facts";
import { scoreRisk, type RiskLevel, type StandingKey } from "./score";

type Db = PrismaClient | Prisma.TransactionClient;

export interface OrganizationRiskDTO {
  organizationId: string;
  organizationName: string;
  score: number;
  level: RiskLevel;
  reasons: string[];
}

const DAY = 86_400_000;

function standingOf(status: string): StandingKey {
  switch (status) {
    case "active":
    case "cancel_at_period_end":
      return "active";
    case "past_due":
      return "past_due";
    case "read_only":
    case "suspended":
      return status;
    default:
      return "none";
  }
}

/** Todas as organizações com tenant, da maior para a menor pontuação. */
export async function listOrganizationRisks(
  db: Db,
  now: Date = new Date(),
): Promise<OrganizationRiskDTO[]> {
  const orgs = await db.saasOrganization.findMany({
    where: { tenantId: { not: null } },
    select: { id: true, name: true, tenantId: true, createdAt: true },
  });
  const tenantIds = orgs.map((o) => o.tenantId as string);
  const orgIds = orgs.map((o) => o.id);
  const since = new Date(now.getTime() - 30 * DAY);
  const recent = { tenantId: { in: tenantIds }, space: SAAS_SPACE };

  const [logins, deals, tasks, contacts, subs, nps, snapshots] =
    await Promise.all([
      db.tenantMembership.findMany({
        where: { tenantId: { in: tenantIds }, active: true },
        select: { tenantId: true, user: { select: { lastLoginAt: true } } },
      }),
      db.deal.groupBy({
        by: ["tenantId"],
        where: { ...recent, createdAt: { gte: since }, deletedAt: null },
        _count: { _all: true },
      }),
      db.task.groupBy({
        by: ["tenantId"],
        where: { ...recent, createdAt: { gte: since }, deletedAt: null },
        _count: { _all: true },
      }),
      db.crmContact.groupBy({
        by: ["tenantId"],
        where: { ...recent, createdAt: { gte: since }, deletedAt: null },
        _count: { _all: true },
      }),
      db.saasSubscription.findMany({
        where: { organizationId: { in: orgIds } },
        orderBy: { createdAt: "asc" },
        select: { organizationId: true, status: true },
      }),
      db.saasNpsResponse.findMany({
        // Feature-054: só NPS (0 a 10); CSAT (1 a 5) não entra no risco.
        where: { organizationId: { in: orgIds }, kind: "NPS" },
        orderBy: { createdAt: "asc" },
        select: { organizationId: true, score: true },
      }),
      // Feature-052.1: uso do LegisPro lido pela ponte (só números).
      db.saasProductUsageSnapshot.findMany({
        where: { organizationId: { in: orgIds }, productKey: "erp_juridico" },
        select: { organizationId: true, facts: true },
      }),
    ]);
  const legispro = new Map<string, LegisproFacts>();
  for (const sn of snapshots) {
    const f = parseLegisproFacts(sn.facts);
    if (f) legispro.set(sn.organizationId, f);
  }

  const lastLogin = new Map<string, number>();
  for (const m of logins) {
    const t = m.user.lastLoginAt?.getTime();
    if (t !== undefined) {
      lastLogin.set(m.tenantId, Math.max(lastLogin.get(m.tenantId) ?? 0, t));
    }
  }
  const activity = new Map<string, number>();
  for (const g of [...deals, ...tasks, ...contacts]) {
    activity.set(g.tenantId, (activity.get(g.tenantId) ?? 0) + g._count._all);
  }
  // A mais nova assinatura vence (ordem crescente, a última sobrescreve).
  const standing = new Map<string, StandingKey>();
  for (const s of subs) standing.set(s.organizationId, standingOf(s.status));
  const lastNps = new Map<string, number>();
  for (const n of nps) lastNps.set(n.organizationId, n.score);

  return orgs
    .map((o): OrganizationRiskDTO => {
      const lp = legispro.get(o.id);
      const flowLogin = lastLogin.get(o.tenantId as string);
      const lpLogin = lp?.lastLoginAt ? Date.parse(lp.lastLoginAt) : undefined;
      // Vale o acesso mais recente entre os produtos da organização.
      const login =
        flowLogin === undefined
          ? lpLogin
          : lpLogin === undefined
            ? flowLogin
            : Math.max(flowLogin, lpLogin);
      // O LegisPro não data os cadastros: sem série de 30 dias, "tem uso"
      // (clientes/processos) conta como uso mínimo e "nenhum" como nenhum.
      const flowActivity = activity.get(o.tenantId as string) ?? 0;
      const activity30d =
        flowActivity > 0 ? flowActivity : lp ? (usageItems(lp) > 0 ? 3 : 0) : 0;
      const r = scoreRisk({
        daysSinceLogin:
          login === undefined
            ? null
            : Math.floor((now.getTime() - login) / DAY),
        activity30d,
        standing: standing.get(o.id) ?? "none",
        lastNps: lastNps.get(o.id) ?? null,
        ageDays: Math.floor((now.getTime() - o.createdAt.getTime()) / DAY),
      });
      return {
        organizationId: o.id,
        organizationName: o.name,
        score: r.score,
        level: r.level,
        reasons: r.reasons,
      };
    })
    .sort((a, b) => b.score - a.score);
}

/** Semana ISO simples (ano + número) para não repetir o aviso na mesma semana. */
function weekKey(now: Date): string {
  const start = Date.UTC(now.getUTCFullYear(), 0, 1);
  const week = Math.floor((now.getTime() - start) / (7 * DAY));
  return `${now.getUTCFullYear()}-W${week}`;
}

/**
 * Rotina diária: avisa os Masters, uma vez por organização e por semana, dos
 * casos de risco alto. Idempotente (chave no banco). Falha de aviso não derruba
 * a rotina: vira trilha.
 */
export async function alertHighRisk(
  db: Db,
  now: Date = new Date(),
): Promise<{ high: number; created: number }> {
  const risks = (await listOrganizationRisks(db, now)).filter(
    (r) => r.level === "high",
  );
  if (risks.length === 0) return { high: 0, created: 0 };
  const masters = await db.user.findMany({
    where: { isMasterAdmin: true, active: true, kind: "HUMAN" },
    select: { id: true },
  });
  const week = weekKey(now);
  let created = 0;
  try {
    const r = await createNotificationsIdempotent(
      db,
      risks.flatMap((risk) =>
        masters.map((m) => ({
          tenantId: ANNOUNCEMENT_OWNER.tenantId,
          space: ANNOUNCEMENT_OWNER.space,
          userId: m.id,
          type: "saas.churn_risk",
          title: "Cliente SaaS em risco de cancelar",
          message: `${risk.organizationName}: ${risk.reasons.join("; ")}.`,
          entityType: "saas_organization",
          entityId: risk.organizationId,
          dedupKey: `saas-risk:${risk.organizationId}:${m.id}:${week}`,
        })),
      ),
    );
    created = r.created;
  } catch (error) {
    await logCommercialEvent({
      tenantId: ANNOUNCEMENT_OWNER.tenantId,
      space: ANNOUNCEMENT_OWNER.space,
      type: "saas.churn_risk_alert_failed",
      message: "Falha ao avisar a equipe sobre clientes em risco.",
      metadata: { reason: error instanceof Error ? error.name : "erro" },
    });
  }
  return { high: risks.length, created };
}
