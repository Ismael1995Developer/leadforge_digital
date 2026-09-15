/**
 * Read-model operacional do projeto (MyFamily Fase C1).
 *
 * Responde, em poucas queries agregadas, o que a área Projetos vai precisar:
 * progresso, chamados relacionados, saldo da reserva do Beta e estado da
 * garantia. NÃO é a página — é a fonte de verdade que ela vai consumir, e o
 * que permite provar as regras por teste antes de existir tela.
 *
 * Regra central, e o motivo deste arquivo existir separado do relatório
 * antigo: **chamado relacionado NÃO entra no progresso**. Um projeto com 8
 * de 10 tarefas concluídas está em 80% mesmo depois de abrir 5 chamados de
 * garantia — ele não virou 8 de 15. Chamado é ocorrência paralela, não
 * escopo planejado.
 */

import type { ProjectPlanStageCode } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { getSpace } from "@/lib/spaces/config";
import { currentStage, warrantyWindow, type StageSnapshot } from "./stage-flow";
import {
  betaReserveBalance,
  type BetaReserve,
} from "@/lib/tickets/project-link";

export interface ProjectTicketTally {
  total: number;
  /** Bugs com vínculo aprovado na etapa BETA (consomem a reserva). */
  betaBugs: number;
  /** Melhorias vinculadas durante o Beta — faturáveis, fora da reserva. */
  betaImprovements: number;
  /** Bugs cobertos pela garantia. */
  warrantyBugs: number;
  /** Segundos REAIS gastos em bugs do Beta. */
  betaBugTrackedSeconds: number;
  /** Chamados que já sinalizaram necessidade de horas complementares. */
  complementaryHoursRequired: number;
}

export interface ProjectProgress {
  /** Só tarefas PLANEJADAS: chamado relacionado nunca entra aqui. */
  plannedTaskCount: number;
  doneTaskCount: number;
  /** `null` quando não há tarefa planejada — nunca divide por zero. */
  progressPercent: number | null;
  estimatedMinutes: number;
  trackedSeconds: number;
}

export interface ProjectWarrantyView {
  startAt: string | null;
  endAt: string | null;
  daysRemaining: number | null;
  status: "NOT_STARTED" | "ACTIVE" | "EXPIRED";
}

export interface ProjectOperationalSummary {
  projectPlanId: string;
  name: string;
  currentStageCode: ProjectPlanStageCode | null;
  progress: ProjectProgress;
  tickets: ProjectTicketTally;
  betaReserve: BetaReserve;
  warranty: ProjectWarrantyView;
}

/**
 * Resumo operacional de UM projeto.
 *
 * Quatro queries agregadas, não uma por tarefa ou por chamado: a área
 * Projetos lista vários projetos e um `for` com consulta dentro viraria N+1
 * imediatamente.
 */
export async function getProjectOperationalSummary(input: {
  projectPlanId: string;
  tenantId: string;
  space: string;
  now?: Date;
}): Promise<ProjectOperationalSummary | null> {
  const now = input.now ?? new Date();
  const spaceConfig = getSpace(input.space as never);

  const plan = await prisma.projectPlan.findFirst({
    where: {
      id: input.projectPlanId,
      tenantId: input.tenantId,
      space: input.space,
      deletedAt: null,
    },
    select: {
      id: true,
      name: true,
      warrantyDaysSnapshot: true,
      stages: {
        where: { deletedAt: null },
        select: {
          code: true,
          status: true,
          completedAt: true,
          estimatedMinutes: true,
        },
      },
    },
  });
  if (!plan) return null;

  const [plannedAgg, plannedByStatus, ticketRows] = await Promise.all([
    // PLANEJADAS: vinculadas ao projeto e SEM chamado. O `ticketId: null` é
    // defesa em profundidade — hoje a Task de um chamado nem recebe
    // `projectPlanId`, mas se um dia receber, o progresso não pode mudar.
    prisma.task.aggregate({
      _count: { _all: true },
      _sum: { estimatedMinutes: true, trackedSeconds: true },
      where: {
        projectPlanId: plan.id,
        ticketId: null,
        deletedAt: null,
      },
    }),
    prisma.task.groupBy({
      by: ["status"],
      where: { projectPlanId: plan.id, ticketId: null, deletedAt: null },
      _count: { _all: true },
    }),
    prisma.ticket.findMany({
      where: {
        projectPlanId: plan.id,
        projectLinkState: "APPROVED",
        deletedAt: null,
      },
      select: {
        workKind: true,
        projectStageCodeAtLink: true,
        complementaryHoursRequired: true,
        taskId: true,
      },
    }),
  ]);

  const doneTaskCount = plannedByStatus
    .filter((g) => spaceConfig.board.doneStatuses.includes(g.status))
    .reduce((sum, g) => sum + g._count._all, 0);
  const plannedTaskCount = plannedAgg._count._all;

  // Horas reais dos bugs do Beta — uma query só para todas as Tasks deles.
  const betaBugTaskIds = ticketRows
    .filter((t) => t.workKind === "BUG" && t.projectStageCodeAtLink === "BETA")
    .map((t) => t.taskId)
    .filter((v): v is string => Boolean(v));
  const bugAgg = betaBugTaskIds.length
    ? await prisma.task.aggregate({
        _sum: { trackedSeconds: true },
        where: { id: { in: betaBugTaskIds } },
      })
    : { _sum: { trackedSeconds: 0 } };
  const betaBugTrackedSeconds = bugAgg._sum.trackedSeconds ?? 0;

  const stages: StageSnapshot[] = plan.stages;
  const betaStage = plan.stages.find((s) => s.code === "BETA");
  const window = warrantyWindow({
    betaCompletedAt: betaStage?.completedAt ?? null,
    warrantyDaysSnapshot: plan.warrantyDaysSnapshot,
    now,
  });

  return {
    projectPlanId: plan.id,
    name: plan.name,
    currentStageCode: currentStage(stages)?.code ?? null,
    progress: {
      plannedTaskCount,
      doneTaskCount,
      progressPercent:
        plannedTaskCount === 0
          ? null
          : Math.round((doneTaskCount / plannedTaskCount) * 100),
      estimatedMinutes: plannedAgg._sum.estimatedMinutes ?? 0,
      trackedSeconds: plannedAgg._sum.trackedSeconds ?? 0,
    },
    tickets: {
      total: ticketRows.length,
      betaBugs: ticketRows.filter(
        (t) => t.workKind === "BUG" && t.projectStageCodeAtLink === "BETA",
      ).length,
      betaImprovements: ticketRows.filter(
        (t) =>
          t.workKind === "IMPROVEMENT" && t.projectStageCodeAtLink === "BETA",
      ).length,
      warrantyBugs: ticketRows.filter(
        (t) => t.workKind === "BUG" && t.projectStageCodeAtLink === "WARRANTY",
      ).length,
      betaBugTrackedSeconds,
      complementaryHoursRequired: ticketRows.filter(
        (t) => t.complementaryHoursRequired,
      ).length,
    },
    betaReserve: betaReserveBalance({
      reserveMinutes: betaStage?.estimatedMinutes ?? null,
      bugTrackedSeconds: betaBugTrackedSeconds,
    }),
    warranty: {
      startAt: window ? window.startAt.toISOString() : null,
      endAt: window ? window.endAt.toISOString() : null,
      daysRemaining: window ? window.daysRemaining : null,
      status: !window ? "NOT_STARTED" : window.active ? "ACTIVE" : "EXPIRED",
    },
  };
}
