/**
 * Relatório de Planejamentos — agregação sobre `ProjectPlan` (Evolução
 * Reuniões MyFamily) + as `Task` vinculadas (`Task.projectPlanId`). Não
 * introduz nenhuma entidade nova: `ProjectPlan.name` continua sendo a fonte
 * de verdade do planejamento (ver nota no schema); este módulo só lê e
 * agrega o que já existe.
 */

import { prisma } from "@backend/lib/prisma";
import type { Prisma } from "@prisma/client";
import { getActiveSpace } from "@backend/lib/spaces/server";
import { getCurrentTenantId } from "@backend/lib/tenant/context";
import { todayDateOnlyUtc } from "@backend/lib/usuarios/classify-hours";
import { DEFAULT_TIMEZONE } from "@backend/lib/usuarios/schedule";
import {
  planDurationDays,
  planProgressPercent,
  planPendingCount,
} from "./calc";
import type {
  PlanejamentosReportFilters,
  PlanejamentosReportDTO,
  PlanejamentoReportRow,
} from "./types";

function toDateOnly(d: Date): string {
  return d.toISOString().slice(0, 10);
}

export async function getPlanejamentosReport(
  filters: PlanejamentosReportFilters,
): Promise<PlanejamentosReportDTO> {
  const space = await getActiveSpace();
  const tenantId = await getCurrentTenantId();

  const startDateFilter: Prisma.DateTimeFilter = {};
  if (filters.from)
    startDateFilter.gte = new Date(`${filters.from}T00:00:00.000Z`);
  if (filters.to) startDateFilter.lte = new Date(`${filters.to}T23:59:59.999Z`);

  const where: Prisma.ProjectPlanWhereInput = {
    tenantId,
    space: space.id,
    deletedAt: null,
    ...(Object.keys(startDateFilter).length
      ? { startDate: startDateFilter }
      : {}),
    // Tela de detalhe: filtra a ESTE plano, mas tenantId/space acima
    // continuam obrigatórios no AND — um id de outro tenant/space nunca
    // bate aqui (isolamento por construção, não por checagem extra).
    ...(filters.planId ? { id: filters.planId } : {}),
  };

  const page = filters.page;
  const pageSize = filters.pageSize;

  const [total, plans] = await Promise.all([
    prisma.projectPlan.count({ where }),
    prisma.projectPlan.findMany({
      where,
      orderBy: [{ startDate: "desc" }],
      skip: (page - 1) * pageSize,
      take: pageSize,
      select: {
        id: true,
        name: true,
        startDate: true,
        endDate: true,
        meetingId: true,
        status: true,
        reviewedAt: true,
        completedAt: true,
        complexity: true,
        plannedEstimatedMinutes: true,
      },
    }),
  ]);

  const planIds = plans.map((p) => p.id);
  // Reuniões do plano vêm da relação NOVA (`Meeting.projectPlanId`), não do
  // legado `ProjectPlan.meetingId`: um projeto pode ter várias reuniões
  // agora, e pode não ter nenhuma. A migration fez o backfill do lado novo,
  // então esta leitura cobre também os projetos antigos.

  // `in: []` (planIds/meetingIds vazios, ex.: página sem planos) devolve
  // resultado vazio direto do Postgres — não precisa de guarda condicional
  // nem duplica o shape das 4 queries num branch alternativo.
  const [statusGroups, sumGroups, overdueGroups, meetings] = await Promise.all([
    prisma.task.groupBy({
      by: ["projectPlanId", "status"],
      where: { projectPlanId: { in: planIds }, deletedAt: null },
      _count: { _all: true },
    }),
    prisma.task.groupBy({
      by: ["projectPlanId"],
      where: { projectPlanId: { in: planIds }, deletedAt: null },
      _count: { _all: true },
      _sum: { estimatedMinutes: true, trackedSeconds: true },
    }),
    // "Atrasada" = prazo ANTES de hoje em America/Sao_Paulo — mesma fonte de
    // dashboard/kpis.ts e relatorios/tarefas-report.ts (nunca conta tarefa
    // de hoje como atrasada).
    prisma.task.groupBy({
      by: ["projectPlanId"],
      where: {
        projectPlanId: { in: planIds },
        deletedAt: null,
        status: { notIn: space.board.inactiveStatuses },
        dueDate: { lt: todayDateOnlyUtc(DEFAULT_TIMEZONE) },
      },
      _count: { _all: true },
    }),
    prisma.meeting.findMany({
      where: { projectPlanId: { in: planIds } },
      // `startedAt asc` + Map que não sobrescreve = a reunião de ORIGEM do
      // projeto, que é a que o relatório sempre mostrou.
      orderBy: { startedAt: "asc" },
      select: { projectPlanId: true, title: true },
    }),
  ]);

  const meetingTitleByPlan = new Map<string, string>();
  for (const m of meetings) {
    if (m.projectPlanId && !meetingTitleByPlan.has(m.projectPlanId)) {
      meetingTitleByPlan.set(m.projectPlanId, m.title);
    }
  }
  const sumByPlan = new Map(sumGroups.map((g) => [g.projectPlanId, g]));
  const overdueByPlan = new Map(
    overdueGroups.map((g) => [g.projectPlanId, g._count._all]),
  );
  const doneCancelledByPlan = new Map<
    string,
    { done: number; cancelled: number }
  >();
  for (const g of statusGroups) {
    if (!g.projectPlanId) continue;
    const acc = doneCancelledByPlan.get(g.projectPlanId) ?? {
      done: 0,
      cancelled: 0,
    };
    if (space.board.doneStatuses.includes(g.status)) acc.done += g._count._all;
    if (g.status === "CANCELLED") acc.cancelled += g._count._all;
    doneCancelledByPlan.set(g.projectPlanId, acc);
  }

  const items: PlanejamentoReportRow[] = plans.map((p) => {
    const sums = sumByPlan.get(p.id);
    const taskCount = sums?._count._all ?? 0;
    const { done, cancelled } = doneCancelledByPlan.get(p.id) ?? {
      done: 0,
      cancelled: 0,
    };
    return {
      id: p.id,
      name: p.name,
      startDate: toDateOnly(p.startDate),
      endDate: toDateOnly(p.endDate),
      durationDays: planDurationDays(p.startDate, p.endDate),
      status: p.status,
      reviewedAt: p.reviewedAt ? p.reviewedAt.toISOString() : null,
      completedAt: p.completedAt ? p.completedAt.toISOString() : null,
      taskCount,
      doneCount: done,
      pendingCount: planPendingCount(taskCount, done, cancelled),
      overdueCount: overdueByPlan.get(p.id) ?? 0,
      progressPercent: planProgressPercent(done, taskCount),
      estimatedMinutes: sums?._sum.estimatedMinutes ?? 0,
      trackedSeconds: sums?._sum.trackedSeconds ?? 0,
      complexity: p.complexity,
      plannedEstimatedMinutes: p.plannedEstimatedMinutes,
      meetingTitle: meetingTitleByPlan.get(p.id) ?? null,
    };
  });

  return {
    from: filters.from ?? null,
    to: filters.to ?? null,
    plans: { items, total, page, pageSize },
  };
}
