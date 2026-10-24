/**
 * Resumo Executivo (MyFamily Fase C3) — composição dos outros relatórios.
 *
 * Não tem regra própria: chama as MESMAS funções de KPI das abas (tarefas,
 * tickets, reuniões, projetos) com os mesmos filtros, então o número do
 * Executivo é o número da aba. A única leitura nova é o tempo apontado no
 * período (soma das sessões), rotulado à parte das horas das tarefas — são
 * medidas diferentes e nunca somadas entre si.
 */

import { prisma } from "@backend/lib/prisma";
import { loadTaskKpis } from "./tarefas-report";
import { loadTicketKpis } from "./tickets-report";
import { loadMeetingKpis } from "./reunioes-report";
import { getProjectsReport } from "./projects-report";
import { percentOf, reportPeriodBounds } from "./period";
import type { ReportContext, ReportFilters } from "./context";
import type { ExecutiveReportDTO } from "./types";

export async function getExecutiveReport(
  ctx: ReportContext,
  filters: ReportFilters,
): Promise<ExecutiveReportDTO> {
  const bounds = reportPeriodBounds(filters.from, filters.to);

  const [tasks, tickets, meetings, projects, registered] = await Promise.all([
    loadTaskKpis(ctx, {
      from: filters.from,
      to: filters.to,
      assigneeId: filters.userId,
      projectPlanId: filters.projectPlanId,
    }),
    ctx.space.showTickets
      ? loadTicketKpis(ctx, filters)
      : Promise.resolve(null),
    loadMeetingKpis(ctx, {
      from: filters.from,
      to: filters.to,
      responsavelId: filters.userId,
      projectPlanId: filters.projectPlanId,
    }),
    ctx.space.showProjectWorkspace
      ? getProjectsReport(ctx, filters)
      : Promise.resolve(null),
    prisma.taskTimeEntry.aggregate({
      where: {
        tenantId: ctx.tenantId,
        space: ctx.space.id,
        startedAt: bounds,
        ...(filters.userId ? { performedById: filters.userId } : {}),
        ...(filters.projectPlanId
          ? { task: { projectPlanId: filters.projectPlanId } }
          : {}),
      },
      _sum: { seconds: true },
    }),
  ]);

  // Planejado × executado sobre as MESMAS tarefas (as concluídas no
  // período); o apontado no período inteiro fica em `registeredSeconds`.
  const deviationSeconds = tasks.doneTrackedSeconds - tasks.estimatedSeconds;

  return {
    from: filters.from,
    to: filters.to,
    projects: projects
      ? {
          active: projects.totals.active,
          inBeta: projects.totals.inBeta,
          inWarranty: projects.totals.inWarranty,
          createdInPeriod: projects.totals.createdInPeriod,
          completedInPeriod: projects.totals.completedInPeriod,
          byStage: projects.byStage,
        }
      : null,
    tasks: {
      created: tasks.totalCreated,
      done: tasks.done,
      pending: tasks.inProgress,
      overdue: tasks.overdue,
      cancelled: tasks.cancelled,
      completionRatePercent: tasks.completionRatePercent,
    },
    tickets: tickets
      ? {
          ...tickets.totals,
          slaWithinPercent: tickets.sla.withinPercent,
          overdueNow: tickets.sla.overdueNow,
        }
      : null,
    hours: {
      plannedSeconds: tasks.estimatedSeconds,
      executedSeconds: tasks.doneTrackedSeconds,
      deviationSeconds,
      deviationPercent: percentOf(deviationSeconds, tasks.estimatedSeconds),
      registeredSeconds: registered._sum.seconds ?? 0,
    },
    meetings: {
      count: meetings.totalMeetings,
      durationSeconds: meetings.totalDurationSeconds,
      tasksGenerated: meetings.tasksGenerated,
    },
  };
}
