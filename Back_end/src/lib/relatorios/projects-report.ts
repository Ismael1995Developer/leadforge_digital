/**
 * Relatório de Projetos (MyFamily Fase C3).
 *
 * Reaproveita o read-model da área Projetos (`getProjectOperationalSummaries`,
 * número fixo de queries) — progresso, horas, reserva do Beta e garantia
 * saem da MESMA fonte que a tela de Projetos usa, então os números batem.
 *
 * Período:
 * - lista os projetos que EXISTIRAM no período (criados antes do fim e não
 *   concluídos antes do início);
 * - "criados/concluídos no período" usam `createdAt` e a conclusão da última
 *   etapa;
 * - chamados "no período" contam só CORREÇÕES com vínculo aprovado abertas no
 *   período — o chamado que originou um projeto (`originTicketId`) é outra
 *   relação e nunca entra aqui;
 * - etapa, reserva e garantia são a situação ATUAL (saldo, não fluxo).
 *
 * Colaborador: projetos em que ele tem tarefa planejada atribuída.
 */

import type { TicketBillingKind, TicketWorkKind } from "@prisma/client";
import { prisma } from "@backend/lib/prisma";
import { getProjectOperationalSummaries } from "@backend/lib/planejamentos/operational-summary";
import {
  countByStageFilter,
  PROJECT_STAGE_FILTERS,
} from "@backend/lib/planejamentos/workspace";
import {
  projectAliveInPeriod,
  projectCompletedAt,
  projectHoursBudget,
  sumHoursBudgets,
} from "./indicators";
import { reportPeriodBounds } from "./period";
import type { ReportContext, ReportFilters } from "./context";
import type {
  ProjectReportRow,
  ProjectsReportDTO,
  ReportCountRow,
} from "./types";

const STAGE_FILTER_LABELS: Record<string, string> = {
  PLANNING: "Planejamento",
  DEVELOPMENT: "Desenvolvimento",
  QA: "QA",
  BETA: "Beta",
  WARRANTY: "Garantia",
  COMPLETED: "Concluídos",
  CANCELLED: "Cancelados",
};

interface PeriodTicketTally {
  inPeriod: number;
  betaBugsInPeriod: number;
  warrantyInPeriod: number;
  improvementsInPeriod: number;
  billableAmountCents: number;
}

function tallyTicketGroups(
  groups: readonly {
    projectPlanId: string | null;
    workKind: TicketWorkKind | null;
    billingKind: TicketBillingKind;
    projectStageCodeAtLink: string | null;
    _count: { _all: number };
    _sum: { estimatedAmountCents: number | null };
  }[],
): Map<string, PeriodTicketTally> {
  const map = new Map<string, PeriodTicketTally>();
  for (const g of groups) {
    if (!g.projectPlanId) continue;
    const acc = map.get(g.projectPlanId) ?? {
      inPeriod: 0,
      betaBugsInPeriod: 0,
      warrantyInPeriod: 0,
      improvementsInPeriod: 0,
      billableAmountCents: 0,
    };
    const n = g._count._all;
    acc.inPeriod += n;
    if (g.workKind === "BUG" && g.projectStageCodeAtLink === "BETA") {
      acc.betaBugsInPeriod += n;
    }
    if (g.projectStageCodeAtLink === "WARRANTY") acc.warrantyInPeriod += n;
    if (g.workKind === "IMPROVEMENT") acc.improvementsInPeriod += n;
    if (g.billingKind === "BILLABLE") {
      acc.billableAmountCents += g._sum.estimatedAmountCents ?? 0;
    }
    map.set(g.projectPlanId, acc);
  }
  return map;
}

export async function getProjectsReport(
  ctx: ReportContext,
  filters: ReportFilters,
): Promise<ProjectsReportDTO> {
  const bounds = reportPeriodBounds(filters.from, filters.to);

  let assignedPlanIds: string[] | undefined;
  if (filters.userId) {
    const groups = await prisma.task.groupBy({
      by: ["projectPlanId"],
      where: {
        tenantId: ctx.tenantId,
        space: ctx.space.id,
        assigneeId: filters.userId,
        projectPlanId: { not: null },
        ticketId: null,
        deletedAt: null,
      },
    });
    assignedPlanIds = groups
      .map((g) => g.projectPlanId)
      .filter((id): id is string => Boolean(id));
  }

  let projectPlanIds: string[] | undefined = assignedPlanIds;
  if (filters.projectPlanId) {
    projectPlanIds =
      !assignedPlanIds || assignedPlanIds.includes(filters.projectPlanId)
        ? [filters.projectPlanId]
        : [];
  }

  const [summaries, createdRows] = await Promise.all([
    getProjectOperationalSummaries({
      tenantId: ctx.tenantId,
      space: ctx.space.id,
      projectPlanIds,
      now: ctx.now,
    }),
    prisma.projectPlan.findMany({
      where: {
        tenantId: ctx.tenantId,
        space: ctx.space.id,
        deletedAt: null,
        ...(projectPlanIds ? { id: { in: projectPlanIds } } : {}),
      },
      select: { id: true, createdAt: true },
    }),
  ]);
  const createdAtById = new Map(createdRows.map((r) => [r.id, r.createdAt]));

  const alive = summaries
    .map((s) => ({
      summary: s,
      createdAt: createdAtById.get(s.projectPlanId) ?? new Date(0),
      completedAt: projectCompletedAt(s.stages),
    }))
    .filter((p) => projectAliveInPeriod(p, bounds));
  const ids = alive.map((p) => p.summary.projectPlanId);

  const ticketGroups = ids.length
    ? await prisma.ticket.groupBy({
        by: [
          "projectPlanId",
          "workKind",
          "billingKind",
          "projectStageCodeAtLink",
        ],
        where: {
          tenantId: ctx.tenantId,
          space: ctx.space.id,
          deletedAt: null,
          projectPlanId: { in: ids },
          projectLinkState: "APPROVED",
          createdAt: bounds,
        },
        _count: { _all: true },
        _sum: { estimatedAmountCents: true },
      })
    : [];
  const periodTickets = tallyTicketGroups(ticketGroups);

  const projects: ProjectReportRow[] = alive.map(
    ({ summary: s, createdAt, completedAt }) => {
      const t = periodTickets.get(s.projectPlanId);
      const row: ProjectReportRow = {
        id: s.projectPlanId,
        name: s.name,
        overallStatus: s.card.overallStatus,
        currentStageCode: s.card.currentStage?.code ?? null,
        currentStageLabel: s.card.currentStage?.label ?? null,
        createdAt: createdAt.toISOString(),
        completedAt,
        progress: {
          plannedTaskCount: s.progress.plannedTaskCount,
          doneTaskCount: s.progress.doneTaskCount,
          progressPercent: s.progress.progressPercent,
        },
        hours: projectHoursBudget({
          baselineMinutes: s.card.hours.estimatedMinutes,
          executedSeconds: s.card.hours.executedSeconds,
        }),
        tickets: {
          linkedTotal: s.tickets.total,
          inPeriod: t?.inPeriod ?? 0,
          betaBugsInPeriod: t?.betaBugsInPeriod ?? 0,
          warrantyInPeriod: t?.warrantyInPeriod ?? 0,
          improvementsInPeriod: t?.improvementsInPeriod ?? 0,
        },
        betaReserve: s.betaReserve,
        warranty: {
          ...s.warranty,
          tickets: s.tickets.warrantyBugs + s.tickets.warrantyImprovements,
          trackedSeconds: s.occurrenceHours.warrantyTicketSeconds,
        },
      };
      if (ctx.isAdmin) {
        row.billableAmountInPeriodCents = t?.billableAmountCents ?? 0;
      }
      return row;
    },
  );

  const stageCounts = countByStageFilter(
    alive.map((p) => ({
      currentStageCode: p.summary.currentStageCode,
      overallStatus: p.summary.card.overallStatus,
    })),
  );
  const byStage: ReportCountRow[] = PROJECT_STAGE_FILTERS.filter(
    (f) => f !== "ALL",
  ).map((f) => ({
    key: f,
    label: STAGE_FILTER_LABELS[f] ?? f,
    count: stageCounts[f],
  }));

  const inPeriod = (iso: string | null) =>
    iso != null &&
    new Date(iso).getTime() >= bounds.gte.getTime() &&
    new Date(iso).getTime() < bounds.lt.getTime();

  const count = (pred: (p: ProjectReportRow) => boolean) =>
    projects.filter(pred).length;

  return {
    from: filters.from,
    to: filters.to,
    totals: {
      listed: projects.length,
      createdInPeriod: count((p) => inPeriod(p.createdAt)),
      completedInPeriod: count((p) => inPeriod(p.completedAt)),
      active: count((p) => p.overallStatus !== "COMPLETED"),
      inBeta: stageCounts.BETA,
      inWarranty: count((p) => p.overallStatus === "IN_WARRANTY"),
      warrantyEnded: count((p) => p.overallStatus === "WARRANTY_ENDED"),
      completed: count((p) => p.overallStatus === "COMPLETED"),
    },
    byStage,
    hours: sumHoursBudgets(projects.map((p) => p.hours)),
    beta: {
      reserveMinutes: projects.reduce(
        (s, p) => s + p.betaReserve.reserveMinutes,
        0,
      ),
      usedMinutes: projects.reduce((s, p) => s + p.betaReserve.usedMinutes, 0),
      remainingMinutes: projects.reduce(
        (s, p) => s + p.betaReserve.remainingMinutes,
        0,
      ),
      overflowMinutes: projects.reduce(
        (s, p) => s + p.betaReserve.overflowMinutes,
        0,
      ),
    },
    warranty: {
      active: count((p) => p.warranty.status === "ACTIVE"),
      ended: count((p) => p.warranty.status === "EXPIRED"),
      tickets: projects.reduce((s, p) => s + p.warranty.tickets, 0),
      trackedSeconds: projects.reduce(
        (s, p) => s + p.warranty.trackedSeconds,
        0,
      ),
    },
    financialVisible: ctx.isAdmin,
    projects,
  };
}
