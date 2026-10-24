/**
 * Área Projetos (MyFamily Fase C2) — orquestração de leitura e criação.
 *
 * Tudo aqui CONSOME regras já fechadas: etapas e transição
 * (`stage-flow.ts` + `completeProjectPlanStage`), criação com template
 * (`createProjectPlan`), reserva do Beta e garantia (`operational-summary.ts`)
 * e faturabilidade dos chamados (C1). Nenhuma regra de negócio nova mora
 * neste arquivo — ele só escopa por tenant/espaço e monta os DTOs da tela.
 */

import { randomBytes } from "crypto";
import { Prisma, type ProjectPlanOrigin } from "@prisma/client";
import { prisma } from "@backend/lib/prisma";
import { ConflictError, NotFoundError } from "@backend/lib/api";
import { logInfo } from "@backend/lib/observability/logger";
import { getActiveSpace } from "@backend/lib/spaces/server";
import type { SpaceConfig } from "@backend/lib/spaces/config";
import { getCurrentTenantId } from "@backend/lib/tenant/context";
import { getPricingSettings } from "@backend/lib/precifica/repository";
import { listProjectTemplates } from "./templates-repository";
import type { ProjectPlanDTO } from "@backend/lib/reunioes/types";
import {
  createProjectPlan,
  listProjectStageTransitions,
  assertClientBelongsToSpace,
} from "./repository";
import { getProjectOperationalSummaries } from "./operational-summary";
import { currentStage } from "./stage-flow";
import { preselectedTemplateId } from "./templates";
import type { CreateProjectWorkspaceInput } from "./validation";
import {
  complementaryHoursView,
  countByStageFilter,
  matchesStageFilter,
  projectOverallStatus,
  type LinkableMeetingDTO,
  type ProjectCreateOptionsDTO,
  type ProjectStageFilter,
  type ProjectWorkspaceDetailDTO,
  type ProjectWorkspaceListDTO,
} from "./workspace";
import { loadProjectLifecycle } from "./planning-lifecycle-repository";

/**
 * Espaço ativo com a área Projetos ligada — ou 404. Sem isso, a rota criaria
 * projeto (com reserva de correção e garantia) num espaço que nem tem a tela.
 */
export async function requireProjectWorkspaceSpace(): Promise<SpaceConfig> {
  const space = await getActiveSpace();
  if (!space.showProjectWorkspace) {
    throw new NotFoundError(
      "A área Projetos não está disponível neste espaço.",
    );
  }
  return space;
}

/**
 * Listagem com filtro por etapa atual.
 *
 * Duas fases, com número FIXO de queries: uma leitura leve das etapas de
 * todos os projetos do espaço (para classificar e contar os filtros) e o
 * read-model em lote só dos projetos que passaram no filtro.
 */
export async function listProjectWorkspace(
  filter: ProjectStageFilter,
): Promise<ProjectWorkspaceListDTO> {
  const space = await requireProjectWorkspaceSpace();
  const tenantId = await getCurrentTenantId();
  const now = new Date();

  const rows = await prisma.projectPlan.findMany({
    where: { tenantId, space: space.id, deletedAt: null },
    select: {
      id: true,
      warrantyDaysSnapshot: true,
      cancelledAt: true,
      stages: {
        where: { deletedAt: null },
        select: { code: true, status: true, completedAt: true },
      },
    },
  });
  const classified = rows.map((r) => ({
    id: r.id,
    currentStageCode: currentStage(r.stages)?.code ?? null,
    overallStatus: projectOverallStatus({
      stages: r.stages,
      warrantyDaysSnapshot: r.warrantyDaysSnapshot,
      now,
      cancelled: r.cancelledAt != null,
    }),
  }));

  const summaries = await getProjectOperationalSummaries({
    tenantId,
    space: space.id,
    projectPlanIds: classified
      .filter((p) => matchesStageFilter(filter, p))
      .map((p) => p.id),
    now,
  });

  return {
    filter,
    counts: countByStageFilter(classified),
    projects: summaries.map((s) => s.card),
  };
}

/**
 * Detalhe de um projeto: o mesmo read-model da listagem + tarefas
 * planejadas, chamados relacionados e reuniões. `null` para projeto
 * inexistente, apagado ou de outro tenant/espaço — sem distinguir os três.
 */
export async function getProjectWorkspaceDetail(
  projectPlanId: string,
): Promise<ProjectWorkspaceDetailDTO | null> {
  const space = await requireProjectWorkspaceSpace();
  const tenantId = await getCurrentTenantId();

  const [summary] = await getProjectOperationalSummaries({
    tenantId,
    space: space.id,
    projectPlanIds: [projectPlanId],
  });
  if (!summary) return null;

  const scope = { projectPlanId, tenantId, space: space.id, deletedAt: null };
  const [origin, tasks, tickets, meetings, transitions] = await Promise.all([
    // Chamado de ORIGEM, no mesmo tenant/espaço. Chamado apagado depois
    // continua aparecendo: origem é histórico, não vínculo ativo.
    prisma.projectPlan.findFirst({
      where: { id: projectPlanId, tenantId, space: space.id },
      select: {
        ticketPortalVisible: true,
        originTicket: {
          select: { id: true, code: true, subject: true, space: true },
        },
      },
    }),
    // Só PLANEJADAS: a Task de um chamado aparece na aba Chamados.
    prisma.task.findMany({
      where: { ...scope, ticketId: null },
      orderBy: [{ dueDate: "asc" }, { createdAt: "asc" }],
      select: {
        id: true,
        title: true,
        status: true,
        estimatedMinutes: true,
        trackedSeconds: true,
        dueDate: true,
        projectPlanStageId: true,
        requiredForStageCompletion: true,
        stageOutcome: true,
        retestOfTaskId: true,
        assignee: { select: { name: true } },
      },
    }),
    prisma.ticket.findMany({
      where: { ...scope, projectLinkState: "APPROVED" },
      orderBy: { createdAt: "desc" },
      select: {
        id: true,
        code: true,
        subject: true,
        requesterName: true,
        status: true,
        triageState: true,
        projectStageCodeAtLink: true,
        workKind: true,
        billingKind: true,
        estimatedMinutes: true,
        complementaryHoursRequired: true,
        taskId: true,
      },
    }),
    prisma.meeting.findMany({
      where: scope,
      orderBy: { startedAt: "desc" },
      select: {
        id: true,
        title: true,
        status: true,
        startedAt: true,
        endedAt: true,
        durationSeconds: true,
      },
    }),
    listProjectStageTransitions({
      projectPlanId,
      tenantId,
      space: space.id,
    }),
  ]);

  // Reteste vigente de cada tentativa (Rodada 4) — mesma definição do gate
  // (`stageGateBlockers`): obrigatório, não cancelado, na mesma etapa. A
  // lista acima já é a das planejadas não excluídas do projeto.
  const activeRetestOf = new Map<string, string>();
  for (const t of tasks) {
    if (
      t.retestOfTaskId &&
      t.requiredForStageCompletion &&
      t.status !== "CANCELLED"
    ) {
      const parent = tasks.find((p) => p.id === t.retestOfTaskId);
      if (parent && parent.projectPlanStageId === t.projectPlanStageId) {
        activeRetestOf.set(t.retestOfTaskId, t.id);
      }
    }
  }

  const ticketTaskIds = tickets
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

  const ticketRows = tickets.map((t) => ({
    ...t,
    trackedSeconds: t.taskId ? (trackedByTask.get(t.taskId) ?? 0) : 0,
  }));

  const originTicket =
    origin?.originTicket && origin.originTicket.space === space.id
      ? {
          id: origin.originTicket.id,
          code: origin.originTicket.code,
          subject: origin.originTicket.subject,
        }
      : null;

  const plannedTaskMinutes = tasks.reduce(
    (sum, t) => sum + (t.estimatedMinutes ?? 0),
    0,
  );
  const lifecycle = await loadProjectLifecycle(
    projectPlanId,
    tenantId,
    space.id,
    plannedTaskMinutes,
  );

  return {
    project: summary.card,
    originTicket,
    ticketPortal: {
      visible: origin?.ticketPortalVisible ?? false,
      acceptsCorrectionNow: summary.acceptsCorrectionTickets,
    },
    stages: summary.stages,
    unstaged: summary.unstaged,
    occurrenceHours: summary.occurrenceHours,
    complementaryHours: complementaryHoursView({
      reserve: summary.betaReserve,
      flaggedTickets: ticketRows.filter((t) => t.complementaryHoursRequired),
    }),
    tasks: tasks.map((t) => ({
      id: t.id,
      title: t.title,
      status: t.status,
      assigneeName: t.assignee?.name ?? null,
      estimatedMinutes: t.estimatedMinutes,
      trackedSeconds: t.trackedSeconds,
      dueDate: t.dueDate ? t.dueDate.toISOString().slice(0, 10) : null,
      projectPlanStageId: t.projectPlanStageId,
      requiredForStageCompletion: t.requiredForStageCompletion,
      stageOutcome: t.stageOutcome,
      retestOfTaskId: t.retestOfTaskId,
      activeRetestTaskId: activeRetestOf.get(t.id) ?? null,
    })),
    lifecycle,
    tickets: ticketRows,
    meetings: meetings.map((m) => ({
      id: m.id,
      title: m.title,
      status: m.status,
      startedAt: m.startedAt.toISOString(),
      endedAt: m.endedAt ? m.endedAt.toISOString() : null,
      durationSeconds: m.durationSeconds,
    })),
    transitions,
  };
}

/** Presets e limites do formulário — sempre da configuração do espaço. */
export async function getProjectCreateOptions(): Promise<ProjectCreateOptionsDTO> {
  const space = await requireProjectWorkspaceSpace();
  const tenantId = await getCurrentTenantId();
  const settings = await getPricingSettings(space.id);
  const templates = await listProjectTemplates({ onlyActive: true });
  // Clientes DESTE tenant/espaço, pro select opcional de "Novo projeto"
  // (Rodada 3) — mesmo filtro de `assertClientBelongsToSpace`.
  const clients = await prisma.client.findMany({
    where: { tenantId, space: space.id, deletedAt: null },
    select: { id: true, companyName: true },
    orderBy: { companyName: "asc" },
  });
  return {
    planning: {
      defaultMinutes: settings.planningDefaultMinutes,
      maxMinutes: settings.planningMaxMinutes,
      presetMinutes: settings.planningPresetMinutes,
    },
    betaReserve: {
      defaultMinutes: settings.betaReserveDefaultMinutes,
      presetMinutes: settings.betaReservePresetMinutes,
    },
    taskEstimateMaxMinutes: settings.taskEstimateMaxMinutes,
    templates,
    defaultTemplateId: preselectedTemplateId(templates),
    clients,
  };
}

/**
 * "Novo projeto" — manual ou a partir de um chamado.
 *
 * A partir de chamado, grava o vínculo de ORIGEM (`originTicketId`) no mesmo
 * insert do projeto e das etapas: nunca existe projeto de chamado sem a
 * origem. Origem não é correção — vale em BACKLOG, não classifica
 * bug/melhoria e não toca na faturabilidade do chamado; a regra
 * Beta/garantia continua valendo só para o vínculo de correção (C1).
 *
 * O chamado é revalidado no MESMO tenant/espaço: aceitar a origem de um id
 * arbitrário registraria rastreabilidade falsa. Um chamado origina no máximo
 * um projeto — a checagem prévia dá a mensagem, e o índice único do banco
 * segura a corrida (duplo clique).
 */
export async function createProjectFromWorkspace(
  input: CreateProjectWorkspaceInput,
  actorId?: string,
): Promise<ProjectPlanDTO> {
  const space = await requireProjectWorkspaceSpace();
  const tenantId = await getCurrentTenantId();

  // Modelo: precisa ser DESTE tenant/espaço e estar ativo. As tarefas que
  // valem são as que chegaram no corpo (o usuário pôde revisar) — o template
  // não é lido de novo na criação, então editá-lo depois não muda nada aqui.
  if (input.templateId) {
    const template = await prisma.projectTemplate.findFirst({
      where: {
        id: input.templateId,
        tenantId,
        space: space.id,
        deletedAt: null,
        active: true,
      },
      select: { id: true },
    });
    if (!template) {
      throw new NotFoundError("Modelo não encontrado neste espaço.");
    }
  }

  let origin: ProjectPlanOrigin = "MANUAL";
  if (input.ticketId) {
    const ticket = await prisma.ticket.findFirst({
      where: { id: input.ticketId, tenantId, space: space.id, deletedAt: null },
      select: { id: true, originatedProjectPlan: { select: { name: true } } },
    });
    if (!ticket)
      throw new NotFoundError("Chamado não encontrado neste espaço.");
    if (ticket.originatedProjectPlan) {
      throw new ConflictError(
        `Este chamado já originou o projeto "${ticket.originatedProjectPlan.name}".`,
      );
    }
    origin = "TICKET";
  }

  // Rodada 3: cliente opcional, precisa ser DESTE tenant/espaço.
  await assertClientBelongsToSpace(input.clientId, tenantId, space.id);

  try {
    return await createProjectPlan(
      {
        name: input.name,
        clientId: input.clientId ?? null,
        objective: input.objective ?? null,
        problemStatement: input.problemStatement ?? null,
        description: input.description ?? null,
        scopeIn: input.scopeIn ?? null,
        scopeOut: input.scopeOut ?? null,
        executionStrategy: input.executionStrategy ?? null,
        initialEstimateMinutes: input.initialEstimateMinutes ?? null,
        complexity: input.complexity ?? null,
        startDate: new Date(`${input.startDate}T00:00:00.000Z`),
        endDate: new Date(`${input.endDate}T00:00:00.000Z`),
        planningMinutes: input.planningMinutes,
        betaReserveMinutes: input.betaReserveMinutes,
        // Ativa gates do ciclo novo (BACKLOG/PLANNING approval).
        betaDays: input.betaDays ?? 10,
        warrantyDays: input.warrantyDays ?? 30,
        betaMonitoringFeeCents: input.betaMonitoringFeeCents ?? null,
        extendedWarrantyFeeCents: input.extendedWarrantyFeeCents ?? null,
        betaActive: input.betaActive ?? true,
        originTicketId: input.ticketId ?? null,
        sourceTemplateId: input.templateId ?? null,
        // Abertura em BACKLOG: a UI nova não envia tasks. Template/legado
        // ainda pode enviar explicitamente.
        tasks: input.tasks,
      },
      origin,
      actorId,
      space.id,
    );
  } catch (err) {
    // Corrida perdida (duplo clique): o outro pedido já gravou esta origem.
    if (
      err instanceof Prisma.PrismaClientKnownRequestError &&
      err.code === "P2002"
    ) {
      throw new ConflictError("Este chamado já originou um projeto.");
    }
    throw err;
  }
}

// ---------------------------------------------------------------------------
// Reuniões do projeto (N reuniões → 1 projeto, via `Meeting.projectPlanId`)
// ---------------------------------------------------------------------------

async function requireProjectInSpace(
  projectPlanId: string,
  tenantId: string,
  space: string,
): Promise<void> {
  const plan = await prisma.projectPlan.findFirst({
    where: { id: projectPlanId, tenantId, space, deletedAt: null },
    select: { id: true },
  });
  if (!plan) throw new NotFoundError("Projeto não encontrado");
}

/**
 * Troca (ou remove) o cliente do projeto (Rodada 3, §3) — `clientId: null`
 * é "virar projeto interno", tão válido quanto vincular um cliente de
 * verdade. Mesmo formato de `setProjectTicketPortalVisibility`: ação
 * narrow, um campo só, sem editor geral de projeto (que não existe hoje).
 *
 * Task vinculada NUNCA copia este valor — ela busca o cliente ao vivo pelo
 * projeto (`attachProjectPlanClientInfo`, lib/tarefas/repository.ts), então
 * o próximo read de qualquer Task deste projeto já reflete a troca sozinho.
 */
export async function updateProjectPlanClient(
  projectPlanId: string,
  clientId: string | null,
  actorId?: string,
): Promise<{ id: string; companyName: string } | null> {
  const space = await requireProjectWorkspaceSpace();
  const tenantId = await getCurrentTenantId();
  await requireProjectInSpace(projectPlanId, tenantId, space.id);
  await assertClientBelongsToSpace(clientId, tenantId, space.id);

  await prisma.projectPlan.update({
    where: { id: projectPlanId },
    data: { clientId },
  });

  await logInfo({
    scope: "planejamentos",
    action: "project-plan-client-changed",
    message: clientId
      ? "Cliente do projeto alterado."
      : "Projeto marcado como interno (sem cliente).",
    tenantId,
    space: space.id,
    userId: actorId,
    metadata: { projectPlanId, clientId },
  });

  if (!clientId) return null;
  const client = await prisma.client.findFirst({
    where: { id: clientId, tenantId, space: space.id, deletedAt: null },
    select: { id: true, companyName: true },
  });
  return client;
}

/**
 * Reuniões do espaço que ainda não pertencem a projeto nenhum — candidatas a
 * vínculo. Cancelada não entra: não houve reunião para registrar.
 */
export async function listLinkableMeetings(
  projectPlanId: string,
): Promise<LinkableMeetingDTO[]> {
  const space = await requireProjectWorkspaceSpace();
  const tenantId = await getCurrentTenantId();
  await requireProjectInSpace(projectPlanId, tenantId, space.id);

  const meetings = await prisma.meeting.findMany({
    where: {
      tenantId,
      space: space.id,
      deletedAt: null,
      projectPlanId: null,
      status: { not: "CANCELLED" },
    },
    orderBy: { startedAt: "desc" },
    take: 50,
    select: { id: true, title: true, status: true, startedAt: true },
  });
  return meetings.map((m) => ({
    ...m,
    startedAt: m.startedAt.toISOString(),
  }));
}

/**
 * Vincula uma reunião EXISTENTE ao projeto.
 *
 * Projeto e reunião são revalidados no mesmo tenant/espaço. Idempotente para
 * o mesmo projeto; reunião de OUTRO projeto é recusada em vez de trocada em
 * silêncio — mover o histórico de uma reunião entre projetos é decisão que
 * ninguém pediu. A gravação é condicional (`projectPlanId: null` no WHERE):
 * dois vínculos concorrentes da mesma reunião não se sobrescrevem.
 */
export async function linkMeetingToProject(
  projectPlanId: string,
  meetingId: string,
  actorId?: string,
): Promise<{ alreadyLinked: boolean }> {
  const space = await requireProjectWorkspaceSpace();
  const tenantId = await getCurrentTenantId();
  await requireProjectInSpace(projectPlanId, tenantId, space.id);

  const scope = { id: meetingId, tenantId, space: space.id, deletedAt: null };
  const meeting = await prisma.meeting.findFirst({
    where: scope,
    select: { projectPlanId: true, status: true },
  });
  if (!meeting) throw new NotFoundError("Reunião não encontrada neste espaço.");
  if (meeting.projectPlanId === projectPlanId) return { alreadyLinked: true };
  if (meeting.projectPlanId) {
    throw new ConflictError("Esta reunião já está vinculada a outro projeto.");
  }
  if (meeting.status === "CANCELLED") {
    throw new ConflictError("Reunião cancelada não pode ser vinculada.");
  }

  const claimed = await prisma.meeting.updateMany({
    where: { ...scope, projectPlanId: null },
    data: { projectPlanId },
  });
  if (claimed.count === 0) {
    const fresh = await prisma.meeting.findFirst({
      where: scope,
      select: { projectPlanId: true },
    });
    if (fresh?.projectPlanId === projectPlanId) return { alreadyLinked: true };
    throw new ConflictError("Esta reunião já está vinculada a outro projeto.");
  }

  await logInfo({
    scope: "planejamentos",
    action: "project-plan-meeting-linked",
    message: "Reunião vinculada ao projeto.",
    tenantId,
    space: space.id,
    userId: actorId,
    metadata: { projectPlanId, meetingId },
  });
  return { alreadyLinked: false };
}

// ---------------------------------------------------------------------------
// Portal público de chamados
// ---------------------------------------------------------------------------

/**
 * Libera ou oculta o projeto no select do portal PÚBLICO de chamados.
 *
 * Liberar pela primeira vez gera a referência opaca que o portal usa no lugar
 * do id interno; ela fica estável (ocultar e liberar de novo mantém a mesma).
 * A gravação da referência é condicional (`ticketPortalRef: null` no WHERE):
 * dois cliques simultâneos não geram duas referências.
 *
 * Liberar não torna o projeto elegível: ele só aparece no portal enquanto
 * estiver em Beta ou garantia válida (`acceptsCorrectionNow`).
 */
export async function setProjectTicketPortalVisibility(
  projectPlanId: string,
  visible: boolean,
  actorId?: string,
): Promise<{ visible: boolean; acceptsCorrectionNow: boolean }> {
  const space = await requireProjectWorkspaceSpace();
  const tenantId = await getCurrentTenantId();
  const scope = {
    id: projectPlanId,
    tenantId,
    space: space.id,
    deletedAt: null,
  };

  const plan = await prisma.projectPlan.findFirst({
    where: scope,
    select: { id: true },
  });
  if (!plan) throw new NotFoundError("Projeto não encontrado");

  if (visible) {
    await prisma.projectPlan.updateMany({
      where: { ...scope, ticketPortalRef: null },
      data: { ticketPortalRef: randomBytes(12).toString("base64url") },
    });
  }
  await prisma.projectPlan.update({
    where: { id: projectPlanId },
    data: { ticketPortalVisible: visible },
  });

  await logInfo({
    scope: "planejamentos",
    action: "project-plan-ticket-portal",
    message: visible
      ? "Projeto liberado no portal de chamados."
      : "Projeto ocultado do portal de chamados.",
    tenantId,
    space: space.id,
    userId: actorId,
    metadata: { projectPlanId, visible },
  });

  const [summary] = await getProjectOperationalSummaries({
    tenantId,
    space: space.id,
    projectPlanIds: [projectPlanId],
  });
  return {
    visible,
    acceptsCorrectionNow: summary?.acceptsCorrectionTickets ?? false,
  };
}
