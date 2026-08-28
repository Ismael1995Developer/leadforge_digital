/**
 * Relatório de Tarefas — agregação sobre `Task` (mesmo model do Kanban),
 * escopada por tenant+espaço. Período sempre por `createdAt` ("total criado"
 * no intervalo); os demais filtros refinam o MESMO conjunto. Só leitura:
 * counts/aggregate no banco (nunca carrega o board inteiro em memória) +
 * uma página de linhas para a listagem.
 */

import { prisma } from "@/lib/prisma";
import type { Prisma } from "@prisma/client";
import { getActiveSpace } from "@/lib/spaces/server";
import { getCurrentTenantId } from "@/lib/tenant/context";
import {
  zonedTimeToUtc,
  todayDateOnlyUtc,
} from "@/lib/usuarios/classify-hours";
import { DEFAULT_TIMEZONE } from "@/lib/usuarios/schedule";
import { parseDateStr, nextDateStr } from "@/lib/shared/dates";
import { computeAdherencePercent } from "@/lib/tarefas/time";
import { summarizeTaskStatuses } from "./calc";
import type {
  TarefasReportFilters,
  TarefasReportDTO,
  TarefaReportRow,
} from "./types";

/** Início/fim (exclusivo) do período pedido, em UTC real a partir do fuso de
 *  referência da operação — mesma técnica de `getJornada` (nunca a hora local
 *  do processo). */
function periodBounds(from: string, to: string) {
  const { year: fy, month: fm, day: fd } = parseDateStr(from);
  const { year: ty, month: tm, day: td } = parseDateStr(nextDateStr(to));
  return {
    gte: zonedTimeToUtc(fy, fm, fd, 0, DEFAULT_TIMEZONE),
    lt: zonedTimeToUtc(ty, tm, td, 0, DEFAULT_TIMEZONE),
  };
}

export async function getTarefasReport(
  filters: TarefasReportFilters,
): Promise<TarefasReportDTO> {
  const space = await getActiveSpace();
  const tenantId = await getCurrentTenantId();

  const where: Prisma.TaskWhereInput = {
    tenantId,
    space: space.id,
    deletedAt: null,
    createdAt: periodBounds(filters.from, filters.to),
    ...(filters.status ? { status: filters.status } : {}),
    ...(filters.assigneeId ? { assigneeId: filters.assigneeId } : {}),
    ...(filters.priority ? { priority: filters.priority } : {}),
    ...(filters.projectPlanId ? { projectPlanId: filters.projectPlanId } : {}),
  };

  // "Atrasada" = prazo ANTES de hoje em America/Sao_Paulo (nunca hoje —
  // `todayDateOnlyUtc` é meia-noite de HOJE, não de amanhã) — mesma fonte
  // de `dashboard/kpis.ts`. Só faz sentido para status ativo — quando o
  // filtro já travou um status específico (ex.: DONE), a contagem de
  // atrasadas herda esse mesmo filtro (spread mantém `status` de `where`);
  // só quando nenhum status foi escolhido é que restringimos aos ativos aqui.
  const overdueWhere: Prisma.TaskWhereInput = {
    ...where,
    dueDate: { lt: todayDateOnlyUtc(DEFAULT_TIMEZONE) },
    ...(filters.status
      ? {}
      : { status: { notIn: space.board.inactiveStatuses } }),
  };

  const [totalCreated, statusGroups, overdue, sums] = await Promise.all([
    prisma.task.count({ where }),
    prisma.task.groupBy({ by: ["status"], where, _count: { _all: true } }),
    prisma.task.count({ where: overdueWhere }),
    prisma.task.aggregate({
      where,
      _sum: { estimatedMinutes: true, trackedSeconds: true },
    }),
  ]);

  const { done, cancelled, inProgress } = summarizeTaskStatuses(
    statusGroups,
    space.board.doneStatuses,
    totalCreated,
  );

  const estimatedSeconds = (sums._sum.estimatedMinutes ?? 0) * 60;
  const trackedSeconds = sums._sum.trackedSeconds ?? 0;
  const adherencePercent = computeAdherencePercent(
    estimatedSeconds,
    trackedSeconds,
  );

  const page = filters.page;
  const pageSize = filters.pageSize;
  const rows = await prisma.task.findMany({
    where,
    orderBy: [{ createdAt: "desc" }],
    skip: (page - 1) * pageSize,
    take: pageSize,
    select: {
      id: true,
      title: true,
      status: true,
      priority: true,
      dueDate: true,
      estimatedMinutes: true,
      trackedSeconds: true,
      meetingId: true,
      projectPlanId: true,
      assignee: { select: { name: true } },
    },
  });

  // Batch de nomes de reunião/planejamento — mesmo padrão de
  // attachContactNames em lib/tarefas/repository.ts (nunca N+1 por linha).
  const meetingIds = [
    ...new Set(rows.map((r) => r.meetingId).filter(Boolean)),
  ] as string[];
  const planIds = [
    ...new Set(rows.map((r) => r.projectPlanId).filter(Boolean)),
  ] as string[];
  const [meetings, plans] = await Promise.all([
    meetingIds.length
      ? prisma.meeting.findMany({
          where: { id: { in: meetingIds } },
          select: { id: true, title: true },
        })
      : Promise.resolve([]),
    planIds.length
      ? prisma.projectPlan.findMany({
          where: { id: { in: planIds } },
          select: { id: true, name: true },
        })
      : Promise.resolve([]),
  ]);
  const meetingTitleById = new Map(meetings.map((m) => [m.id, m.title]));
  const planNameById = new Map(plans.map((p) => [p.id, p.name]));

  const items: TarefaReportRow[] = rows.map((r) => ({
    id: r.id,
    title: r.title,
    status: r.status,
    priority: r.priority,
    assigneeName: r.assignee?.name ?? null,
    dueDate: r.dueDate ? r.dueDate.toISOString() : null,
    estimatedMinutes: r.estimatedMinutes,
    trackedSeconds: r.trackedSeconds,
    meetingTitle: r.meetingId
      ? (meetingTitleById.get(r.meetingId) ?? null)
      : null,
    projectPlanName: r.projectPlanId
      ? (planNameById.get(r.projectPlanId) ?? null)
      : null,
  }));

  return {
    from: filters.from,
    to: filters.to,
    totalCreated,
    done,
    inProgress,
    overdue,
    cancelled,
    estimatedSeconds,
    trackedSeconds,
    adherencePercent,
    tasks: { items, total: totalCreated, page, pageSize },
  };
}
