/**
 * Read-model operacional do projeto (MyFamily Fase C1, em lote desde a C2).
 *
 * Responde, em poucas queries agregadas, o que a área Projetos precisa:
 * progresso, chamados relacionados, saldo da reserva do Beta, estado da
 * garantia e as horas por etapa. NÃO é a página — é a fonte de verdade que
 * ela consome, e o que permite provar as regras por teste.
 *
 * Regra central, e o motivo deste arquivo existir separado do relatório
 * antigo: **chamado relacionado NÃO entra no progresso**. Um projeto com 8
 * de 10 tarefas concluídas está em 80% mesmo depois de abrir 5 chamados de
 * garantia — ele não virou 8 de 15. Chamado é ocorrência paralela, não
 * escopo planejado.
 *
 * Em LOTE: a listagem da área Projetos mostra vários projetos de uma vez, e
 * uma consulta por projeto (mais uma por tarefa, mais uma por chamado) viraria
 * N+1 imediatamente. O número de queries aqui é fixo, qualquer que seja a
 * quantidade de projetos. O resumo de um projeto só é o lote de um.
 */

import type { ProjectPlanStageCode } from "@prisma/client";
import { prisma } from "@backend/lib/prisma";
import { getSpace } from "@backend/lib/spaces/config";
import { zonedDate } from "@backend/lib/usuarios/classify-hours";
import { DEFAULT_TIMEZONE } from "@backend/lib/usuarios/schedule";
import {
  betaReserveBalance,
  type BetaReserve,
} from "@backend/lib/tickets/project-link";
import {
  STAGE_GATE_TASK_ORDER,
  STAGE_GATE_TASK_SELECT,
  currentStage,
  projectAcceptsCorrectionTickets,
  stageGateBlockers,
  stagePosition,
  summarizeStageGate,
  warrantyWindow,
  type RemainingRequiredTasks,
  type StageSnapshot,
} from "./stage-flow";
import {
  projectOverallStatus,
  projectPlannedHours,
  type ProjectCardDTO,
  type ProjectOccurrenceHoursDTO,
  type ProjectProgressDTO,
  type ProjectTicketTallyDTO,
  type ProjectWarrantyViewDTO,
  type StageWorkloadDTO,
  type UnstagedWorkloadDTO,
} from "./workspace";

export type ProjectTicketTally = ProjectTicketTallyDTO;
export type ProjectProgress = ProjectProgressDTO;
export type ProjectWarrantyView = ProjectWarrantyViewDTO;

export interface ProjectOperationalSummary {
  projectPlanId: string;
  name: string;
  currentStageCode: ProjectPlanStageCode | null;
  progress: ProjectProgress;
  tickets: ProjectTicketTally;
  betaReserve: BetaReserve;
  warranty: ProjectWarrantyView;
  // ---- C2: o que a área Projetos exibe além do resumo do C1 ----
  card: ProjectCardDTO;
  stages: StageWorkloadDTO[];
  unstaged: UnstagedWorkloadDTO;
  occurrenceHours: ProjectOccurrenceHoursDTO;
  /** Aceita chamado de correção AGORA (Beta ou garantia válida) — regra C1. */
  acceptsCorrectionTickets: boolean;
}

function toDateOnly(d: Date): string {
  return d.toISOString().slice(0, 10);
}

/** "Hoje" como data pura, no fuso da operação — mesma régua dos relatórios. */
function todayDateOnly(now: Date): Date {
  const { year, month, day } = zonedDate(now, DEFAULT_TIMEZONE);
  return new Date(Date.UTC(year, month - 1, day));
}

/**
 * Resumo operacional de VÁRIOS projetos do mesmo tenant e espaço.
 *
 * `projectPlanIds` ausente = todos do espaço; lista vazia = nenhum (sem
 * query). Um id de outro tenant/espaço simplesmente não aparece: o filtro de
 * escopo está na query, não numa checagem posterior.
 */
export async function getProjectOperationalSummaries(input: {
  tenantId: string;
  space: string;
  projectPlanIds?: readonly string[];
  now?: Date;
}): Promise<ProjectOperationalSummary[]> {
  if (input.projectPlanIds && input.projectPlanIds.length === 0) return [];
  const now = input.now ?? new Date();
  const doneStatuses = getSpace(input.space as never).board.doneStatuses;

  const plans = await prisma.projectPlan.findMany({
    where: {
      tenantId: input.tenantId,
      space: input.space,
      deletedAt: null,
      ...(input.projectPlanIds
        ? { id: { in: [...input.projectPlanIds] } }
        : {}),
    },
    orderBy: { createdAt: "desc" },
    select: {
      id: true,
      name: true,
      objective: true,
      // Rodada 3: só o id aqui — o nome vem resolvido em lote logo abaixo
      // (clientById), mesmo formato de attachDealTitles/attachTicketCodes
      // em lib/tarefas/repository.ts. Selecionar `client: {select:...}`
      // direto neste findMany funcionaria também, mas separar em lote deixa
      // o join condicional (só quando há algum clientId no lote) e evita
      // puxar a relação em todo projeto quando a maioria não tem cliente.
      clientId: true,
      origin: true,
      status: true,
      complexity: true,
      startDate: true,
      endDate: true,
      warrantyDaysSnapshot: true,
      cancelledAt: true,
      cancelReason: true,
      stages: {
        where: { deletedAt: null },
        orderBy: { position: "asc" },
        select: {
          id: true,
          code: true,
          label: true,
          status: true,
          startedAt: true,
          completedAt: true,
          estimatedMinutes: true,
        },
      },
    },
  });
  if (plans.length === 0) return [];
  const planIds = plans.map((p) => p.id);

  const [plannedGroups, ticketRows, gateTasks] = await Promise.all([
    // PLANEJADAS: vinculadas ao projeto e SEM chamado. O `ticketId: null` é
    // defesa em profundidade — hoje a Task de um chamado nem recebe
    // `projectPlanId`, mas se um dia receber, o progresso não pode mudar.
    // Um único groupBy dá contagem, estimativa e executado por projeto, por
    // etapa e por status.
    prisma.task.groupBy({
      by: [
        "projectPlanId",
        "projectPlanStageId",
        "status",
        "requiredForStageCompletion",
      ],
      where: {
        projectPlanId: { in: planIds },
        ticketId: null,
        deletedAt: null,
      },
      _count: { _all: true },
      _sum: { estimatedMinutes: true, trackedSeconds: true },
    }),
    prisma.ticket.findMany({
      where: {
        projectPlanId: { in: planIds },
        projectLinkState: "APPROVED",
        deletedAt: null,
      },
      select: {
        projectPlanId: true,
        workKind: true,
        projectStageCodeAtLink: true,
        complementaryHoursRequired: true,
        taskId: true,
      },
    }),
    // Gate (C2.2 + Rodada 4): as obrigatórias planejadas, com o que
    // `stageGateBlockers` precisa (veredito e cadeia de reteste). A contagem
    // de "o que trava" e os títulos da tela saem da MESMA função que o
    // backend usa para recusar o avanço — nunca de uma régua paralela.
    prisma.task.findMany({
      where: {
        projectPlanId: { in: planIds },
        projectPlanStageId: { not: null },
        ticketId: null,
        deletedAt: null,
        requiredForStageCompletion: true,
      },
      orderBy: STAGE_GATE_TASK_ORDER,
      select: { ...STAGE_GATE_TASK_SELECT, projectPlanId: true },
    }),
  ]);
  // Chave projeto+etapa: etapa de OUTRO projeto (dado inconsistente) nunca
  // trava a etapa errada — mesma defesa do groupBy acima.
  const gateTasksByStage = new Map<string, typeof gateTasks>();
  for (const t of gateTasks) {
    if (!t.projectPlanStageId) continue;
    const key = `${t.projectPlanId}:${t.projectPlanStageId}`;
    const list = gateTasksByStage.get(key) ?? [];
    list.push(t);
    gateTasksByStage.set(key, list);
  }

  // Horas REAIS dos chamados — uma query só para as Tasks de todos eles.
  const ticketTaskIds = ticketRows
    .map((t) => t.taskId)
    .filter((v): v is string => Boolean(v));
  const ticketTasks = ticketTaskIds.length
    ? await prisma.task.findMany({
        where: { id: { in: ticketTaskIds } },
        select: { id: true, trackedSeconds: true },
      })
    : [];
  const trackedByTask = new Map(
    ticketTasks.map((t) => [t.id, t.trackedSeconds]),
  );

  // Cliente dos projetos (Rodada 3) — uma query só pra todos os planos do
  // lote, igual ao resto deste arquivo (nunca N+1 por projeto).
  const clientIds = [
    ...new Set(plans.map((p) => p.clientId).filter(Boolean)),
  ] as string[];
  const clients = clientIds.length
    ? await prisma.client.findMany({
        where: {
          id: { in: clientIds },
          tenantId: input.tenantId,
          space: input.space,
          deletedAt: null,
        },
        select: { id: true, companyName: true },
      })
    : [];
  const clientById = new Map(clients.map((c) => [c.id, c]));

  const groupsByPlan = new Map<string, typeof plannedGroups>();
  for (const g of plannedGroups) {
    if (!g.projectPlanId) continue;
    const list = groupsByPlan.get(g.projectPlanId) ?? [];
    list.push(g);
    groupsByPlan.set(g.projectPlanId, list);
  }
  const ticketsByPlan = new Map<string, typeof ticketRows>();
  for (const t of ticketRows) {
    if (!t.projectPlanId) continue;
    const list = ticketsByPlan.get(t.projectPlanId) ?? [];
    list.push(t);
    ticketsByPlan.set(t.projectPlanId, list);
  }
  const today = todayDateOnly(now);

  return plans.map((plan) => {
    // ---- Tarefas planejadas: projeto, etapa e sem etapa ----
    const stages: StageWorkloadDTO[] = plan.stages.map((s) => ({
      id: s.id,
      code: s.code,
      label: s.label,
      status: s.status,
      startedAt: s.startedAt ? s.startedAt.toISOString() : null,
      completedAt: s.completedAt ? s.completedAt.toISOString() : null,
      estimatedMinutes: s.estimatedMinutes,
      plannedTaskCount: 0,
      doneTaskCount: 0,
      plannedTaskEstimatedMinutes: 0,
      plannedTaskTrackedSeconds: 0,
      requiredTaskCount: 0,
      requiredDoneCount: 0,
      requiredOpenCount: 0,
    }));
    const stageById = new Map(stages.map((s) => [s.id, s]));
    const unstaged: UnstagedWorkloadDTO = {
      plannedTaskCount: 0,
      doneTaskCount: 0,
      plannedTaskEstimatedMinutes: 0,
      plannedTaskTrackedSeconds: 0,
    };
    const progress: ProjectProgress = {
      plannedTaskCount: 0,
      doneTaskCount: 0,
      progressPercent: null,
      estimatedMinutes: 0,
      trackedSeconds: 0,
    };
    for (const g of groupsByPlan.get(plan.id) ?? []) {
      const count = g._count._all;
      const done = doneStatuses.includes(g.status) ? count : 0;
      const estimate = g._sum.estimatedMinutes ?? 0;
      const tracked = g._sum.trackedSeconds ?? 0;
      // Etapa de OUTRO projeto (dado inconsistente) conta como sem etapa —
      // nunca soma horas na etapa errada.
      const target =
        (g.projectPlanStageId && stageById.get(g.projectPlanStageId)) ||
        unstaged;
      target.plannedTaskCount += count;
      target.doneTaskCount += done;
      target.plannedTaskEstimatedMinutes += estimate;
      target.plannedTaskTrackedSeconds += tracked;
      // Gate (C2.2): só conta obrigatória DENTRO de uma etapa deste projeto.
      // `requiredOpenCount` (o que trava) vem de `stageGateBlockers` logo
      // abaixo, não daqui.
      const stageTarget =
        g.projectPlanStageId && stageById.get(g.projectPlanStageId);
      if (stageTarget && g.requiredForStageCompletion) {
        stageTarget.requiredTaskCount += count;
        stageTarget.requiredDoneCount += done;
      }
      progress.plannedTaskCount += count;
      progress.doneTaskCount += done;
      progress.estimatedMinutes += estimate;
      progress.trackedSeconds += tracked;
    }
    const gateByStage = new Map<string, RemainingRequiredTasks>();
    for (const s of stages) {
      const blockers = stageGateBlockers(
        gateTasksByStage.get(`${plan.id}:${s.id}`) ?? [],
        doneStatuses,
        s.code,
      );
      s.requiredOpenCount = blockers.length;
      gateByStage.set(s.id, summarizeStageGate(blockers, s.code));
    }
    progress.progressPercent =
      progress.plannedTaskCount === 0
        ? null
        : Math.round(
            (progress.doneTaskCount / progress.plannedTaskCount) * 100,
          );

    // ---- Chamados relacionados: contagem e horas reais ----
    const tickets: ProjectTicketTally = {
      total: 0,
      betaBugs: 0,
      betaImprovements: 0,
      warrantyBugs: 0,
      warrantyImprovements: 0,
      betaBugTrackedSeconds: 0,
      complementaryHoursRequired: 0,
    };
    const occurrenceHours: ProjectOccurrenceHoursDTO = {
      betaBugSeconds: 0,
      improvementSeconds: 0,
      warrantyBugSeconds: 0,
      warrantyTicketSeconds: 0,
    };
    for (const t of ticketsByPlan.get(plan.id) ?? []) {
      const tracked = t.taskId ? (trackedByTask.get(t.taskId) ?? 0) : 0;
      const atBeta = t.projectStageCodeAtLink === "BETA";
      const atWarranty = t.projectStageCodeAtLink === "WARRANTY";
      tickets.total += 1;
      if (t.complementaryHoursRequired) tickets.complementaryHoursRequired += 1;
      if (t.workKind === "BUG" && atBeta) {
        tickets.betaBugs += 1;
        occurrenceHours.betaBugSeconds += tracked;
      }
      if (t.workKind === "IMPROVEMENT" && atBeta) tickets.betaImprovements += 1;
      if (t.workKind === "BUG" && atWarranty) {
        tickets.warrantyBugs += 1;
        occurrenceHours.warrantyBugSeconds += tracked;
      }
      if (t.workKind === "IMPROVEMENT" && atWarranty) {
        tickets.warrantyImprovements += 1;
      }
      if (t.workKind === "IMPROVEMENT") {
        occurrenceHours.improvementSeconds += tracked;
      }
      if (atWarranty) occurrenceHours.warrantyTicketSeconds += tracked;
    }
    tickets.betaBugTrackedSeconds = occurrenceHours.betaBugSeconds;

    // ---- Etapa, reserva e garantia ----
    const snapshots: StageSnapshot[] = plan.stages;
    const current = currentStage(snapshots);
    const currentRow = current
      ? plan.stages.find((s) => s.code === current.code)
      : undefined;
    const betaStage = plan.stages.find((s) => s.code === "BETA");
    const window = warrantyWindow({
      betaCompletedAt: betaStage?.completedAt ?? null,
      warrantyDaysSnapshot: plan.warrantyDaysSnapshot,
      now,
    });
    const betaReserve = betaReserveBalance({
      reserveMinutes: betaStage?.estimatedMinutes ?? null,
      bugTrackedSeconds: occurrenceHours.betaBugSeconds,
    });
    const warranty: ProjectWarrantyView = {
      startAt: window ? window.startAt.toISOString() : null,
      endAt: window ? window.endAt.toISOString() : null,
      daysRemaining: window ? window.daysRemaining : null,
      status: !window ? "NOT_STARTED" : window.active ? "ACTIVE" : "EXPIRED",
    };
    const cancelled = plan.cancelledAt != null;
    const overallStatus = projectOverallStatus({
      stages: snapshots,
      warrantyDaysSnapshot: plan.warrantyDaysSnapshot,
      now,
      cancelled,
    });

    const card: ProjectCardDTO = {
      id: plan.id,
      name: plan.name,
      objective: plan.objective,
      client: plan.clientId ? (clientById.get(plan.clientId) ?? null) : null,
      origin: plan.origin,
      planStatus: plan.status,
      complexity: plan.complexity,
      startDate: toDateOnly(plan.startDate),
      endDate: toDateOnly(plan.endDate),
      overdue:
        overallStatus !== "COMPLETED" &&
        !cancelled &&
        plan.endDate.getTime() < today.getTime(),
      overallStatus,
      cancellation: plan.cancelledAt
        ? {
            cancelledAt: plan.cancelledAt.toISOString(),
            reason: plan.cancelReason,
          }
        : null,
      currentStage: currentRow
        ? {
            code: currentRow.code,
            label: currentRow.label,
            status: currentRow.status,
            number:
              [...plan.stages]
                .sort((a, b) => stagePosition(a.code) - stagePosition(b.code))
                .findIndex((s) => s.code === currentRow.code) + 1,
          }
        : null,
      stageCount: plan.stages.length,
      stageGate: (() => {
        if (!currentRow || overallStatus === "COMPLETED" || cancelled) {
          return null;
        }
        const w = stages.find((s) => s.id === currentRow.id);
        return w
          ? {
              requiredTotal: w.requiredTaskCount,
              requiredDone: w.requiredDoneCount,
              requiredOpen: w.requiredOpenCount,
              remaining: gateByStage.get(w.id),
            }
          : null;
      })(),
      progress,
      hours: projectPlannedHours({
        stages,
        unstaged,
        betaBugTrackedSeconds: occurrenceHours.betaBugSeconds,
      }),
      tickets,
      betaReserve,
      warranty,
    };

    return {
      projectPlanId: plan.id,
      name: plan.name,
      currentStageCode: current?.code ?? null,
      progress,
      tickets,
      betaReserve,
      warranty,
      card,
      stages,
      unstaged,
      occurrenceHours,
      acceptsCorrectionTickets: projectAcceptsCorrectionTickets({
        stages: snapshots,
        warrantyDaysSnapshot: plan.warrantyDaysSnapshot,
        now,
        cancelled,
      }).eligible,
    };
  });
}

/** Resumo operacional de UM projeto — o lote de um. */
export async function getProjectOperationalSummary(input: {
  projectPlanId: string;
  tenantId: string;
  space: string;
  now?: Date;
}): Promise<ProjectOperationalSummary | null> {
  const [summary] = await getProjectOperationalSummaries({
    tenantId: input.tenantId,
    space: input.space,
    projectPlanIds: [input.projectPlanId],
    now: input.now,
  });
  return summary ?? null;
}
