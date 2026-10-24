/**
 * KPIs comerciais (CRM Fase 5) — receita ganha, taxa de conversão, ticket
 * médio, valor em aberto por etapa e progresso da meta do período. Lê
 * Deal/PipelineStage/SalesGoal direto, sem depender do repositório do
 * Kanban (mesmo padrão de lib/comercial/follow-up.ts).
 */

import { prisma } from "@backend/lib/prisma";
import type { Prisma } from "@prisma/client";
import { getCurrentTenantId } from "@backend/lib/tenant/context";
import { getActiveSpaceId } from "@backend/lib/spaces/server";

function dec(d: Prisma.Decimal | null): number {
  return d == null ? 0 : Number(d);
}

export interface ComercialKpiStageValue {
  stageId: string;
  stageName: string;
  color: string | null;
  value: number;
  count: number;
}

export interface ComercialKpiAssigneeValue {
  assigneeId: string | null;
  assigneeName: string;
  revenueWon: number;
  dealsWon: number;
}

export interface ComercialKpiGoal {
  targetRevenue: number | null;
  targetDeals: number | null;
  /** Receita ganha / meta de receita (0–1+); null sem meta de receita. */
  progressRevenue: number | null;
  /** Negócios ganhos / meta de negócios (0–1+); null sem meta de negócios. */
  progressDeals: number | null;
}

export interface ComercialKpis {
  period: string;
  revenueWon: number;
  dealsWon: number;
  dealsLost: number;
  /** 0–1. */
  winRate: number;
  avgTicket: number;
  pipelineValue: number;
  pipelineByStage: ComercialKpiStageValue[];
  /** Ranking por vendedor (vazio quando filtrado por `assigneeId`). */
  byAssignee: ComercialKpiAssigneeValue[];
  goal: ComercialKpiGoal | null;
}

function monthRange(period: string): { start: Date; end: Date } {
  const [y, m] = period.split("-").map(Number);
  return {
    start: new Date(Date.UTC(y, m - 1, 1)),
    end: new Date(Date.UTC(y, m, 1)),
  };
}

export function currentPeriod(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
}

export async function getComercialKpis(
  params: { period?: string; assigneeId?: string } = {},
): Promise<ComercialKpis> {
  const tenantId = await getCurrentTenantId();
  const space = await getActiveSpaceId();
  const period = params.period ?? currentPeriod();
  const { start, end } = monthRange(period);
  const assigneeFilter = params.assigneeId
    ? { assigneeId: params.assigneeId }
    : {};

  const [wonAgg, dealsLost, openDeals, goalRow] = await Promise.all([
    prisma.deal.aggregate({
      where: {
        tenantId,
        space,
        deletedAt: null,
        stage: "WON",
        wonAt: { gte: start, lt: end },
        ...assigneeFilter,
      },
      _sum: { estimatedValue: true },
      _count: { _all: true },
    }),
    prisma.deal.count({
      where: {
        tenantId,
        space,
        deletedAt: null,
        stage: "LOST",
        lostAt: { gte: start, lt: end },
        ...assigneeFilter,
      },
    }),
    prisma.deal.findMany({
      where: {
        tenantId,
        space,
        deletedAt: null,
        stage: { notIn: ["WON", "LOST"] },
        ...assigneeFilter,
      },
      select: { estimatedValue: true, stageId: true },
    }),
    prisma.salesGoal.findFirst({
      where: { tenantId, space, period, assigneeId: params.assigneeId ?? null },
    }),
  ]);

  const revenueWon = dec(wonAgg._sum.estimatedValue);
  const dealsWon = wonAgg._count._all;
  const winRate =
    dealsWon + dealsLost > 0 ? dealsWon / (dealsWon + dealsLost) : 0;
  const avgTicket = dealsWon > 0 ? revenueWon / dealsWon : 0;

  const byStage = new Map<string, { value: number; count: number }>();
  let pipelineValue = 0;
  for (const d of openDeals) {
    if (!d.stageId) continue;
    const value = dec(d.estimatedValue);
    pipelineValue += value;
    const entry = byStage.get(d.stageId) ?? { value: 0, count: 0 };
    entry.value += value;
    entry.count += 1;
    byStage.set(d.stageId, entry);
  }
  const stageRows = byStage.size
    ? await prisma.pipelineStage.findMany({
        where: { id: { in: [...byStage.keys()] } },
        orderBy: { order: "asc" },
        select: { id: true, name: true, color: true },
      })
    : [];
  const pipelineByStage: ComercialKpiStageValue[] = stageRows.map((s) => ({
    stageId: s.id,
    stageName: s.name,
    color: s.color,
    value: byStage.get(s.id)?.value ?? 0,
    count: byStage.get(s.id)?.count ?? 0,
  }));

  let byAssignee: ComercialKpiAssigneeValue[] = [];
  if (!params.assigneeId) {
    const grouped = await prisma.deal.groupBy({
      by: ["assigneeId"],
      where: {
        tenantId,
        space,
        deletedAt: null,
        stage: "WON",
        wonAt: { gte: start, lt: end },
      },
      _sum: { estimatedValue: true },
      _count: { _all: true },
    });
    const ids = grouped
      .map((g) => g.assigneeId)
      .filter((v): v is string => Boolean(v));
    const users = ids.length
      ? await prisma.user.findMany({
          where: { id: { in: ids } },
          select: { id: true, name: true },
        })
      : [];
    const nameById = new Map(users.map((u) => [u.id, u.name]));
    byAssignee = grouped
      .map((g) => ({
        assigneeId: g.assigneeId,
        assigneeName: g.assigneeId
          ? (nameById.get(g.assigneeId) ?? "Sem nome")
          : "Sem responsável",
        revenueWon: dec(g._sum.estimatedValue),
        dealsWon: g._count._all,
      }))
      .sort((a, b) => b.revenueWon - a.revenueWon);
  }

  const goal: ComercialKpiGoal | null = goalRow
    ? {
        targetRevenue: dec(goalRow.targetRevenue) || null,
        targetDeals: goalRow.targetDeals,
        progressRevenue:
          goalRow.targetRevenue != null && dec(goalRow.targetRevenue) > 0
            ? revenueWon / dec(goalRow.targetRevenue)
            : null,
        progressDeals:
          goalRow.targetDeals != null && goalRow.targetDeals > 0
            ? dealsWon / goalRow.targetDeals
            : null,
      }
    : null;

  return {
    period,
    revenueWon,
    dealsWon,
    dealsLost,
    winRate,
    avgTicket,
    pipelineValue,
    pipelineByStage,
    byAssignee,
    goal,
  };
}
