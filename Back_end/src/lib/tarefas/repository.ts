/**
 * Repositório do módulo de Tarefas/Kanban — PostgreSQL (Prisma).
 * Board agrupado por status, CRUD, soft delete e reordenação (drag-and-drop).
 */

import { prisma } from "@backend/lib/prisma";
import { assertTimeEntryNotFrozen } from "@backend/lib/faturamento-horas/frozen";
import { Prisma } from "@prisma/client";
import type { Task, TimeExecutor, ProjectPlanStageCode } from "@prisma/client";
import {
  NotFoundError,
  ForbiddenError,
  BadRequestError,
  ConflictError,
} from "@backend/lib/api";
import { getActiveSpace, getActiveSpaceId } from "@backend/lib/spaces/server";
import { getSpace } from "@backend/lib/spaces/config";
import type { SpaceId, SpaceConfig } from "@backend/lib/spaces/config";
import {
  type ActiveTimerSessionDTO,
  type ChecklistItem,
  type Executor,
  type TaskBoard,
  type TaskStatus,
  type TaskDTO,
  type TaskListFilters,
} from "./types";
import type { TaskCreateInput, TaskUpdateInput } from "./validation";
import { addTaskRecurrence } from "./recurrence";
import { acquireTaskStatusLock } from "./status-lock";
import { getCurrentTenantId } from "@backend/lib/tenant/context";
import { getSchedule } from "@backend/lib/usuarios/repository";
import { hmToMinutes } from "@backend/lib/usuarios/schedule";
import {
  classifyHumanSeconds,
  isScheduleSnapshot,
  localDaysInRange,
  toScheduleSnapshot,
  zonedTimeToUtc,
  type ScheduleSnapshot,
} from "@backend/lib/usuarios/classify-hours";
import { logWarn } from "@backend/lib/observability/logger";
import { TICKET_STATUSES_BEFORE_ATTENDANCE } from "@backend/lib/tickets/types";
import {
  maybeAdvanceProjectPlanToReview,
  acquireProjectPlanLock,
  bumpPlanningRevision,
} from "@backend/lib/planejamentos/repository";
import { isMaterialTaskPlanningChange } from "@backend/lib/planejamentos/planning-lifecycle";
import {
  STAGE_VERDICT_FROZEN_MESSAGE,
  isStageVerdictFrozen,
  retestEligibilityError,
  stageCompletionVerdictError,
  validateStageOutcome,
} from "@backend/lib/planejamentos/stages";
import { requiresClientForTask, resolveEffectiveWorkContext } from "./policy";
import { executionBlockReason } from "@backend/lib/tickets/triage";
import { maybeResolveTicketWhenAllTasksDone } from "@backend/lib/tickets/resolve-when-tasks-done";
import { sendClosureConfirmationEmail } from "@backend/lib/tickets/closure-notify";
import {
  COMPLETION_REPORT_KANBAN_MESSAGE,
  COMPLETION_REPORT_REQUIRED_MESSAGE,
  normalizeCompletionReport,
} from "./completion-report";

/** E-mail interno de revisão — só após commit; import dinâmico evita ciclo. */
async function notifyProjectPlanReviewIfAdvanced(
  advanced: boolean,
  tenantId: string,
  projectPlanId: string | null | undefined,
): Promise<void> {
  if (!advanced || !projectPlanId) return;
  const plan = await prisma.projectPlan.findFirst({
    where: { id: projectPlanId, tenantId, deletedAt: null },
    select: { id: true, name: true, space: true, reviewedAt: true },
  });
  if (!plan?.reviewedAt) return;
  const { notifyProjectReviewRequested } = await import(
    "@backend/lib/planejamentos/project-email-notify"
  );
  void notifyProjectReviewRequested({
    tenantId,
    space: plan.space,
    projectPlanId: plan.id,
    projectName: plan.name,
    reviewedAt: plan.reviewedAt,
  });
}

type TaskWithClient = Task & {
  client?: { companyName: string } | null;
  assignee?: { name: string } | null;
};

export function toTaskDTO(t: TaskWithClient): TaskDTO {
  const {
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    additionalBillingAuthorizedAt,
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    additionalBillingAuthorizedById,
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    cancelledAt,
    ...rest
  } = t;
  return {
    ...rest,
    checklist: Array.isArray(t.checklist)
      ? (t.checklist as unknown as ChecklistItem[])
      : [],
    dueDate: t.dueDate ? t.dueDate.toISOString() : null,
    nextActionAt: t.nextActionAt ? t.nextActionAt.toISOString() : null,
    createdAt: t.createdAt.toISOString(),
    updatedAt: t.updatedAt.toISOString(),
    deletedAt: t.deletedAt ? t.deletedAt.toISOString() : null,
    completedAt: t.completedAt ? t.completedAt.toISOString() : null,
    startedAt: t.startedAt ? t.startedAt.toISOString() : null,
    recurrenceBaseDate: t.recurrenceBaseDate
      ? t.recurrenceBaseDate.toISOString()
      : null,
    clientName: t.client?.companyName ?? null,
    assigneeName: t.assignee?.name ?? null,
  };
}

/**
 * Resolve, em lote, os dados de exibição que dependem de soft-FK sem
 * relação Prisma direta (Fase 10 — §17-19): nome da função + quem a
 * exerce agora (`teamRoleId`), e título/estado da task da qual esta
 * depende (`dependsOnId`). Sempre em batch (nunca N+1 por task).
 */
async function attachRoleAndDependencyInfo(
  tasks: TaskDTO[],
  space: SpaceConfig,
): Promise<TaskDTO[]> {
  const roleIds = [
    ...new Set(tasks.map((t) => t.teamRoleId).filter(Boolean)),
  ] as string[];
  const dependsOnIds = [
    ...new Set(tasks.map((t) => t.dependsOnId).filter(Boolean)),
  ] as string[];
  if (roleIds.length === 0 && dependsOnIds.length === 0) return tasks;

  const [roles, dependencies] = await Promise.all([
    roleIds.length
      ? prisma.teamRole.findMany({ where: { id: { in: roleIds } } })
      : Promise.resolve([]),
    dependsOnIds.length
      ? prisma.task.findMany({
          where: { id: { in: dependsOnIds } },
          select: { id: true, title: true, status: true },
        })
      : Promise.resolve([]),
  ]);

  const userIds = [
    ...new Set(roles.map((r) => r.currentUserId).filter(Boolean)),
  ] as string[];
  const users = userIds.length
    ? await prisma.user.findMany({
        where: { id: { in: userIds } },
        select: { id: true, name: true },
      })
    : [];
  const userNameById = new Map(users.map((u) => [u.id, u.name]));
  const roleById = new Map(roles.map((r) => [r.id, r]));
  const depById = new Map(dependencies.map((d) => [d.id, d]));

  return tasks.map((t) => {
    const role = t.teamRoleId ? roleById.get(t.teamRoleId) : undefined;
    const dep = t.dependsOnId ? depById.get(t.dependsOnId) : undefined;
    return {
      ...t,
      teamRoleName: role?.name ?? null,
      teamRoleCurrentUserName: role?.currentUserId
        ? (userNameById.get(role.currentUserId) ?? null)
        : null,
      dependsOnTitle: dep?.title ?? null,
      blockedByDependency: dep
        ? !space.board.doneStatuses.includes(dep.status)
        : false,
    };
  });
}

/** Resolve `contactName` em lote (CrmContact é soft-FK, sem @relation — mesmo padrão de teamRole/dependsOn acima). */
async function attachContactNames(tasks: TaskDTO[]): Promise<TaskDTO[]> {
  const contactIds = [
    ...new Set(tasks.map((t) => t.contactId).filter(Boolean)),
  ] as string[];
  if (contactIds.length === 0) return tasks;
  const contacts = await prisma.crmContact.findMany({
    where: { id: { in: contactIds } },
    select: { id: true, name: true },
  });
  const nameById = new Map(contacts.map((c) => [c.id, c.name]));
  return tasks.map((t) => ({
    ...t,
    contactName: t.contactId ? (nameById.get(t.contactId) ?? null) : null,
  }));
}

/** Resolve `dealTitle` em lote (PR11 — mesmo padrão de `attachContactNames`;
 *  `Task.dealId` é soft-FK, sem `@relation`, então nunca vem de um `include`).
 *  Escopado por tenant/space (correção pós-#294, item 12): sem isso, um
 *  `dealId` inconsistente apontando pra um Deal de outro tenant/espaço
 *  vazaria o título dele — mesmo princípio de defesa em profundidade já
 *  aplicado em `ensureKickoffTask` pro próprio `dealId`. */
async function attachDealTitles(
  tasks: TaskDTO[],
  tenantId: string,
  space: string,
): Promise<TaskDTO[]> {
  const dealIds = [
    ...new Set(tasks.map((t) => t.dealId).filter(Boolean)),
  ] as string[];
  if (dealIds.length === 0) return tasks;
  const deals = await prisma.deal.findMany({
    where: { id: { in: dealIds }, tenantId, space, deletedAt: null },
    select: { id: true, title: true },
  });
  const titleById = new Map(deals.map((d) => [d.id, d.title]));
  return tasks.map((t) => ({
    ...t,
    dealTitle: t.dealId ? (titleById.get(t.dealId) ?? null) : null,
  }));
}

/**
 * Resolve `projectPlanStageCode`/`projectPlanStageLabel` em lote (Rodada 2 —
 * Tasks orientadas às etapas do Projeto). Mesmo formato de
 * `attachDealTitles`/`attachTicketCodes`: `Task.projectPlanStageId` é
 * soft-FK (sem `@relation`), escopado por tenant/space por defesa em
 * profundidade — o mesmo motivo de sempre, mesmo sendo praticamente
 * impossível um `projectPlanStageId` de outro tenant chegar aqui.
 *
 * `code` é o que decide comportamento (metadata de
 * `lib/planejamentos/stages.ts`); `label` é só exibição, porque é editável
 * por projeto — nunca decide nada sozinho.
 */
async function attachProjectPlanStageInfo(
  tasks: TaskDTO[],
  tenantId: string,
  space: string,
): Promise<TaskDTO[]> {
  const stageIds = [
    ...new Set(tasks.map((t) => t.projectPlanStageId).filter(Boolean)),
  ] as string[];
  // Diferente das irmãs acima (attachDealTitles/attachTicketCodes): mesmo
  // sem NENHUM stageId no lote, ainda passa pelo .map() — nunca sai cedo
  // devolvendo `tasks` intocado. `projectPlanStageCode` é campo de DECISÃO
  // (Rodada 2, §1), não só exibição — sair sem normalizar deixaria o campo
  // como `undefined` em vez de `null`, e qualquer `=== null` explícito (em
  // vez do `Boolean(...)`/`??` de sempre) quebraria em silêncio.
  if (stageIds.length === 0) {
    return tasks.map((t) => ({
      ...t,
      projectPlanStageCode: null,
      projectPlanStageLabel: null,
    }));
  }
  const stages = await prisma.projectPlanStage.findMany({
    where: { id: { in: stageIds }, tenantId, space, deletedAt: null },
    select: { id: true, code: true, label: true },
  });
  const stageById = new Map(stages.map((s) => [s.id, s]));
  return tasks.map((t) => {
    const stage = t.projectPlanStageId
      ? stageById.get(t.projectPlanStageId)
      : undefined;
    return {
      ...t,
      projectPlanStageCode: stage?.code ?? null,
      projectPlanStageLabel: stage?.label ?? null,
    };
  });
}

/**
 * Resolve `projectPlanClientName` em lote (Rodada 3, §4) — o cliente do
 * PROJETO, nunca copiado pra Task. Um hop a mais que as irmãs (Task →
 * ProjectPlan → Client), mas ainda uma query só: `ProjectPlan.client` já é
 * `@relation` de verdade, então o `select` aninhado resolve os dois passos
 * de uma vez, sem N+1. Como sempre lê o ProjectPlan ao vivo, uma troca de
 * cliente no projeto aparece pra Task no próximo read — nunca fica
 * desatualizado por ser cópia.
 */
async function attachProjectPlanClientInfo(
  tasks: TaskDTO[],
  tenantId: string,
  space: string,
): Promise<TaskDTO[]> {
  const planIds = [
    ...new Set(tasks.map((t) => t.projectPlanId).filter(Boolean)),
  ] as string[];
  if (planIds.length === 0) {
    return tasks.map((t) => ({ ...t, projectPlanClientName: null }));
  }
  const plans = await prisma.projectPlan.findMany({
    where: { id: { in: planIds }, tenantId, space, deletedAt: null },
    select: { id: true, clientId: true },
  });
  const planById = new Map(plans.map((p) => [p.id, p]));
  // Segundo hop escopado por tenant/space DE NOVO (defesa em profundidade,
  // mesmo padrão de attachProjectPlanStageInfo) — um `select` aninhado
  // (`client: { select: {...} } }` direto no findMany acima) resolveria o
  // nome sem essa checagem: Prisma não filtra relação to-one por
  // tenant/space, só a entidade raiz. Sem este segundo passo, um
  // ProjectPlan.clientId inconsistente (dado legado, edição direta no
  // banco) vazaria o nome de um Client de outro espaço.
  const clientIds = [
    ...new Set(plans.map((p) => p.clientId).filter(Boolean)),
  ] as string[];
  const clients = clientIds.length
    ? await prisma.client.findMany({
        where: { id: { in: clientIds }, tenantId, space, deletedAt: null },
        select: { id: true, companyName: true },
      })
    : [];
  const clientById = new Map(clients.map((c) => [c.id, c.companyName]));
  return tasks.map((t) => {
    const plan = t.projectPlanId ? planById.get(t.projectPlanId) : undefined;
    const clientName = plan?.clientId
      ? (clientById.get(plan.clientId) ?? null)
      : null;
    return { ...t, projectPlanClientName: clientName };
  });
}

/**
 * Cadeia de reteste (Rodada 4, §9) resolvida em lote — duas consultas no
 * máximo, nunca N+1. `activeRetestTaskId`: o reteste VIGENTE desta
 * tentativa (mesma definição do gate: obrigatório, não cancelado, não
 * excluído, na mesma etapa) — é o que a tela usa para "Substituído por
 * reteste" e para esconder "Criar reteste". `retestOfTaskTitle`: título da
 * tentativa anterior, para a navegação de volta. Tenant/espaço sempre no
 * filtro (soft-FK não tem @relation que escope sozinha).
 */
async function attachRetestInfo(
  tasks: TaskDTO[],
  tenantId: string,
  space: string,
): Promise<TaskDTO[]> {
  const stagedIds = tasks
    .filter((t) => t.projectPlanStageId && !t.ticketId)
    .map((t) => t.id);
  const parentIds = [
    ...new Set(tasks.map((t) => t.retestOfTaskId).filter(Boolean)),
  ] as string[];
  const [children, parents] = await Promise.all([
    stagedIds.length
      ? prisma.task.findMany({
          where: {
            retestOfTaskId: { in: stagedIds },
            tenantId,
            space,
            deletedAt: null,
            requiredForStageCompletion: true,
            status: { not: "CANCELLED" },
          },
          orderBy: { createdAt: "asc" },
          select: { id: true, retestOfTaskId: true, projectPlanStageId: true },
        })
      : [],
    parentIds.length
      ? prisma.task.findMany({
          where: { id: { in: parentIds }, tenantId, space },
          select: { id: true, title: true },
        })
      : [],
  ]);
  const titleById = new Map(parents.map((p) => [p.id, p.title]));
  return tasks.map((t) => {
    const child = children.find(
      (c) =>
        c.retestOfTaskId === t.id &&
        c.projectPlanStageId === t.projectPlanStageId,
    );
    return {
      ...t,
      activeRetestTaskId: child?.id ?? null,
      retestOfTaskTitle: t.retestOfTaskId
        ? (titleById.get(t.retestOfTaskId) ?? null)
        : null,
    };
  });
}

/**
 * Resolve `ticketCode` em lote — `Task.ticketId` é soft-FK (sem `@relation`,
 * por decisão explícita do schema, igual a `contractId`/`proposalId`), então
 * NUNCA pode vir de um `include`. Mesmo formato de `attachDealTitles`,
 * inclusive no escopo por tenant/space: um `ticketId` inconsistente
 * apontando pro chamado de outro espaço não pode vazar o código dele no card.
 *
 * Traz só o `code` — a PII do solicitante fica no Ticket, e a Task
 * deliberadamente não a copia (ver lib/tickets/repository.ts).
 */
async function attachTicketCodes(
  tasks: TaskDTO[],
  tenantId: string,
  space: string,
): Promise<TaskDTO[]> {
  const ticketIds = [
    ...new Set(tasks.map((t) => t.ticketId).filter(Boolean)),
  ] as string[];
  if (ticketIds.length === 0) return tasks;
  const tickets = await prisma.ticket.findMany({
    where: { id: { in: ticketIds }, tenantId, space, deletedAt: null },
    select: { id: true, code: true },
  });
  const codeById = new Map(tickets.map((t) => [t.id, t.code]));
  return tasks.map((t) => ({
    ...t,
    ticketCode: t.ticketId ? (codeById.get(t.ticketId) ?? null) : null,
  }));
}

/**
 * Guarda de execução das Tasks originadas de chamado (MyFamily Fase B).
 *
 * Um chamado só libera a execução depois da triagem — e, quando a exposição
 * passa do limite combinado, depois do aval do solicitante. Sem esta guarda
 * no BACKEND, bastaria arrastar o card ou clicar em Play para começar a
 * trabalhar (e a gerar hora faturável) num orçamento que o cliente ainda não
 * aprovou, ou até já recusou.
 *
 * Task sem `ticketId` é uma Task comum e passa direto: nada aqui muda o
 * comportamento de quem nunca teve chamado.
 */
async function assertTicketExecutionAllowed(
  tx: Prisma.TransactionClient,
  taskId: string,
): Promise<void> {
  const task = await tx.task.findUnique({
    where: { id: taskId },
    select: { ticketId: true },
  });
  if (!task?.ticketId) return;

  const ticket = await tx.ticket.findUnique({
    where: { id: task.ticketId },
    select: {
      code: true,
      triageState: true,
      billingKind: true,
      // Bug corrigido (2C, etapa 0): faltava aqui. Sem este campo,
      // `executionBlockReason` recebia `deferredUntil: undefined` e o
      // ramo DEFERRED nunca liberava — mesmo com a data de adiamento já
      // vencida, a Task ficava bloqueada para sempre (Kanban e cronômetro).
      deferredUntil: true,
      deletedAt: true,
    },
  });
  // Chamado apagado não pode travar a Task para sempre.
  if (!ticket || ticket.deletedAt) return;

  const reason = executionBlockReason({
    triageState: ticket.triageState,
    billingKind: ticket.billingKind,
    deferredUntil: ticket.deferredUntil,
    code: ticket.code,
  });
  if (reason) throw new ConflictError(reason);
}

/** Converte a entrada validada no shape do Prisma (datas + checklist JSON). */
function toPrismaData(input: TaskCreateInput | TaskUpdateInput) {
  // `completionReport` só entra via ramo explícito de conclusão com Ticket
  // (updateTask) — nunca pelo spread genérico.
  const {
    dueDate,
    nextActionAt,
    checklist,
    completionReport: _omitReport,
    ...rest
  } = input;
  void _omitReport;
  return {
    ...rest,
    ...(dueDate !== undefined
      ? { dueDate: dueDate ? new Date(dueDate) : null }
      : {}),
    ...(nextActionAt !== undefined
      ? { nextActionAt: nextActionAt ? new Date(nextActionAt) : null }
      : {}),
    ...(checklist !== undefined
      ? { checklist: checklist as unknown as Prisma.InputJsonValue }
      : {}),
  };
}

const includeClient = {
  client: { select: { companyName: true } },
  assignee: { select: { name: true } },
} satisfies Prisma.TaskInclude;

async function syncFollowUpStatus(
  taskId: string,
  status: Task["status"],
): Promise<void> {
  if (status === "DONE" || status === "SOLAR_DONE") {
    await prisma.proposalFollowUp.updateMany({
      where: { taskId, status: "PENDING" },
      data: { status: "COMPLETED" },
    });
  } else if (status === "CANCELLED") {
    await prisma.proposalFollowUp.updateMany({
      where: { taskId, status: "PENDING" },
      data: {
        status: "CANCELLED",
        cancelledAt: new Date(),
        cancelReason: "tarefa cancelada manualmente",
      },
    });
  }
}

/**
 * Checklist da próxima ocorrência (Fase 9): copia só os ITENS (o "o que
 * precisa ser feito" é configuração), mas nunca `done`/`completedById`/
 * `completedByName`/`completedAt` — isso é execução da ocorrência ANTERIOR
 * (quem marcou o quê e quando), mesma regra de trackedSeconds/completedAt/
 * startedAt logo abaixo. Sem isto, a nova ocorrência nasceria com os itens
 * já marcados como concluídos pela pessoa que fechou a ocorrência passada.
 */
function resetChecklistForNextOccurrence(checklist: unknown): ChecklistItem[] {
  if (!Array.isArray(checklist)) return [];
  return (checklist as ChecklistItem[])
    .filter((item) => item && typeof item.text === "string")
    .map((item) => ({ text: item.text, done: false }));
}

/**
 * Lock consultivo por COLUNA (tenant+space+status) — mesmo padrão de
 * `acquireTaskStatusLock` acima (`pg_advisory_xact_lock`, dura só a
 * transação), namespace próprio ("task-column:") pra não colidir hash com o
 * lock por task. Serializa `moveTask` contra OUTRO `moveTask` mirando a
 * MESMA coluna (drag-and-drop duplo, 2 movimentos quase simultâneos): sem
 * isso, a leitura da ordem atual e a gravação das novas posições rodavam em
 * momentos diferentes (a leitura fora da transação, a escrita dentro),
 * então uma tarefa lida por uma chamada podia já ter sido reordenada (ou
 * apagada) pela outra antes da escrita — "Record to update not found".
 * Nenhuma outra função grava `position`, então não há ordem de lock a
 * coordenar com mais ninguém (sem risco de deadlock com
 * `acquireTaskStatusLock`, que só protege `updateTask`).
 */
async function acquireTaskColumnLock(
  tx: Prisma.TransactionClient,
  tenantId: string,
  space: string,
  status: string,
): Promise<void> {
  const key = `task-column:${tenantId}:${space}:${status}`;
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${key})::bigint)`;
}

/**
 * Ao concluir uma tarefa recorrente, gera a próxima ocorrência (mesmo padrão
 * de `spawnNextOccurrence` do Financeiro — clona os campos de negócio, avança
 * a data pela cadência, volta pro status inicial da coluna). Só roda na
 * transição PARA um status concluído (`completedAt` acabou de ser carimbado)
 * — chamar de novo com a task já concluída não duplica. `tx` é sempre o
 * client de uma transação já protegida por `acquireTaskStatusLock` (ver
 * updateTask/moveTask) — a criação da próxima ocorrência acontece atômica
 * com a própria transição de status: ou as duas persistem, ou nenhuma
 * (nunca fica concluída sem a próxima ocorrência gerada).
 *
 * `dueDate`/`recurrenceBaseDate` ausentes (dado legado anterior à validação
 * que hoje exige os dois quando `recurrence` é setado) pulam a geração em
 * vez de adivinhar uma data "agora" — melhor não gerar a próxima ocorrência
 * do que gerar uma com dia da semana/mês errado.
 */
async function spawnNextTaskOccurrence(
  task: Task,
  tx: Prisma.TransactionClient,
): Promise<void> {
  if (!task.recurrence || !task.dueDate) return;
  const space = getSpace(task.space as SpaceId);

  // PR12: revalida o Client ANTES de clonar — nunca perpetua um vínculo
  // que ficou inválido (soft-deletado, ou fora do tenant/space) entre uma
  // ocorrência e outra. `spawnNextTaskOccurrence` nunca copiou
  // contractId/proposalId (só `workContext`, agora), então o override
  // estrutural só entra em jogo se a Task já tinha `contractId` na
  // ocorrência anterior. Best-effort: se o Client não é mais válido,
  // simplesmente NÃO cria a próxima ocorrência (nunca "silenciosamente
  // inválida") — mas nunca desfaz a conclusão que já aconteceu na MESMA
  // transação (ver comentário da função que chama esta, acima).
  const effectiveWorkContext = resolveEffectiveWorkContext(
    task.workContext,
    task.contractId,
  );
  if (
    requiresClientForTask({
      space: task.space as SpaceId,
      workContext: effectiveWorkContext,
      contractId: task.contractId,
    })
  ) {
    const validClient = task.clientId
      ? await tx.client.findFirst({
          where: {
            id: task.clientId,
            tenantId: task.tenantId,
            space: task.space,
            deletedAt: null,
          },
          select: { id: true },
        })
      : null;
    if (!validClient) {
      console.error(
        `[tarefas] Próxima ocorrência não gerada — Client inválido/ausente pra Task operacional recorrente ${task.id}.`,
      );
      return;
    }
  }

  const status = space.board.defaultStatus;
  const nextDue = addTaskRecurrence(
    task.dueDate,
    task.recurrence,
    task.recurrenceBaseDate,
  );
  const count = await tx.task.count({
    where: {
      tenantId: task.tenantId,
      space: task.space,
      status,
      deletedAt: null,
    },
  });
  await tx.task.create({
    data: {
      tenantId: task.tenantId,
      space: task.space,
      title: task.title,
      description: task.description,
      type: task.type,
      clientId: task.clientId,
      dealId: task.dealId,
      contactId: task.contactId,
      assigneeId: task.assigneeId,
      priority: task.priority,
      recurrence: task.recurrence,
      recurrenceBaseDate: task.recurrenceBaseDate,
      dueDate: nextDue,
      status,
      position: count,
      createdById: task.createdById,
      // Fase 8.4/9 — configuração da atividade, copiada pra próxima
      // ocorrência. NUNCA copia trackedSeconds/completedAt/startedAt/sessões
      // de tempo: são execução da ocorrência ANTERIOR, não configuração — a
      // nova ocorrência começa zerada (trackedSeconds tem @default(0),
      // completedAt e startedAt ficam null por omissão aqui).
      category: task.category,
      departamento: task.departamento,
      projectName: task.projectName,
      estimatedMinutes: task.estimatedMinutes,
      // PR12 (correção pós-#295, item 4) — sempre o valor EFETIVO já
      // calculado acima pra revalidar o Client (nunca `task.workContext`
      // bruto): se a Task original tinha `contractId` mas um
      // `workContext` legado/inconsistente (`null`, ou algo diferente de
      // CLIENT_OPERATIONAL), a próxima ocorrência precisa nascer já
      // corrigida, igual `createTask`/`updateTask` fazem.
      workContext: effectiveWorkContext,
      checklist: resetChecklistForNextOccurrence(
        task.checklist,
      ) as unknown as Prisma.InputJsonValue,
    },
  });
}

/** Board do espaço ativo — apenas as colunas configuradas, ordenadas. */
/** Janela das colunas finais (Concluído/Cancelado) no quadro (Feature-045.5B). */
export const CLOSED_TASK_WINDOW_DAYS = 30;

/** Quadro inteiro (todas as concluídas) — contrato antigo, mantido. */
export async function getBoard(
  filters: TaskListFilters = {},
): Promise<TaskBoard> {
  return (await getBoardWithTotals(filters, { closedAll: true })).board;
}

/**
 * Quadro do painel (Feature-045.5B, decisão do dono): as colunas finais do
 * espaço (`inactiveStatuses`) trazem só o que foi concluído/cancelado nos
 * últimos 30 dias, do mais recente para o mais antigo, e `closedTotals` diz
 * quantas há no total. Com `closedAll`, ou com filtro de negócio/cliente/texto
 * (recorte já pequeno), vem tudo, como antes. Datas antigas sem
 * `completedAt`/`cancelledAt` caem para `updatedAt` (mesmo critério dos
 * relatórios).
 */
export async function getBoardWithTotals(
  filters: TaskListFilters = {},
  {
    closedAll = false,
    now = new Date(),
  }: { closedAll?: boolean; now?: Date } = {},
): Promise<{
  board: TaskBoard;
  closedTotals: Partial<Record<TaskStatus, number>>;
}> {
  const space = await getActiveSpace();
  const tenantId = await getCurrentTenantId();

  const where: Prisma.TaskWhereInput = {
    tenantId,
    space: space.id,
    deletedAt: null,
  };
  if (filters.clientId) where.clientId = filters.clientId;
  if (filters.dealId) where.dealId = filters.dealId;
  if (filters.priority) where.priority = filters.priority;
  if (filters.type) where.type = filters.type;
  if (filters.assigneeId) where.assigneeId = filters.assigneeId;
  if (filters.q) {
    const q = filters.q.trim();
    where.OR = [
      { title: { contains: q, mode: "insensitive" } },
      { description: { contains: q, mode: "insensitive" } },
    ];
  }

  const closedTotals: Partial<Record<TaskStatus, number>> = {};
  const windowed =
    !closedAll && !filters.q && !filters.clientId && !filters.dealId;
  let rows;
  if (!windowed) {
    rows = await prisma.task.findMany({
      where,
      orderBy: [{ position: "asc" }, { createdAt: "asc" }],
      include: includeClient,
    });
  } else {
    const inactive = space.board.inactiveStatuses;
    const cutoff = new Date(
      now.getTime() - CLOSED_TASK_WINDOW_DAYS * 86_400_000,
    );
    const [openRows, closed] = await Promise.all([
      prisma.task.findMany({
        where: { AND: [where, { status: { notIn: inactive } }] },
        orderBy: [{ position: "asc" }, { createdAt: "asc" }],
        include: includeClient,
      }),
      Promise.all(
        inactive.map(async (status) => {
          const field = status === "CANCELLED" ? "cancelledAt" : "completedAt";
          const columnWhere = { AND: [where, { status }] };
          const [recent, total] = await Promise.all([
            prisma.task.findMany({
              where: {
                AND: [
                  columnWhere,
                  {
                    OR: [
                      { [field]: { gte: cutoff } },
                      { [field]: null, updatedAt: { gte: cutoff } },
                    ],
                  },
                ],
              },
              orderBy: [
                { [field]: { sort: "desc", nulls: "last" } },
                { updatedAt: "desc" },
              ],
              include: includeClient,
            }),
            prisma.task.count({ where: columnWhere }),
          ]);
          closedTotals[status] = total;
          return recent;
        }),
      ),
    ]);
    rows = [...openRows, ...closed.flat()];
  }

  const board = Object.fromEntries(
    space.board.columns.map((c) => [c.status, [] as TaskDTO[]]),
  ) as TaskBoard;
  // Só agrupa em colunas conhecidas do espaço (status fora do board é ignorado).
  const enriched = await attachRetestInfo(
    await attachProjectPlanClientInfo(
      await attachProjectPlanStageInfo(
        await attachTicketCodes(
          await attachDealTitles(
            await attachContactNames(
              await attachRoleAndDependencyInfo(rows.map(toTaskDTO), space),
            ),
            tenantId,
            space.id,
          ),
          tenantId,
          space.id,
        ),
        tenantId,
        space.id,
      ),
      tenantId,
      space.id,
    ),
    tenantId,
    space.id,
  );
  for (const row of enriched) board[row.status]?.push(row);
  return { board, closedTotals };
}

export async function getTask(
  id: string,
  spaceOverride?: SpaceId,
): Promise<TaskDTO | null> {
  const space = spaceOverride ?? (await getActiveSpaceId());
  const tenantId = await getCurrentTenantId();
  const t = await prisma.task.findFirst({
    where: { id, tenantId, space, deletedAt: null },
    include: includeClient,
  });
  if (!t) return null;
  const [enriched] = await attachRetestInfo(
    await attachProjectPlanClientInfo(
      await attachProjectPlanStageInfo(
        await attachTicketCodes(
          await attachDealTitles(
            await attachContactNames(
              await attachRoleAndDependencyInfo(
                [toTaskDTO(t)],
                getSpace(space),
              ),
            ),
            tenantId,
            space,
          ),
          tenantId,
          space,
        ),
        tenantId,
        space,
      ),
      tenantId,
      space,
    ),
    tenantId,
    space,
  );
  return enriched;
}

/**
 * Resolve o valor de `completedAt` diante de uma transição de status: entrou
 * num status "concluído" do espaço → carimba agora; saiu de um "concluído"
 * para outro status → limpa; sem mudança relevante → não mexe (undefined).
 * Usada por `updateTask` e `moveTask` para manter o campo consistente com o
 * Kanban sem exigir ação manual do usuário.
 *
 * Auditoria (Fase 8.4): reabrir uma tarefa concluída LIMPA completedAt (em
 * vez de preservar "1ª conclusão") de propósito — o campo representa "está
 * concluída desde X", não um histórico de conclusões. O histórico real de
 * quando/quem trabalhou já existe em TaskTimeEntry (Jornada) e no checklist
 * (completedById/completedByName/completedAt por item); duplicar isso aqui
 * numa 2ª tabela de histórico seria escopo maior do que esta fase pede.
 */
function resolveCompletedAt(
  space: SpaceConfig,
  fromStatus: TaskDTO["status"],
  toStatus: TaskDTO["status"] | undefined,
): Date | null | undefined {
  if (!toStatus || toStatus === fromStatus) return undefined;
  const wasDone = space.board.doneStatuses.includes(fromStatus);
  const isDone = space.board.doneStatuses.includes(toStatus);
  if (isDone && !wasDone) return new Date();
  if (!isDone && wasDone) return null;
  return undefined;
}

/**
 * Mesma regra de `resolveCompletedAt` para `cancelledAt`: entrou em
 * CANCELLED → carimba agora; saiu de CANCELLED → limpa; sem transição →
 * não mexe. É a data que o relatório usa para "canceladas no período".
 */
function resolveCancelledAt(
  fromStatus: TaskDTO["status"],
  toStatus: TaskDTO["status"] | undefined,
): Date | null | undefined {
  if (!toStatus || toStatus === fromStatus) return undefined;
  if (toStatus === "CANCELLED") return new Date();
  if (fromStatus === "CANCELLED") return null;
  return undefined;
}

/**
 * Resolve `startedAt` (Fase 8.4) diante de uma transição de status: a
 * tarefa "começa de verdade" na 1ª vez que sai do status inicial do Kanban
 * do espaço. Diferente de `completedAt`, uma vez setado NUNCA é sobrescrito
 * — reabrir/mover de novo (retomada) não reinicia quando o trabalho
 * realmente começou. `alreadyStarted` vem de fora (string/Date truthy check)
 * porque os dois call sites têm formas diferentes de Task (DTO serializado
 * vs. row cru do Prisma).
 */
function resolveStartedAt(
  space: SpaceConfig,
  alreadyStarted: boolean,
  toStatus: TaskDTO["status"] | undefined,
): Date | undefined {
  if (alreadyStarted) return undefined;
  if (!toStatus || toStatus === space.board.defaultStatus) return undefined;
  return new Date();
}

/**
 * Mesma regra de `listTeam()`: admin vê tudo (spaces vazio por design),
 * colaborador só onde está liberado. Usuário inativo nunca tem acesso.
 * Extraído (Fase 8.6) pra ser reaproveitado tanto por `assertAssigneeInSpace`
 * quanto pela validação do executor no lançamento manual de horas — mesma
 * checagem, dois contextos de erro diferentes.
 */
async function userHasSpaceAccess(
  userId: string,
  space: SpaceId,
): Promise<boolean> {
  // Feature-017.3d: precisa ser do tenant corrente (vínculo ativo). Sem isto,
  // um usuário de outro tenant com o mesmo espaço passava como responsável.
  const tenantId = await getCurrentTenantId();
  const user = await prisma.user.findFirst({
    where: {
      id: userId,
      tenantMemberships: { some: { tenantId, active: true } },
    },
    select: { active: true, role: true, spaces: true },
  });
  return Boolean(
    user?.active && (user.role === "admin" || user.spaces.includes(space)),
  );
}

/**
 * Backend é autoridade (Fase 8.4): a UI só lista responsáveis do Space ativo
 * (`/api/painel/equipe`), mas isso não impede um POST/PATCH forjado direto —
 * sem esta checagem, dava pra atribuir a tarefa a alguém sem acesso nenhum
 * ao Space.
 */
async function assertAssigneeInSpace(
  assigneeId: string | null | undefined,
  space: SpaceId,
): Promise<void> {
  if (!assigneeId) return;
  if (!(await userHasSpaceAccess(assigneeId, space))) {
    throw new BadRequestError(
      "Responsável inválido: o usuário não tem acesso a este espaço.",
    );
  }
}

/** Mesma checagem de `assertAssigneeInSpace`, pro executor de um lançamento
 *  manual de horas (Fase 8.6) — "gestor não pode lançar horas de usuário sem
 *  acesso ao Space". */
async function assertExecutorInSpace(
  executorId: string,
  space: SpaceId,
): Promise<void> {
  if (!(await userHasSpaceAccess(executorId, space))) {
    throw new BadRequestError(
      "Executor inválido: o usuário não tem acesso a este espaço.",
    );
  }
}

/** Mesma lógica de `assertAssigneeInSpace`, para o cliente vinculado.
 *  `deletedAt: null` (PR12, achado de auditoria P1): sem isso, um Client
 *  soft-deletado passava nesta checagem — esvaziaria a garantia da
 *  política de Client obrigatório (ver `requiresClientForTask`), que
 *  depende de "clientId presente = vínculo válido". Nunca gateia por
 *  `Client.status` (ACTIVE/PAUSED/...) — um Client pausado depois de a
 *  Task já existir não pode invalidar histórico nem travar edição; isso é
 *  diferente da checagem própria (e mais restrita) do PR11
 *  `ensureKickoffTask`, que exige `status: "ACTIVE"` só pra decidir se
 *  cria o Kickoff, não pro vínculo Task↔Client em geral. */
/** Cliente Prisma genérico (global ou de dentro de uma `$transaction`) — as
 *  duas validações abaixo (PR12) precisam rodar sob o MESMO `tx` que
 *  `updateTask` usa pra reler o estado atual sob lock (correção pós-#295,
 *  item 2), pra nunca decidir com uma leitura de fora da transação. */
type QueryClient = typeof prisma | Prisma.TransactionClient;

async function assertClientInSpace(
  clientId: string | null | undefined,
  tenantId: string,
  space: SpaceId,
  client: QueryClient = prisma,
): Promise<void> {
  if (!clientId) return;
  const found = await client.client.findFirst({
    where: { id: clientId, tenantId, space, deletedAt: null },
    select: { id: true },
  });
  if (!found) {
    throw new BadRequestError("Cliente inválido: não pertence a este espaço.");
  }
}

/**
 * Consistência Deal↔Client (PR12, auditoria §10/§16) — `dealId` é soft-FK
 * (sem `@relation`), então nada impede hoje `Task{clientId: A, dealId: B}`
 * com `Deal(B).clientId = C ≠ A`. Só valida quando a Task tem AMBOS os
 * campos preenchidos, e só quando o próprio Deal já tem um Client (um Deal
 * sem `clientId` é legítimo — pré-venda ainda não convertida). Nunca busca
 * "o último Deal" nem deriva nada — só compara o que já foi informado,
 * mesmo princípio de defesa em profundidade já usado em `ensureKickoffTask`.
 *
 * Correção pós-#295 (item 6, P2): antes, um `dealId` que não resolvia em
 * escopo nenhum (cross-tenant, cross-space, ou id inexistente) era
 * SILENCIOSAMENTE aceito — `deal` vinha `null`, `deal?.clientId` virava
 * `undefined`, e a condição de mismatch nunca disparava. Agora, com
 * `clientId` presente, o Deal referenciado PRECISA existir no mesmo
 * tenant/space — fail-closed.
 */
async function assertDealClientConsistency(
  params: {
    clientId: string | null | undefined;
    dealId: string | null | undefined;
    tenantId: string;
    space: SpaceId;
  },
  client: QueryClient = prisma,
): Promise<void> {
  const { clientId, dealId, tenantId, space } = params;
  if (!clientId || !dealId) return;
  const deal = await client.deal.findFirst({
    where: { id: dealId, tenantId, space, deletedAt: null },
    select: { clientId: true },
  });
  if (!deal) {
    throw new BadRequestError("Negócio inválido: não pertence a este espaço.");
  }
  if (deal.clientId && deal.clientId !== clientId) {
    throw new BadRequestError("O negócio vinculado pertence a outro cliente.");
  }
}

/**
 * Valida `projectPlanId` (quando informado, na CRIAÇÃO de uma tarefa nova —
 * ver createTaskSchema) e deriva `projectName` de `ProjectPlan.name` — nunca
 * confia no `projectName` que o client possa ter enviado junto no mesmo
 * body. `findFirst` com tenantId+space+id colapsa numa query só os três
 * casos que precisam ser rejeitados: plano inexistente, de outro tenant ou
 * de outro Space (nenhum bate no filtro → `null` → mesmo erro pros três,
 * sem vazar qual dos três era o motivo).
 *
 * Só aceita vincular a um plano IN_PROGRESS — mesma regra de ciclo de vida
 * de `lib/planejamentos/repository.ts`: um plano em revisão ou aprovado é
 * somente-leitura, então nem tarefa NOVA entra nele (senão "somente leitura"
 * deixaria de valer). `undefined` = tarefa sem plano, nada a validar/derivar
 * (comportamento de hoje, inalterado).
 *
 * Roda dentro da MESMA transação de `createTask`, sob o MESMO advisory lock
 * de `maybeAdvanceProjectPlanToReview` (`acquireProjectPlanLock`, nenhuma
 * chave paralela) — sem isso, a checagem de status e a criação da Task
 * corriam soltas: uma conclusão concorrente da última pendência do plano
 * podia virá-lo IN_REVIEW entre a leitura aqui e o `INSERT` da Task nova,
 * deixando uma pendência anexada a um plano "somente leitura". Adquirir o
 * lock aqui e SÓ DEPOIS ler o status resolve as duas ordens de chegada: se a
 * conclusão ganha a corrida, ela já commitou IN_REVIEW antes desta função
 * conseguir o lock, e a leitura abaixo já vê isso e rejeita; se `createTask`
 * ganha, a Task é inserida e COMMITADA antes da conclusão concorrente
 * conseguir o mesmo lock — quando ela finalmente contar as pendências, a
 * task nova já existe, e a transição pra IN_REVIEW não acontece.
 */
async function resolveProjectPlanLink(
  tx: Prisma.TransactionClient,
  projectPlanId: string | null | undefined,
  tenantId: string,
  space: SpaceId,
  projectPlanStageId?: string | null,
  requiredForStageCompletion?: boolean,
): Promise<
  | {
      projectPlanId: string;
      projectName: string;
      projectPlanStageId: string | null;
      requiredForStageCompletion: boolean;
      /** `code` da etapa vinculada (Rodada 3) — `null` sem etapa. Só pra
       *  quem chama validar `stageOutcome` (validateStageOutcome); nunca
       *  gravado direto, `Task.projectPlanStageId` continua a única coluna. */
      stageCode: ProjectPlanStageCode | null;
    }
  | undefined
> {
  if (!projectPlanId) {
    // Etapa sem projeto não tem a quem pertencer — recusa em vez de gravar
    // uma etapa solta que nenhum progresso saberia contar.
    if (projectPlanStageId) {
      throw new BadRequestError(
        "Etapa informada sem o projeto correspondente.",
      );
    }
    return undefined;
  }
  await acquireProjectPlanLock(tx, tenantId, projectPlanId);
  const plan = await tx.projectPlan.findFirst({
    where: { id: projectPlanId, tenantId, space, deletedAt: null },
    select: { name: true, status: true },
  });
  if (!plan) {
    throw new BadRequestError(
      "Planejamento inválido: não pertence a este espaço.",
    );
  }
  if (plan.status !== "IN_PROGRESS") {
    throw new ConflictError(
      "Planejamento não está em andamento — não é possível vincular uma tarefa nova a ele agora.",
    );
  }
  let stageCode: ProjectPlanStageCode | null = null;
  if (projectPlanStageId) {
    // A etapa precisa ser DESTE projeto, no mesmo tenant/espaço: um id de
    // etapa de outro projeto somaria horas e progresso no lugar errado.
    const stage = await tx.projectPlanStage.findFirst({
      where: {
        id: projectPlanStageId,
        projectPlanId,
        tenantId,
        space,
        deletedAt: null,
      },
      select: { id: true, code: true },
    });
    if (!stage) {
      throw new BadRequestError("Etapa inválida: não pertence a este projeto.");
    }
    stageCode = stage.code;
  }
  return {
    projectPlanId,
    projectName: plan.name,
    projectPlanStageId: projectPlanStageId ?? null,
    // Obrigatória só existe dentro de uma etapa (C2.2).
    requiredForStageCompletion:
      Boolean(projectPlanStageId) && requiredForStageCompletion === true,
    stageCode,
  };
}

/**
 * Integridade da jornada HUMANA (Fase 8.6): um mesmo executor não pode ter
 * duas TaskTimeEntry HUMAN sobrepostas, nem uma entrada sobreposta a uma
 * TaskActiveSession HUMAN ainda em andamento — em QUALQUER Task/Space do
 * tenant (a pessoa só tem 24h por dia, não por espaço). Intervalos
 * adjacentes (fim de um = início do outro) são permitidos — por isso a
 * comparação usa `<`/`>` estritos, nunca `<=`/`>=`.
 *
 * `excludeEntryId`: ao corrigir uma entrada existente, ela não deve colidir
 * consigo mesma.
 */
async function assertNoHumanOverlap(
  tx: Prisma.TransactionClient,
  performedById: string,
  tenantId: string,
  start: Date,
  end: Date,
  excludeEntryId?: string,
): Promise<void> {
  const overlappingEntry = await tx.taskTimeEntry.findFirst({
    where: {
      tenantId,
      performedById,
      executor: "HUMAN",
      startedAt: { lt: end },
      endedAt: { gt: start },
      ...(excludeEntryId ? { id: { not: excludeEntryId } } : {}),
    },
    select: { id: true },
  });
  if (overlappingEntry) {
    throw new BadRequestError(
      "Já existe um lançamento de horas desse executor nesse intervalo.",
    );
  }

  const overlappingSession = await tx.taskActiveSession.findFirst({
    where: {
      tenantId,
      userId: performedById,
      executor: "HUMAN",
      // Sessão ativa ainda não tem endedAt (segue "aberta" além de agora) —
      // sobrepõe qualquer intervalo cujo fim seja depois de ela ter começado.
      startedAt: { lt: end },
    },
    select: { id: true },
  });
  if (overlappingSession) {
    throw new BadRequestError(
      "Existe um cronômetro ativo desse executor nesse período.",
    );
  }
}

/**
 * Resolve `recurrenceBaseDate` (Fase 9) ao salvar — a âncora imutável nunca
 * vem do client (ver campo no schema), só é (re)derivada aqui a partir do
 * `dueDate` vigente. Reancora quando: a recorrência está sendo ligada agora,
 * a cadência mudou, o prazo mudou enquanto a recorrência já está ativa, ou
 * ainda não existe âncora nenhuma — fora isso, preserva a existente (editar
 * um campo qualquer não deve resetar "quando" a rotina se repete). Exige
 * `dueDate` efetivo sempre que a recorrência (após este save) ficar ativa:
 * sem uma data configurada, `spawnNextTaskOccurrence` não tem de onde
 * calcular a próxima ocorrência sem depender de quando a tarefa foi
 * concluída — exatamente o que este campo existe para evitar.
 */
function resolveRecurrenceAnchor(
  existing: {
    recurrence: TaskDTO["recurrence"];
    recurrenceBaseDate: Date | null;
    dueDate: Date | null;
  },
  input: Pick<TaskCreateInput | TaskUpdateInput, "recurrence" | "dueDate">,
): { recurrenceBaseDate: Date | null | undefined } {
  const recurrenceProvided = input.recurrence !== undefined;
  const dueDateProvided = input.dueDate !== undefined;
  const effectiveRecurrence = recurrenceProvided
    ? input.recurrence
    : existing.recurrence;
  const effectiveDueDate = dueDateProvided
    ? input.dueDate
      ? new Date(input.dueDate)
      : null
    : existing.dueDate;

  if (!effectiveRecurrence) {
    // Limpa a âncora só se havia uma (evita gravar `null` à toa em toda task
    // não-recorrente).
    return {
      recurrenceBaseDate: existing.recurrenceBaseDate ? null : undefined,
    };
  }
  if (!effectiveDueDate) {
    throw new BadRequestError(
      "Defina o prazo (data e horário) para ativar a recorrência.",
    );
  }
  const cadenceChanged =
    recurrenceProvided && input.recurrence !== existing.recurrence;
  const shouldReanchor =
    cadenceChanged || dueDateProvided || !existing.recurrenceBaseDate;
  return { recurrenceBaseDate: shouldReanchor ? effectiveDueDate : undefined };
}

/** `code` da etapa `stageId` (tenant/espaço conferidos) — `null` sem etapa. */
async function resolveStageCode(
  tx: Prisma.TransactionClient,
  stageId: string | null,
  tenantId: string,
  space: string,
): Promise<ProjectPlanStageCode | null> {
  if (!stageId) return null;
  const stage = await tx.projectPlanStage.findFirst({
    where: { id: stageId, tenantId, space },
    select: { code: true },
  });
  return stage?.code ?? null;
}

/**
 * Reteste explícito (Rodada 4, §7-8): valida a tentativa ORIGINAL antes de
 * criar a nova. Roda dentro da transação de `createTask`, DEPOIS de
 * `resolveProjectPlanLink` já ter tomado `acquireProjectPlanLock` do
 * projeto — duas criações concorrentes do reteste da mesma tentativa ficam
 * em fila no MESMO lock (nenhum lock paralelo), e a segunda já enxerga o
 * reteste commitado pela primeira e é recusada.
 *
 * A original precisa estar no MESMO tenant, espaço, projeto e etapa; ser de
 * QA/Beta, concluída, sem APPROVED, e não ter reteste vigente (obrigatório,
 * não cancelado, não excluído, na mesma etapa — a mesma definição de
 * "vigente" que `stageGateBlockers` usa).
 */
async function assertRetestAllowed(
  tx: Prisma.TransactionClient,
  input: {
    retestOfTaskId: string;
    projectPlanId: string | null | undefined;
    projectPlanStageId: string | null | undefined;
    stageCode: ProjectPlanStageCode | null;
  },
  tenantId: string,
  space: ReturnType<typeof getSpace>,
): Promise<void> {
  if (!input.projectPlanId || !input.projectPlanStageId) {
    throw new BadRequestError(
      "Reteste precisa do projeto e da etapa da tentativa original.",
    );
  }
  const original = await tx.task.findFirst({
    where: {
      id: input.retestOfTaskId,
      tenantId,
      space: space.id,
      deletedAt: null,
    },
    select: {
      status: true,
      stageOutcome: true,
      ticketId: true,
      projectPlanId: true,
      projectPlanStageId: true,
    },
  });
  if (!original) {
    throw new BadRequestError(
      "Tentativa original não encontrada neste espaço.",
    );
  }
  if (original.projectPlanId !== input.projectPlanId) {
    throw new BadRequestError("A tentativa original é de outro projeto.");
  }
  if (original.projectPlanStageId !== input.projectPlanStageId) {
    throw new BadRequestError("O reteste precisa ficar na mesma etapa.");
  }
  const activeRetest = await tx.task.findFirst({
    where: {
      retestOfTaskId: input.retestOfTaskId,
      tenantId,
      space: space.id,
      projectPlanStageId: input.projectPlanStageId,
      deletedAt: null,
      requiredForStageCompletion: true,
      status: { not: "CANCELLED" },
    },
    select: { id: true },
  });
  const erro = retestEligibilityError({
    stageCode: input.stageCode,
    isDone: space.board.doneStatuses.includes(original.status),
    stageOutcome: original.stageOutcome,
    ticketId: original.ticketId,
    hasActiveRetest: Boolean(activeRetest),
  });
  if (erro) throw new ConflictError(erro);
}

export async function createTask(
  input: TaskCreateInput &
    Partial<
      Pick<Task, "contractId" | "proposalId" | "projectPlanId" | "meetingId">
    >,
  userId?: string,
  spaceOverride?: SpaceId,
  /** Tenant autoritativo já resolvido pelo chamador (PR11 — webhook/cron/
   *  aceite público não têm sessão pra `getCurrentTenantId()` resolver
   *  corretamente). Ausente = comportamento idêntico a antes (resolve pela
   *  sessão/fallback), nenhum callsite existente é afetado. */
  tenantOverride?: string,
): Promise<TaskDTO> {
  const space = spaceOverride
    ? getSpace(spaceOverride)
    : await getActiveSpace();
  const tenantId = tenantOverride ?? (await getCurrentTenantId());
  await assertAssigneeInSpace(input.assigneeId, space.id);
  await assertClientInSpace(input.clientId, tenantId, space.id);
  await assertDealClientConsistency({
    clientId: input.clientId,
    dealId: input.dealId,
    tenantId,
    space: space.id,
  });
  // PR12: `contractId` força CLIENT_OPERATIONAL server-side, independente
  // do `workContext` recebido — nunca deixa o caller forjar INTERNAL numa
  // Task de contrato pra escapar da exigência de Client. O valor efetivo
  // (nunca o bruto) é o que persiste (ver `data` do INSERT abaixo).
  const effectiveWorkContext = resolveEffectiveWorkContext(
    input.workContext,
    input.contractId,
  );
  if (
    requiresClientForTask({
      space: space.id,
      workContext: effectiveWorkContext,
      contractId: input.contractId,
    }) &&
    !input.clientId
  ) {
    throw new BadRequestError("Esta tarefa exige um cliente vinculado.");
  }
  const status = input.status ?? space.board.defaultStatus;
  const { recurrenceBaseDate } = resolveRecurrenceAnchor(
    { recurrence: null, recurrenceBaseDate: null, dueDate: null },
    input,
  );

  // Transação: quando há projectPlanId, a validação do status do plano e o
  // INSERT da Task precisam ser atômicos sob o MESMO advisory lock do
  // lifecycle (achado de review do PR #230, P1) — ver resolveProjectPlanLink.
  // Chamadores internos (ex.: endMeeting) já passam projectPlanId/projectName
  // resolvidos e confiáveis; a rota pública (createTaskSchema) é a única via
  // que expõe projectPlanId a um valor vindo do client — por isso a mesma
  // validação roda sempre aqui, único lugar que cria Task.
  const t = await prisma.$transaction(async (tx) => {
    const resolvedLink = await resolveProjectPlanLink(
      tx,
      input.projectPlanId,
      tenantId,
      space.id,
      input.projectPlanStageId,
      input.requiredForStageCompletion,
    );
    // `stageCode` é só pra validar `stageOutcome` abaixo — não é coluna de
    // Task, nunca pode ir dentro do spread que vira `data` do create.
    const { stageCode, ...projectPlanLink } = resolvedLink ?? {
      stageCode: null,
    };
    if (input.stageOutcome !== undefined) {
      const erro = validateStageOutcome(stageCode, input.stageOutcome);
      if (erro) throw new BadRequestError(erro);
    }
    // Rodada 4, §7: reteste nasce obrigatório e sem veredito — nunca herda
    // o resultado da tentativa anterior, nem aceita um vindo do body.
    const isRetest = Boolean(input.retestOfTaskId);
    if (input.retestOfTaskId) {
      await assertRetestAllowed(
        tx,
        {
          retestOfTaskId: input.retestOfTaskId,
          projectPlanId: input.projectPlanId,
          projectPlanStageId: input.projectPlanStageId,
          stageCode,
        },
        tenantId,
        space,
      );
    }
    const retestOverride = isRetest
      ? { requiredForStageCompletion: true, stageOutcome: "PENDING" as const }
      : {};
    // Rodada 4, §5: nascer já concluída também é concluir — Task
    // obrigatória de QA/Beta precisa do veredito no mesmo create.
    if (space.board.doneStatuses.includes(status)) {
      const erro = stageCompletionVerdictError(
        stageCode,
        isRetest || Boolean(resolvedLink?.requiredForStageCompletion),
        isRetest ? "PENDING" : input.stageOutcome,
      );
      if (erro) throw new BadRequestError(erro);
    }
    // Nova tarefa entra no fim da coluna (dentro do espaço).
    const count = await tx.task.count({
      where: { tenantId, space: space.id, status, deletedAt: null },
    });

    const created = await tx.task.create({
      data: {
        ...(toPrismaData(input) as Prisma.TaskUncheckedCreateInput),
        tenantId,
        space: space.id,
        status,
        position: count,
        createdById: userId ?? null,
        // PR12: sempre o valor EFETIVO (nunca o `workContext` bruto vindo
        // do spread acima) — é o que faz o override de `contractId` valer
        // de verdade no banco, não só na validação.
        workContext: effectiveWorkContext,
        ...(recurrenceBaseDate !== undefined ? { recurrenceBaseDate } : {}),
        ...(space.board.doneStatuses.includes(status)
          ? { completedAt: new Date() }
          : {}),
        ...(status === "CANCELLED" ? { cancelledAt: new Date() } : {}),
        ...(status !== space.board.defaultStatus
          ? { startedAt: new Date() }
          : {}),
        // Sem projeto/etapa, nunca obrigatória — mesmo que o body mande true.
        requiredForStageCompletion: false,
        // Por último: sobrescreve qualquer projectPlanId/projectName vindos
        // do spread acima com os valores DERIVADOS/validados — nunca o
        // projectName que o client possa ter enviado no mesmo body.
        ...projectPlanLink,
        ...retestOverride,
      },
      include: includeClient,
    });

    // Task planejada nova muda o plano apresentado ao Client.
    if (created.projectPlanId && !created.ticketId) {
      await bumpPlanningRevision(tx, tenantId, created.projectPlanId);
    }

    // Achado de review do PR #230 (P2): a Task pode nascer JÁ concluída
    // (usuário escolhe um status "done" na própria criação) — completedAt já
    // foi carimbado acima, mas o gancho automático do lifecycle normalmente
    // só roda em transições de uma Task EXISTENTE (updateTask/moveTask).
    // Sem isto, um plano cuja única pendência nasce e morre "DONE" no mesmo
    // create nunca disparava a revisão. Mesmo mecanismo de sempre, nenhuma
    // contagem de pendências duplicada.
    let advancedToReview = false;
    if (
      created.projectPlanId &&
      space.board.doneStatuses.includes(created.status)
    ) {
      advancedToReview = await maybeAdvanceProjectPlanToReview(
        tx,
        tenantId,
        created.projectPlanId,
      );
    }

    return { task: created, advancedToReview };
  });
  await notifyProjectPlanReviewIfAdvanced(
    t.advancedToReview,
    tenantId,
    t.task.projectPlanId,
  );
  return toTaskDTO(t.task);
}

export async function updateTask(
  id: string,
  input: TaskUpdateInput,
  spaceOverride?: SpaceId,
): Promise<TaskDTO> {
  const existing = await getTask(id, spaceOverride);
  if (!existing) throw new NotFoundError("Tarefa não encontrada");
  const space = spaceOverride
    ? getSpace(spaceOverride)
    : await getActiveSpace();
  const tenantId = await getCurrentTenantId();
  // Só valida quando o campo está de fato sendo alterado (updateTaskSchema é
  // parcial) — não recheca um assigneeId antigo que não mudou. `clientId`
  // NÃO entra aqui (correção pós-#295, item 1) — precisa do valor ATUAL
  // (relido sob lock abaixo) pra saber se o vínculo de fato mudou, nunca
  // do `existing` obsoleto lido antes da transação.
  if (input.assigneeId !== undefined) {
    await assertAssigneeInSpace(input.assigneeId, space.id);
  }
  // `existing.projectPlanStageCode` (Rodada 2) é seguro de usar aqui sem
  // relê-lo sob lock: `updateTask` nunca muda `projectPlanStageId` (fora do
  // schema de update — ver comentário em updateTaskSchema/lib/tarefas/
  // validation.ts), e o único outro caminho que muda essa coluna
  // (classifyProjectTask, lib/planejamentos/repository.ts) já zera
  // stageOutcome sozinho quando reclassifica pra etapa incompatível.
  if (input.stageOutcome !== undefined) {
    const erro = validateStageOutcome(
      existing.projectPlanStageCode ?? null,
      input.stageOutcome,
    );
    if (erro) throw new BadRequestError(erro);
  }

  const { recurrenceBaseDate } = resolveRecurrenceAnchor(
    {
      recurrence: existing.recurrence,
      recurrenceBaseDate: existing.recurrenceBaseDate
        ? new Date(existing.recurrenceBaseDate)
        : null,
      dueDate: existing.dueDate ? new Date(existing.dueDate) : null,
    },
    input,
  );
  const statusChanging = input.status !== undefined;
  // MyFamily (Integridade da Execução de Task): tarefa concluída é somente
  // leitura — nenhum update normal passa, nem os que não mexem em status.
  // Precisa do lock e da releitura MESMO quando o status não está mudando
  // nesta chamada, senão um edit de campo comum (título, descrição...) que
  // chegou um instante depois de uma conclusão concorrente não veria a
  // transição a tempo (TOCTOU). Outros Spaces preservam o comportamento
  // anterior — reabrir/editar uma tarefa concluída continua permitido.
  const isMyFamily = space.id === "myfamily";
  // PR12 (correção pós-#295, item 2): o invariant "CLIENT_OPERATIONAL exige
  // clientId" não pode ser decidido com `existing` lido ANTES da transação
  // — duas chamadas concorrentes na MESMA Task (ex.: uma reclassificando
  // pra INTERNAL+removendo o Client, outra só editando o título) podiam
  // cada uma calcular `effectiveWorkContext` a partir do próprio snapshot
  // obsoleto e a que committasse por último SOBRESCREVIA de volta o
  // `workContext` da outra — produzindo `CLIENT_OPERATIONAL` com
  // `clientId: null` persistido. Todo espaço com essa política liga o
  // MESMO lock por Task (nunca um namespace paralelo) mesmo sem mudança de
  // status, e todo o cálculo do invariant migra pra DEPOIS da releitura
  // sob lock, usando sempre `current` (nunca `existing`).
  const requiresInvariantLock = space.requireClientForOperationalTasks === true;

  let advancedToReview = false;
  const t = await prisma.$transaction(async (tx) => {
    // Lock quando o status está de fato mudando (Fase 9) OU sempre no
    // MyFamily (ver nota acima) OU sempre que o espaço exige Client em
    // Tasks operacionais (ver nota acima) — sem ele, duas requisições
    // concorrentes (duplo clique, mover 2x rápido, ou duas edições
    // distintas quase simultâneas) podem ler o estado ainda desatualizado
    // ao mesmo tempo. Ver acquireTaskStatusLock.
    // Rodada 4: Task de etapa com veredito (QA/Beta) sempre relê sob lock —
    // a imutabilidade do veredito concluído precisa do estado ATUAL.
    const lockNeeded =
      statusChanging ||
      isMyFamily ||
      requiresInvariantLock ||
      Boolean(existing.projectPlanId);
    if (lockNeeded) await acquireTaskStatusLock(tx, tenantId, id);
    // Sob lock, relê o estado ATUAL completo (não o de `existing`, lido
    // antes da transação — pode já estar obsoleto) — inclui todos os
    // campos que participam do invariant de Client obrigatório (PR12),
    // nunca só status/startedAt.
    const current = lockNeeded
      ? await tx.task.findUniqueOrThrow({
          where: { id },
          select: {
            status: true,
            startedAt: true,
            clientId: true,
            dealId: true,
            contractId: true,
            proposalId: true,
            workContext: true,
            projectPlanStageId: true,
            requiredForStageCompletion: true,
            stageOutcome: true,
            title: true,
            description: true,
            estimatedMinutes: true,
            isCritical: true,
          },
        })
      : {
          status: existing.status,
          startedAt: existing.startedAt ? new Date(existing.startedAt) : null,
          clientId: existing.clientId,
          dealId: existing.dealId,
          contractId: existing.contractId,
          proposalId: existing.proposalId,
          workContext: existing.workContext,
          projectPlanStageId: existing.projectPlanStageId,
          requiredForStageCompletion: existing.requiredForStageCompletion,
          stageOutcome: existing.stageOutcome,
          title: existing.title,
          description: existing.description,
          estimatedMinutes: existing.estimatedMinutes,
          isCritical: existing.isCritical,
        };

    // Task concluída no MyFamily é somente leitura: nenhum update normal
    // passa (nem reabrir, nem editar campo, nem reconcluir de novo — a 2ª
    // chamada de um duplo clique/retry cai exatamente aqui). Trabalho
    // adicional deve virar Task nova (ver auditoria — item 4).
    if (isMyFamily && space.board.doneStatuses.includes(current.status)) {
      throw new ConflictError(
        "Tarefa concluída é somente leitura — crie uma nova tarefa para trabalho adicional.",
      );
    }

    // Rodada 4, §5-6 — veredito de QA/Beta, em QUALQUER Space.
    const currentStageCode =
      current.projectPlanStageId === existing.projectPlanStageId
        ? (existing.projectPlanStageCode ?? null)
        : await resolveStageCode(
            tx,
            current.projectPlanStageId,
            tenantId,
            space.id,
          );
    const wasDone = space.board.doneStatuses.includes(current.status);
    // A classificação pode ter mudado enquanto aguardávamos o lock.
    if (input.stageOutcome !== undefined) {
      const erro = validateStageOutcome(currentStageCode, input.stageOutcome);
      if (erro) throw new BadRequestError(erro);
    }
    const willBeDone =
      input.status !== undefined
        ? space.board.doneStatuses.includes(input.status)
        : wasDone;

    // Parecer da execução — só na transição real para DONE com Ticket.
    const concludingTicketTask =
      Boolean(existing.ticketId) && willBeDone && !wasDone;
    const completionReport = normalizeCompletionReport(input.completionReport);
    if (input.completionReport !== undefined && !concludingTicketTask) {
      throw new BadRequestError(
        existing.ticketId && wasDone
          ? "Parecer da execução é imutável após a conclusão."
          : "Parecer da execução só é aceito ao concluir a tarefa vinculada ao chamado.",
      );
    }
    if (concludingTicketTask && !completionReport) {
      throw new BadRequestError(COMPLETION_REPORT_REQUIRED_MESSAGE);
    }

    const frozen = isStageVerdictFrozen({
      stageCode: currentStageCode,
      isDone: wasDone,
      stageOutcome: current.stageOutcome,
      required: current.requiredForStageCompletion,
    });
    if (frozen) {
      // Evidência histórica: nem reabrir (o que liberaria reescrever o
      // veredito), nem trocar o veredito. Reenviar o MESMO valor (o form
      // reenvia tudo) passa; `null` e PENDING são o mesmo "sem resultado".
      const sameOutcome =
        input.stageOutcome === undefined ||
        (input.stageOutcome ?? "PENDING") ===
          (current.stageOutcome ?? "PENDING");
      if (!willBeDone || !sameOutcome) {
        throw new ConflictError(STAGE_VERDICT_FROZEN_MESSAGE);
      }
    } else if (willBeDone && !wasDone) {
      // Concluir + veredito no MESMO update: vale o veredito enviado junto
      // com o status, senão o já gravado.
      const erro = stageCompletionVerdictError(
        currentStageCode,
        current.requiredForStageCompletion,
        input.stageOutcome !== undefined
          ? input.stageOutcome
          : current.stageOutcome,
      );
      if (erro) throw new BadRequestError(erro);
    }

    // Sair da coluna inicial é o gesto que significa "comecei". Enquanto o
    // chamado não liberar a execução isso não acontece — nem arrastando o
    // card, nem por PATCH direto na API.
    if (statusChanging && input.status !== space.board.defaultStatus) {
      await assertTicketExecutionAllowed(tx, id);
    }

    // PR12 (correção pós-#295, item 1/7): só valida/revalida vínculo quando
    // ele de fato muda nesta chamada — o form sempre reenvia o valor ATUAL
    // do campo, então comparar contra `current` (nunca `existing`) evita
    // travar uma edição de outro campo só porque o Client/Deal já vinculado
    // ficou inválido/inconsistente DEPOIS de já vinculado (ver também a
    // transição `becomingOperational` abaixo, item 4/5 da correção
    // seguinte — a outra situação em que revalidar é obrigatório mesmo sem
    // o vínculo em si ter mudado).
    const clientChanged =
      input.clientId !== undefined && input.clientId !== current.clientId;
    const dealChanged =
      input.dealId !== undefined && input.dealId !== current.dealId;

    // PR12 (correção final #2, item 1): `current.workContext` já é o valor
    // EFETIVO (sempre gravado via este mesmo cálculo em toda escrita
    // anterior) — reavaliar contra ele diz se a Task JÁ exigia Client antes
    // deste PATCH, sem precisar resolver de novo.
    const currentRequiresClient = requiresClientForTask({
      space: space.id,
      workContext: current.workContext,
      contractId: current.contractId,
    });

    const finalClientId = clientChanged ? input.clientId : current.clientId;
    const finalDealId = dealChanged ? input.dealId : current.dealId;
    const finalWorkContextInput =
      input.workContext !== undefined ? input.workContext : current.workContext;
    // Item 1: `contractId` continua o override mais forte (sempre
    // CLIENT_OPERATIONAL). Mais fraco que ele, `proposalId` + um
    // `workContext` JÁ persistido (não-nulo) trava o contexto contra
    // reclassificação arbitrária pelo PATCH — protege ProposalFollowUp
    // (COMMERCIAL) e ActivityTemplate/Kickoff avulsos de proposta
    // (CLIENT_OPERATIONAL) de virarem outra coisa só porque o caller
    // reenviou um `workContext` diferente. Task legada com `proposalId` e
    // `workContext` ainda `null` continua livre pra ser classificada.
    const effectiveWorkContext = resolveEffectiveWorkContext(
      finalWorkContextInput,
      current.contractId,
      {
        proposalId: current.proposalId,
        currentWorkContext: current.workContext,
      },
    );
    const finalRequiresClient = requiresClientForTask({
      space: space.id,
      workContext: effectiveWorkContext,
      contractId: current.contractId,
    });
    // Item 4: transição NÃO-operacional → operacional. Mesmo que o
    // `clientId` em si não tenha mudado nesta chamada, o vínculo já
    // existente nunca foi validado sob a exigência de Client (ele só
    // precisava ser válido enquanto a Task era INTERNAL/COMMERCIAL) —
    // reabrir essa validação agora é o que pega um Client soft-deletado
    // entre o momento em que foi vinculado e o momento em que a Task virou
    // operacional. Uma edição não relacionada numa Task que JÁ era
    // operacional (currentRequiresClient também true) nunca cai aqui.
    const becomingOperational = !currentRequiresClient && finalRequiresClient;

    if (clientChanged || becomingOperational) {
      await assertClientInSpace(finalClientId, tenantId, space.id, tx);
    }

    if (clientChanged || dealChanged || becomingOperational) {
      await assertDealClientConsistency(
        {
          clientId: finalClientId,
          dealId: finalDealId,
          tenantId,
          space: space.id,
        },
        tx,
      );
    }

    if (finalRequiresClient && !finalClientId) {
      throw new BadRequestError("Esta tarefa exige um cliente vinculado.");
    }

    const completedAt = resolveCompletedAt(space, current.status, input.status);
    const cancelledAt = resolveCancelledAt(current.status, input.status);
    const startedAt = resolveStartedAt(
      space,
      Boolean(current.startedAt),
      input.status,
    );

    const updated = await tx.task.update({
      where: { id },
      data: {
        ...(toPrismaData(input) as Prisma.TaskUncheckedUpdateInput),
        // PR12: sempre o valor EFETIVO já calculado acima (a partir do
        // `current` relido sob lock, nunca do `existing` obsoleto) —
        // garante que uma Task com `contractId` nunca persiste como
        // INTERNAL/COMMERCIAL, mesmo se este PATCH nem tocou em
        // `workContext`/`clientId`.
        workContext: effectiveWorkContext,
        // Veredito congelado nunca é regravado (nem null → PENDING).
        ...(frozen ? { stageOutcome: current.stageOutcome } : {}),
        ...(completedAt !== undefined ? { completedAt } : {}),
        ...(cancelledAt !== undefined ? { cancelledAt } : {}),
        ...(startedAt !== undefined ? { startedAt } : {}),
        ...(recurrenceBaseDate !== undefined ? { recurrenceBaseDate } : {}),
        ...(concludingTicketTask && completionReport
          ? { completionReport }
          : {}),
      },
      include: includeClient,
    });
    if (
      updated.projectPlanId &&
      !updated.ticketId &&
      isMaterialTaskPlanningChange(current, updated)
    ) {
      await bumpPlanningRevision(tx, tenantId, updated.projectPlanId);
    }
    // completedAt truthy = acabou de entrar num status concluído agora mesmo
    // (resolveCompletedAt só devolve Date novo nessa transição). Dentro da
    // MESMA transação do lock+update: ou a conclusão, o fechamento da sessão
    // ativa, o avanço do ProjectPlan e a próxima ocorrência persistem
    // juntos, ou nenhum dos quatro (nunca fica concluída "órfã", nem com
    // cronômetro ainda rodando, nem com o plano desatualizado).
    if (completedAt) {
      await closeActiveSessionOnConclusion(tx, id);
      if (updated.projectPlanId) {
        advancedToReview = await maybeAdvanceProjectPlanToReview(
          tx,
          tenantId,
          updated.projectPlanId,
        );
      }
      await spawnNextTaskOccurrence(updated, tx);
      let ticketJustResolved: { closureCycleId: string } | null = null;
      if (concludingTicketTask && completionReport && existing.ticketId) {
        const r = await maybeResolveTicketWhenAllTasksDone(
          tx,
          existing.ticketId,
          tenantId,
          space.id,
        );
        if (r.resolved && r.closure) {
          ticketJustResolved = { closureCycleId: r.closure.cycleId };
        }
      }
      return { updated, ticketJustResolved };
    }
    return { updated, ticketJustResolved: null };
  });
  await notifyProjectPlanReviewIfAdvanced(
    advancedToReview,
    tenantId,
    t.updated.projectPlanId,
  );
  if (t.ticketJustResolved) {
    await sendClosureConfirmationEmail(t.ticketJustResolved.closureCycleId);
  }
  await syncFollowUpStatus(id, t.updated.status);
  return toTaskDTO(t.updated);
}

/** Move o card para `status` no índice `position` e renumera a coluna destino. */
export async function moveTask(
  id: string,
  status: TaskDTO["status"],
  position: number,
): Promise<void> {
  const space = await getActiveSpace();
  const tenantId = await getCurrentTenantId();
  const moved = await prisma.task.findFirst({
    where: { id, tenantId, space: space.id, deletedAt: null },
  });
  if (!moved) throw new NotFoundError("Tarefa não encontrada");

  const statusChanging = status !== moved.status;
  // MyFamily (Integridade da Execução de Task) — mesma regra de updateTask:
  // ver nota lá sobre por que precisa do lock mesmo sem mudança de status.
  const isMyFamily = space.id === "myfamily";
  let advancedToReview = false;
  const result = await prisma.$transaction(async (tx) => {
    // Lock da coluna DE DESTINO antes de ler a ordem atual — fecha a janela
    // que causava "Record to update not found" sob concorrência real (ver
    // acquireTaskColumnLock acima): leitura e escrita das posições agora são
    // atômicas na mesma transação, e outra chamada de moveTask mirando a
    // MESMA coluna espera este lock em vez de correr em paralelo. Ordem
    // (coluna → status) é sempre a mesma aqui e nunca invertida em
    // updateTask (que só toma o lock de status) — sem ciclo, sem deadlock.
    await acquireTaskColumnLock(tx, tenantId, space.id, status);

    const others = await tx.task.findMany({
      where: {
        tenantId,
        space: space.id,
        status,
        deletedAt: null,
        NOT: { id },
      },
      orderBy: { position: "asc" },
      select: { id: true },
    });
    const ordered = others.map((o) => o.id);
    const idx = Math.min(Math.max(0, position), ordered.length);
    ordered.splice(idx, 0, id);

    // Mesma proteção de updateTask (Fase 9) — ver acquireTaskStatusLock.
    const lockNeeded =
      statusChanging || isMyFamily || Boolean(moved.projectPlanId);
    if (lockNeeded) await acquireTaskStatusLock(tx, tenantId, id);
    const current = lockNeeded
      ? await tx.task.findUniqueOrThrow({
          where: { id },
          select: {
            status: true,
            startedAt: true,
            projectPlanStageId: true,
            requiredForStageCompletion: true,
            stageOutcome: true,
          },
        })
      : {
          status: moved.status,
          startedAt: moved.startedAt,
          projectPlanStageId: moved.projectPlanStageId,
          requiredForStageCompletion: moved.requiredForStageCompletion,
          stageOutcome: moved.stageOutcome,
        };

    // Mesma regra de somente-leitura de updateTask — inclusive um drag que
    // só reordenaria dentro da própria coluna concluída é rejeitado (a
    // tarefa já concluída não aceita mais nenhum update normal).
    if (isMyFamily && space.board.doneStatuses.includes(current.status)) {
      throw new ConflictError(
        "Tarefa concluída é somente leitura — crie uma nova tarefa para trabalho adicional.",
      );
    }

    // Rodada 4, §5-6 — mesmas regras de updateTask. O arraste só muda
    // status: concluir exige o veredito JÁ gravado (o form conclui com o
    // veredito junto); reabrir uma QA/Beta de veredito congelado, nunca.
    if (status !== current.status) {
      const stageCode = await resolveStageCode(
        tx,
        current.projectPlanStageId,
        tenantId,
        space.id,
      );
      const wasDone = space.board.doneStatuses.includes(current.status);
      const willBeDone = space.board.doneStatuses.includes(status);
      if (willBeDone && !wasDone && moved.ticketId) {
        throw new BadRequestError(COMPLETION_REPORT_KANBAN_MESSAGE);
      }
      if (
        !willBeDone &&
        isStageVerdictFrozen({
          stageCode,
          isDone: wasDone,
          stageOutcome: current.stageOutcome,
          required: current.requiredForStageCompletion,
        })
      ) {
        throw new ConflictError(STAGE_VERDICT_FROZEN_MESSAGE);
      }
      if (willBeDone && !wasDone) {
        const erro = stageCompletionVerdictError(
          stageCode,
          current.requiredForStageCompletion,
          current.stageOutcome,
        );
        if (erro) throw new BadRequestError(erro);
      }
    }

    // Arrastar o card para fora da coluna inicial é "comecei" — mesma
    // guarda de updateTask, porque o Kanban é o caminho mais usado e não
    // pode ser a porta destrancada.
    if (statusChanging && status !== space.board.defaultStatus) {
      await assertTicketExecutionAllowed(tx, id);
    }

    const completedAt = resolveCompletedAt(space, current.status, status);
    const cancelledAt = resolveCancelledAt(current.status, status);
    const startedAt = resolveStartedAt(
      space,
      Boolean(current.startedAt),
      status,
    );

    const updated = await tx.task.update({
      where: { id },
      data: {
        status,
        ...(completedAt !== undefined ? { completedAt } : {}),
        ...(cancelledAt !== undefined ? { cancelledAt } : {}),
        ...(startedAt !== undefined ? { startedAt } : {}),
      },
    });
    for (const [i, taskId] of ordered.entries()) {
      // updateMany (não update): se a tarefa saiu da coluna por uma via que
      // não passa por este lock (ex.: softDeleteTask, não-transacional),
      // ela simplesmente não casa mais no where — 0 linhas afetadas, sem
      // lançar. A reordenação das demais segue normalmente.
      await tx.task.updateMany({
        where: { id: taskId },
        data: { position: i },
      });
    }
    // Mesma transação do lock+update (Fase 9) — fecha a sessão ativa e
    // avança o ProjectPlan (se houver) junto da conclusão, ver
    // updateTask/closeActiveSessionOnConclusion/maybeAdvanceProjectPlanToReview.
    if (completedAt) {
      await closeActiveSessionOnConclusion(tx, id);
      if (updated.projectPlanId) {
        advancedToReview = await maybeAdvanceProjectPlanToReview(
          tx,
          tenantId,
          updated.projectPlanId,
        );
      }
      await spawnNextTaskOccurrence(updated, tx);
    }
    return {
      completedAt,
      status: updated.status,
      projectPlanId: updated.projectPlanId,
    };
  });
  await notifyProjectPlanReviewIfAdvanced(
    advancedToReview,
    tenantId,
    result.projectPlanId,
  );
  await syncFollowUpStatus(id, result.status);
}

/**
 * Soma `seconds` ao tempo executado da tarefa (atômico via increment) e grava
 * uma sessão detalhada em TaskTimeEntry (executor + intervalo) para a Jornada.
 *
 * LEGADO (Fase 8.6): só AI/SYSTEM/MONITORING a partir daqui. Lançamento
 * manual HUMAN passa por `createManualTimeEntry` — que valida Space,
 * permissão (própria hora vs. de terceiro), sobreposição e classifica
 * regular/overtime; esta função nunca teve nada disso (duração e intervalo
 * vinham prontos do chamador, sem checagem de dono). Ver
 * `POST /api/painel/tarefas/[id]/tempo` (rota legada).
 */
export async function addTrackedSeconds(
  id: string,
  seconds: number,
  opts: {
    executor?: TimeExecutor;
    startedAt?: string;
    endedAt?: string;
    note?: string;
    autoStopped?: boolean;
    userId?: string;
  } = {},
): Promise<number> {
  const executor = opts.executor ?? "HUMAN";
  if (executor === "HUMAN") {
    throw new BadRequestError(
      "Lançamento de horas HUMAN por esta rota foi descontinuado — use POST /api/painel/tarefas/[id]/tempo/manual.",
    );
  }

  const space = await getActiveSpaceId();
  const tenantId = await getCurrentTenantId();
  const exists = await prisma.task.findFirst({
    where: { id, tenantId, space, deletedAt: null },
    select: { id: true },
  });
  if (!exists) throw new NotFoundError("Tarefa não encontrada");

  const endedAt = opts.endedAt ? new Date(opts.endedAt) : new Date();
  const startedAt = opts.startedAt
    ? new Date(opts.startedAt)
    : new Date(endedAt.getTime() - seconds * 1000);

  const [updated] = await prisma.$transaction([
    prisma.task.update({
      where: { id },
      data: { trackedSeconds: { increment: seconds } },
      select: { trackedSeconds: true },
    }),
    prisma.taskTimeEntry.create({
      data: {
        tenantId,
        space,
        taskId: id,
        executor,
        seconds,
        startedAt,
        endedAt,
        note: opts.note ?? null,
        autoStopped: opts.autoStopped ?? false,
        createdById: opts.userId ?? null,
      },
    }),
  ]);
  // Total acumulado da tarefa após somar esta sessão (usado pela UI p/ refletir
  // o tempo na hora, sem depender de recarregar o quadro).
  return updated.trackedSeconds;
}

export interface ManualTimeEntryInput {
  /** Só aceito quando `opts.isAdmin` — colaborador sem essa permissão nunca
   *  lança hora de terceiro, mesmo enviando este campo (validado abaixo). */
  performedById?: string;
  startedAt: string;
  endedAt: string;
  /** Justificativa obrigatória — validada como não-vazia no Zod (schema),
   *  aqui só persistida em `note`. */
  justification: string;
}

export interface ManualTimeEntryResult {
  entryId: string;
  seconds: number;
  regularSeconds: number;
  overtimeSeconds: number;
  trackedSeconds: number;
}

/**
 * Lançamento manual de horas HUMAN (Fase 8.6) — endpoint específico, não uma
 * reutilização ambígua do cronômetro. Backend calcula seconds/regular/
 * overtime; client nunca envia duração nem classificação pronta.
 *
 * Permissão: colaborador só lança a própria hora (`performedById` omitido ou
 * igual à própria sessão); só admin pode informar outro executor — mesma
 * regra já usada em `updateTimeEntry`/`updateTask` (nenhum sistema paralelo).
 * Executor precisa ter acesso ao Space da Task (`assertExecutorInSpace`).
 *
 * Sobreposição e o lock consultivo (`acquireHumanTimerLock`, mesma chave de
 * Start/Stop) ficam DENTRO da transação: sem o lock, dois lançamentos/Starts
 * concorrentes do mesmo executor poderiam passar a checagem de sobreposição
 * ao mesmo tempo, nenhum vendo o outro, e as duas gravarem — exatamente a
 * corrida que a Fase 8.3 já resolveu pra Start; reaproveitada aqui.
 */
export async function createManualTimeEntry(
  taskId: string,
  input: ManualTimeEntryInput,
  opts: { userId: string; isAdmin: boolean },
  spaceOverride?: SpaceId,
): Promise<ManualTimeEntryResult> {
  const space = spaceOverride ?? (await getActiveSpaceId());
  const tenantId = await getCurrentTenantId();

  const task = await prisma.task.findFirst({
    where: { id: taskId, tenantId, space, deletedAt: null },
    select: { id: true },
  });
  if (!task) throw new NotFoundError("Tarefa não encontrada");

  const performedById = input.performedById ?? opts.userId;
  if (performedById !== opts.userId && !opts.isAdmin) {
    throw new ForbiddenError(
      "Você não tem permissão para lançar horas de outro usuário.",
    );
  }
  await assertExecutorInSpace(performedById, space);

  const start = new Date(input.startedAt);
  const end = new Date(input.endedAt);
  const seconds = Math.floor((end.getTime() - start.getTime()) / 1000);
  if (seconds <= 0) {
    throw new BadRequestError("O fim precisa ser depois do início.");
  }

  const scheduleSnapshot = toScheduleSnapshot(
    await getSchedule(performedById, space),
  );
  const classified = classifyHumanSeconds(start, end, scheduleSnapshot);

  return prisma.$transaction(
    async (tx) => {
      await acquireHumanTimerLock(tx, tenantId, performedById);
      await assertNoHumanOverlap(tx, performedById, tenantId, start, end);

      const updated = await tx.task.update({
        where: { id: taskId },
        data: { trackedSeconds: { increment: seconds } },
        select: { trackedSeconds: true },
      });
      const entry = await tx.taskTimeEntry.create({
        data: {
          tenantId,
          space,
          taskId,
          executor: "HUMAN",
          origin: "MANUAL",
          performedById,
          seconds,
          startedAt: start,
          endedAt: end,
          note: input.justification,
          regularSeconds: classified.regularSeconds,
          overtimeSeconds: classified.overtimeSeconds,
          scheduleSnapshot:
            scheduleSnapshot as unknown as Prisma.InputJsonValue,
          createdById: opts.userId,
        },
        select: { id: true },
      });

      return {
        entryId: entry.id,
        seconds,
        regularSeconds: classified.regularSeconds,
        overtimeSeconds: classified.overtimeSeconds,
        trackedSeconds: updated.trackedSeconds,
      };
    },
    { timeout: 15_000 },
  );
}

/**
 * Corrige uma entrada de tempo (TaskTimeEntry): aplica novo intervalo e
 * ajusta o total da tarefa pelo delta, na mesma transação. Exige motivo
 * (`editReason`).
 *
 * Dono da correção (Fase 8.6): `performedById` (quem EXECUTOU) — não
 * `createdById` (quem registrou, que pode ter sido um gestor lançando pra
 * outra pessoa). Histórico anterior à Fase 8.6 não tem `performedById`; cai
 * no fallback `createdById`, preservando o comportamento de antes pra essas
 * linhas. Admin continua podendo corrigir qualquer uma.
 *
 * Para HUMAN: reclassifica regular/overtime com o `scheduleSnapshot`
 * PERSISTIDO na própria entrada (nunca a WorkSchedule atual — ver nota no
 * schema). Sem snapshot (legado pré-Fase-8.5/8.6), mantém
 * `regularSeconds`/`overtimeSeconds` null — não inventa classificação
 * histórica. Também reverifica sobreposição (excluindo a própria entrada) —
 * mesmo lock/checagem do lançamento novo.
 */
export async function updateTimeEntry(
  entryId: string,
  input: { startedAt: string; endedAt: string; reason: string },
  opts: { userId: string; isAdmin: boolean },
): Promise<void> {
  const space = await getActiveSpaceId();
  const tenantId = await getCurrentTenantId();
  const entry = await prisma.taskTimeEntry.findFirst({
    where: { id: entryId, tenantId, space },
  });
  if (!entry) throw new NotFoundError("Sessão não encontrada");

  const owner = entry.performedById ?? entry.createdById;
  if (!opts.isAdmin && owner !== opts.userId) {
    throw new ForbiddenError("Você só pode corrigir as suas próprias sessões.");
  }

  const start = new Date(input.startedAt);
  const end = new Date(input.endedAt);
  const seconds = Math.floor((end.getTime() - start.getTime()) / 1000);
  if (seconds <= 0) throw new BadRequestError("Intervalo inválido.");
  const delta = seconds - entry.seconds;

  let regularSeconds = entry.regularSeconds;
  let overtimeSeconds = entry.overtimeSeconds;
  if (
    entry.executor === "HUMAN" &&
    isScheduleSnapshot(entry.scheduleSnapshot)
  ) {
    const classified = classifyHumanSeconds(start, end, entry.scheduleSnapshot);
    regularSeconds = classified.regularSeconds;
    overtimeSeconds = classified.overtimeSeconds;
  }
  // HUMAN sem snapshot (legado): regularSeconds/overtimeSeconds ficam como já
  // estavam (null, na prática) — não inventa classificação do passado.

  await prisma.$transaction(
    async (tx) => {
      if (entry.executor === "HUMAN" && entry.performedById) {
        await acquireHumanTimerLock(tx, tenantId, entry.performedById);
        await assertNoHumanOverlap(
          tx,
          entry.performedById,
          tenantId,
          start,
          end,
          entry.id,
        );
      }

      // Sessão num fechamento FINALIZED/INVOICED é fato congelado.
      await assertTimeEntryNotFrozen(tx, { tenantId, entryId });

      await tx.taskTimeEntry.update({
        where: { id: entryId },
        data: {
          startedAt: start,
          endedAt: end,
          seconds,
          regularSeconds,
          overtimeSeconds,
          editReason: input.reason,
          editedAt: new Date(),
          editedById: opts.userId,
        },
      });
      await tx.task.update({
        where: { id: entry.taskId },
        data: { trackedSeconds: { increment: delta } },
      });
    },
    { timeout: 15_000 },
  );
}

// ============================================================================
// Cronômetro — sessão ativa persistida (Fase 8.2)
//
// Start grava TaskActiveSession com o relógio do SERVIDOR; Stop lê essa
// sessão, também com o relógio do servidor, calcula a duração, grava a
// TaskTimeEntry (fato histórico) e apaga a sessão ativa — tudo numa única
// transação. O browser nunca informa startedAt/duração pro fluxo normal;
// `addTrackedSeconds`/`updateTimeEntry` acima continuam existindo pro
// lançamento manual/legado (correção de sessão, ajuste de ponto).
// ============================================================================

type ActiveSessionRow = {
  id: string;
  tenantId: string;
  space: string;
  taskId: string;
  userId: string;
  executor: TimeExecutor;
  startedAt: Date;
  scheduleSnapshot: Prisma.JsonValue | null;
};

/**
 * Classificação hora normal × hora extra (Fase 8.5) pra uma sessão HUMAN
 * sendo encerrada. Usa o `scheduleSnapshot` gravado no Start (fotografia da
 * jornada NAQUELE momento — nunca a WorkSchedule atual, senão editar o
 * horário no meio do dia reescreveria a sessão em andamento).
 *
 * Fallback transitório: sessão HUMAN iniciada ANTES desta migration não tem
 * snapshot (`null`) — nesse caso, e só nesse caso, usa a WorkSchedule ATUAL
 * do espaço da sessão (`getSchedule`, mesma resolução/default já usada em
 * toda a aplicação). É uma leitura fora da transação corrente (WorkSchedule
 * é uma configuração de baixa frequência de mudança, não faz parte da
 * consistência de escrita desta transação) — aceitável por ser só um
 * fallback de transição, que deixa de ocorrer assim que a última sessão
 * pré-Fase-8.5 for encerrada.
 */
async function resolveScheduleSnapshotForClassification(
  session: Pick<ActiveSessionRow, "userId" | "space" | "scheduleSnapshot">,
): Promise<ScheduleSnapshot> {
  if (isScheduleSnapshot(session.scheduleSnapshot)) {
    return session.scheduleSnapshot;
  }
  const schedule = await getSchedule(session.userId, session.space as SpaceId);
  return toScheduleSnapshot(schedule);
}

/**
 * Fecha uma sessão ativa: calcula segundos pelo relógio do servidor, cria a
 * TaskTimeEntry (só se > 0s — Stop imediato após Start não deixa lixo na
 * Jornada), incrementa Task.trackedSeconds e apaga a sessão ativa. Chamada
 * dentro de uma transação já aberta (Stop direto, ou preempção de HUMAN no
 * Start) — nunca abre a sua própria. Sessões HUMAN também são classificadas
 * em regular/overtime antes de gravar a TaskTimeEntry (Fase 8.5); AI/SYSTEM/
 * MONITORING ficam com `regularSeconds`/`overtimeSeconds` null (não fazem
 * sentido pra jornada humana).
 */
async function closeActiveSessionTx(
  tx: Prisma.TransactionClient,
  session: ActiveSessionRow,
  endedAt: Date,
  options: { autoStopped?: boolean } = {},
): Promise<{ taskId: string; seconds: number; trackedSeconds: number }> {
  const seconds = Math.max(
    0,
    Math.floor((endedAt.getTime() - session.startedAt.getTime()) / 1000),
  );

  await tx.taskActiveSession.delete({ where: { id: session.id } });

  if (seconds <= 0) {
    const current = await tx.task.findUniqueOrThrow({
      where: { id: session.taskId },
      select: { trackedSeconds: true },
    });
    return {
      taskId: session.taskId,
      seconds: 0,
      trackedSeconds: current.trackedSeconds,
    };
  }

  let regularSeconds: number | null = null;
  let overtimeSeconds: number | null = null;
  // Persistida na PRÓPRIA TaskTimeEntry (Fase 8.6) — não só derivada aqui —
  // pra uma correção futura (updateTimeEntry) poder reclassificar sem
  // depender da WorkSchedule vigente naquele momento futuro.
  let scheduleSnapshotForEntry: ScheduleSnapshot | null = null;
  if (session.executor === "HUMAN") {
    scheduleSnapshotForEntry =
      await resolveScheduleSnapshotForClassification(session);
    const classified = classifyHumanSeconds(
      session.startedAt,
      endedAt,
      scheduleSnapshotForEntry,
    );
    regularSeconds = classified.regularSeconds;
    overtimeSeconds = classified.overtimeSeconds;
  }

  const updated = await tx.task.update({
    where: { id: session.taskId },
    data: { trackedSeconds: { increment: seconds } },
    select: { trackedSeconds: true },
  });
  await tx.taskTimeEntry.create({
    data: {
      tenantId: session.tenantId,
      space: session.space,
      taskId: session.taskId,
      executor: session.executor,
      origin: "TIMER",
      // Quem EXECUTOU: só faz sentido pra HUMAN (Start/Stop é sempre da
      // própria sessão autenticada — ver ownership check em
      // stopTimerSession). AI/SYSTEM/MONITORING ficam null: userId ali marca
      // só "quem mandou rastrear", não um executor humano.
      performedById: session.executor === "HUMAN" ? session.userId : null,
      seconds,
      startedAt: session.startedAt,
      endedAt,
      autoStopped: options.autoStopped ?? false,
      createdById: session.userId,
      regularSeconds,
      overtimeSeconds,
      scheduleSnapshot: scheduleSnapshotForEntry
        ? (scheduleSnapshotForEntry as unknown as Prisma.InputJsonValue)
        : Prisma.JsonNull,
    },
  });

  return {
    taskId: session.taskId,
    seconds,
    trackedSeconds: updated.trackedSeconds,
  };
}

/**
 * Fecha a sessão ativa de `taskId` (se houver) como efeito colateral de uma
 * CONCLUSÃO de tarefa — chamada por `updateTask`/`moveTask` exatamente no
 * instante em que `completedAt` está sendo carimbado agora (`isDone &&
 * !wasDone`), dentro da MESMA transação da mudança de status: ou as duas
 * persistem juntas, ou nenhuma (nunca fica concluída com cronômetro órfão).
 *
 * Também reaproveitada por `cancelMeeting` (lib/reunioes/repository.ts) pelo
 * mesmo motivo: cancelar a reunião marca a Task-âncora como CANCELLED e
 * precisa fechar um timer eventualmente ainda ativo nela, preservando o
 * tempo já rodado — dentro da transação/lock da própria reunião (não é uma
 * "conclusão" no sentido do Kanban, mas a garantia exigida é idêntica:
 * nunca terminar com cronômetro órfão).
 *
 * Mesma proteção de corrida de `stopTimerSession`: sessão HUMAN adquire o
 * lock por (tenant, usuário) e relê pelo `id` original antes de fechar —
 * outra chamada (Stop manual do usuário, o sweep de auto-pausa, ou uma 2ª
 * tentativa concorrente de concluir que perdeu a corrida pro
 * `acquireTaskStatusLock`) pode tê-la fechado enquanto esta esperava o lock.
 * AI/SYSTEM/MONITORING não têm dono a serializar (mesmo critério do Stop
 * normal) — fecha direto.
 */
export async function closeActiveSessionOnConclusion(
  tx: Prisma.TransactionClient,
  taskId: string,
): Promise<void> {
  const initial = await tx.taskActiveSession.findUnique({ where: { taskId } });
  if (!initial) return;

  let session = initial;
  if (initial.executor === "HUMAN") {
    await acquireHumanTimerLock(tx, initial.tenantId, initial.userId);
    const fresh = await tx.taskActiveSession.findUnique({
      where: { id: initial.id },
    });
    if (!fresh) return;
    session = fresh;
  }

  await closeActiveSessionTx(tx, session, new Date());
}

export interface StartTimerResult {
  taskId: string;
  executor: Executor;
  startedAt: string;
  baseSeconds: number;
  /** Preenchido quando iniciar este HUMAN preemptou outra sessão HUMAN do
   *  mesmo usuário em outra tarefa (regra: só 1 HUMAN ativo por usuário). */
  preempted: { taskId: string; trackedSeconds: number; seconds: number } | null;
}

/**
 * Lock consultivo do Postgres por (tenant, usuário) — mesmo padrão de
 * `withProposalInvoiceLock` em `lib/propostas/repository.ts`
 * (`pg_advisory_xact_lock(hashtext(...)::bigint)`). Dura só a transação
 * corrente (libera sozinho no commit/rollback), sem coluna nova. Namespace
 * ("human-timer:") evita colisão com o domínio de lock de propostas, que
 * hasheia só o `proposalId` cru.
 *
 * Chave é tenant+usuário (nunca task/space): a exclusividade HUMAN é por
 * usuário em TODAS as tarefas/espaços dele, então duas requisições Start
 * HUMAN concorrentes do mesmo usuário em tarefas diferentes — inclusive em
 * espaços diferentes — precisam serializar aqui pra uma enxergar a sessão
 * que a outra acabou de criar/fechar. Colisão de hash entre usuários
 * diferentes só serializa sem necessidade (aceitável); nunca lock global.
 */
async function acquireHumanTimerLock(
  tx: Prisma.TransactionClient,
  tenantId: string,
  userId: string,
): Promise<void> {
  const key = `human-timer:${tenantId}:${userId}`;
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${key})::bigint)`;
}

/**
 * Inicia (ou reencontra) a sessão ativa de `taskId`. `startedAt` é sempre
 * `new Date()` do servidor — nunca aceita o relógio do client. Idempotente:
 * se já existe QUALQUER sessão ativa nesta tarefa (mesmo de outro executor),
 * devolve ela sem alterar nada (mesma regra do timer anterior: 1 sessão ativa
 * por TAREFA, não por executor).
 *
 * Regra HUMAN: no máximo 1 sessão HUMAN ativa por usuário — se este Start é
 * HUMAN e o usuário já tem outra sessão HUMAN ativa em OUTRA tarefa (mesmo
 * espaço ou não), ela é fechada (mesmo fluxo do Stop) antes de abrir a nova,
 * dentro da mesma transação. Antes da checagem, adquire o lock consultivo
 * por (tenant, usuário) — sem ele, duas requisições HUMAN concorrentes em
 * tarefas diferentes poderiam rodar a consulta "tenho outra sessão HUMAN?"
 * em paralelo, nenhuma vendo a da outra, e as duas criarem sessão: exatamente
 * a sobreposição que esta regra existe pra evitar. AI/SYSTEM/MONITORING nunca
 * adquirem o lock nem preemptam nada — continuam livres pra rodar em paralelo.
 */
export async function startTimerSession(
  taskId: string,
  userId: string,
  executor: Executor = "HUMAN",
  spaceOverride?: SpaceId,
): Promise<StartTimerResult> {
  const space = spaceOverride ?? (await getActiveSpaceId());
  const tenantId = await getCurrentTenantId();

  const task = await prisma.task.findFirst({
    where: { id: taskId, tenantId, space, deletedAt: null },
    select: {
      id: true,
      trackedSeconds: true,
      status: true,
      startedAt: true,
      ticketId: true,
    },
  });
  if (!task) throw new NotFoundError("Tarefa não encontrada");

  // Fotografia da jornada efetiva ANTES de abrir a transação (Fase 8.5) — só
  // pra HUMAN. Gravada na sessão ativa pra o Stop nunca depender da
  // WorkSchedule vigente naquele momento: se o horário for editado enquanto
  // o timer roda, a sessão já iniciada continua classificada pela jornada de
  // quando começou.
  const scheduleSnapshot =
    executor === "HUMAN"
      ? toScheduleSnapshot(await getSchedule(userId, space))
      : null;

  return prisma.$transaction(
    async (tx) => {
      if (executor === "HUMAN") {
        await acquireHumanTimerLock(tx, tenantId, userId);
      }

      // Iniciar cronômetro é começar a produzir hora faturável. Se o chamado
      // que originou esta Task ainda não liberou a execução, não começa —
      // por qualquer executor, inclusive IA/automação.
      await assertTicketExecutionAllowed(tx, taskId);

      const existing = await tx.taskActiveSession.findUnique({
        where: { taskId },
      });
      if (existing) {
        return {
          taskId,
          executor: existing.executor,
          startedAt: existing.startedAt.toISOString(),
          baseSeconds: task.trackedSeconds,
          preempted: null,
        };
      }

      let preempted: StartTimerResult["preempted"] = null;
      if (executor === "HUMAN") {
        const other = await tx.taskActiveSession.findFirst({
          where: { userId, executor: "HUMAN", taskId: { not: taskId } },
        });
        if (other) {
          const closed = await closeActiveSessionTx(tx, other, new Date());
          preempted = closed;
        }
      }

      const startedAt = new Date();
      await tx.taskActiveSession.create({
        data: {
          tenantId,
          space,
          taskId,
          userId,
          executor,
          startedAt,
          scheduleSnapshot: scheduleSnapshot
            ? (scheduleSnapshot as unknown as Prisma.InputJsonValue)
            : Prisma.JsonNull,
        },
      });

      // Play HUMAN = início do atendimento: tarefa → Em Andamento; chamado
      // vinculado OPEN/IN_QUEUE → Em atendimento. IA/sistema não promovem.
      if (executor === "HUMAN") {
        await promoteStatusesOnHumanTimerStart(tx, {
          task,
          tenantId,
          space,
          at: startedAt,
        });
      }

      return {
        taskId,
        executor,
        startedAt: startedAt.toISOString(),
        baseSeconds: task.trackedSeconds,
        preempted,
      };
    },
    { timeout: 15_000 },
  );
}

/**
 * Play HUMAN: promove a Task para IN_PROGRESS (se ainda não estiver
 * concluída/cancelada) e o Ticket vinculado de OPEN/IN_QUEUE para
 * IN_PROGRESS. Idempotente — sessão já existente retorna antes desta chamada.
 */
async function promoteStatusesOnHumanTimerStart(
  tx: Prisma.TransactionClient,
  args: {
    task: {
      id: string;
      status: string;
      startedAt: Date | null;
      ticketId: string | null;
    };
    tenantId: string;
    space: SpaceId;
    at: Date;
  },
): Promise<void> {
  const { task, tenantId, space, at } = args;
  const terminal = task.status === "DONE" || task.status === "CANCELLED";
  if (!terminal && task.status !== "IN_PROGRESS") {
    await tx.task.update({
      where: { id: task.id },
      data: {
        status: "IN_PROGRESS",
        ...(task.startedAt ? {} : { startedAt: at }),
      },
    });
  }

  if (!task.ticketId) return;
  await tx.ticket.updateMany({
    where: {
      id: task.ticketId,
      tenantId,
      space,
      deletedAt: null,
      status: { in: [...TICKET_STATUSES_BEFORE_ATTENDANCE] },
    },
    data: { status: "IN_PROGRESS" },
  });
}

export interface StopTimerResult {
  taskId: string;
  stopped: boolean;
  seconds: number;
  trackedSeconds: number;
}

/**
 * Para a sessão ativa de `taskId` (se existir) usando o relógio do servidor.
 * Idempotente: se não há sessão ativa (já parada por outra chamada, aba ou
 * dispositivo), devolve `stopped: false` com o total atual, sem lançar erro
 * nem duplicar segundos.
 *
 * Posse — só pra HUMAN: `session.userId` (quem iniciou) precisa ser o MESMO
 * `userId` autenticado chamando o Stop, senão `ForbiddenError`. É o tempo de
 * trabalho da própria pessoa; usuário A não pode encerrar o cronômetro de
 * usuário B por esta rota. Não existe bypass de admin aqui de propósito —
 * ajuste administrativo/manual de horas de terceiros é um fluxo separado
 * (fora desta fase), não este Stop normal.
 *
 * AI/SYSTEM/MONITORING ficam FORA dessa checagem — `userId` ali marca só
 * "quem mandou rastrear", não "quem está executando" (é a IA/sistema quem
 * está); qualquer colaborador do espaço já podia parar essas sessões antes
 * desta fase (ex.: perceber que a automação terminou e encerrar por outra
 * pessoa que não a que iniciou), e não há razão técnica pra restringir isso
 * agora — comportamento preservado deliberadamente.
 */
export async function stopTimerSession(
  taskId: string,
  userId: string,
  spaceOverride?: SpaceId,
): Promise<StopTimerResult> {
  const space = spaceOverride ?? (await getActiveSpaceId());
  const tenantId = await getCurrentTenantId();

  const task = await prisma.task.findFirst({
    where: { id: taskId, tenantId, space, deletedAt: null },
    select: { id: true, trackedSeconds: true },
  });
  if (!task) throw new NotFoundError("Tarefa não encontrada");

  return prisma.$transaction(
    async (tx) => {
      const initialSession = await tx.taskActiveSession.findUnique({
        where: { taskId },
      });
      if (!initialSession) {
        return {
          taskId,
          stopped: false,
          seconds: 0,
          trackedSeconds: task.trackedSeconds,
        };
      }

      if (
        initialSession.executor === "HUMAN" &&
        initialSession.userId !== userId
      ) {
        throw new ForbiddenError(
          "Você só pode parar o seu próprio cronômetro.",
        );
      }

      let session = initialSession;
      if (initialSession.executor === "HUMAN") {
        await acquireHumanTimerLock(
          tx,
          initialSession.tenantId,
          initialSession.userId,
        );
        // O sweep (ou outro Stop) pode ter encerrado a sessão enquanto este Stop
        // aguardava o lock. Releia pelo ID original: uma sessão nova da mesma
        // tarefa não pode ser encerrada por uma requisição destinada à anterior.
        const fresh = await tx.taskActiveSession.findUnique({
          where: { id: initialSession.id },
        });
        if (!fresh) {
          const current = await tx.task.findUniqueOrThrow({
            where: { id: taskId },
            select: { trackedSeconds: true },
          });
          return {
            taskId,
            stopped: false,
            seconds: 0,
            trackedSeconds: current.trackedSeconds,
          };
        }
        session = fresh;
      }

      const closed = await closeActiveSessionTx(tx, session, new Date());
      return { ...closed, stopped: true };
    },
    { timeout: 15_000 },
  );
}

/**
 * Sessões ativas do espaço atual (tenant+space) — dock e recuperação.
 *
 * Inclui HUMAN de qualquer colaborador e AI/SYSTEM/MONITORING disparados por
 * qualquer um: o painel precisa ver o que está rodando na LeadForge, não só
 * o timer da própria sessão. Parar HUMAN de terceiros continua proibido em
 * `stopTimerSession`; AI/SYSTEM/MONITORING qualquer um do espaço já podia
 * (e pode) encerrar.
 *
 * `owner`: também traz as sessões DESTE usuário em outros espaços que ele
 * ainda acessa. Trocar de espaço não para o cronômetro no servidor; sem isso
 * ele sumia do dock e parecia desligado, sem como pausar de onde se estava.
 */
export async function listActiveSessions(
  spaceOverride?: SpaceId,
  owner?: { ownerUserId: string; ownerSpaces: SpaceId[] },
): Promise<ActiveTimerSessionDTO[]> {
  const space = spaceOverride ?? (await getActiveSpaceId());
  const tenantId = await getCurrentTenantId();

  const sessions = await prisma.taskActiveSession.findMany({
    where: owner
      ? {
          tenantId,
          OR: [
            { space },
            { userId: owner.ownerUserId, space: { in: owner.ownerSpaces } },
          ],
        }
      : { tenantId, space },
    include: { task: { select: { title: true, trackedSeconds: true } } },
    orderBy: { startedAt: "asc" },
  });

  const userIds = [...new Set(sessions.map((s) => s.userId))];
  const users = userIds.length
    ? await prisma.user.findMany({
        where: { id: { in: userIds } },
        select: { id: true, name: true },
      })
    : [];
  const nameById = new Map(users.map((u) => [u.id, u.name]));

  return sessions.map((s) => ({
    taskId: s.taskId,
    taskTitle: s.task.title,
    executor: s.executor,
    startedAt: s.startedAt.toISOString(),
    baseSeconds: s.task.trackedSeconds,
    userId: s.userId,
    userName: nameById.get(s.userId) ?? "Usuário",
    space: s.space as SpaceId,
  }));
}

/**
 * Espaço da sessão ativa da tarefa quando ela é DESTE usuário e o espaço
 * ainda está liberado para ele; senão `null` (Stop segue no espaço ativo).
 * Permite pausar de qualquer espaço o próprio cronômetro listado pelo dock.
 */
export async function ownTimerSessionSpace(
  taskId: string,
  userId: string,
  allowedSpaces: SpaceId[],
): Promise<SpaceId | null> {
  const tenantId = await getCurrentTenantId();
  const session = await prisma.taskActiveSession.findFirst({
    where: { taskId, tenantId, userId, space: { in: allowedSpaces } },
    select: { space: true },
  });
  return (session?.space as SpaceId | undefined) ?? null;
}

interface AutoStopBoundary {
  at: Date;
  reason: "break" | "shift-end";
}

/**
 * Primeiro instante (break ou fim de expediente) que a sessão cruzou entre
 * `startedAt` e `now`, respeitando timezone/múltiplos dias (mesma técnica de
 * `classifyHumanSeconds`) — nunca "agora" (o scheduler pode rodar minutos
 * depois do instante de verdade; contar até "agora" incluiria pedaço do
 * intervalo/pós-expediente como trabalhado). `autoPause`/`autoCloseAtEnd`
 * desligados excluem o respectivo tipo de boundary da busca — nunca os dois
 * juntos por padrão, cada flag é independente.
 */
function findEarliestAutoStopInstant(
  startedAt: Date,
  now: Date,
  snapshot: ScheduleSnapshot,
  autoPause: boolean,
  autoCloseAtEnd: boolean,
): AutoStopBoundary | null {
  if (!autoPause && !autoCloseAtEnd) return null;
  if (now <= startedAt) return null;

  const workEndMin = hmToMinutes(snapshot.workEnd);
  const candidates: AutoStopBoundary[] = [];

  for (const day of localDaysInRange(startedAt, now, snapshot.timezone)) {
    if (!snapshot.workDays.includes(day.weekday)) continue;

    if (autoCloseAtEnd && Number.isFinite(workEndMin)) {
      const at = zonedTimeToUtc(
        day.year,
        day.month,
        day.day,
        workEndMin,
        snapshot.timezone,
      );
      if (at > startedAt && at <= now) {
        candidates.push({ at, reason: "shift-end" });
      }
    }

    if (autoPause) {
      for (const b of snapshot.breaks) {
        const bs = hmToMinutes(b.start);
        if (!Number.isFinite(bs)) continue;
        const at = zonedTimeToUtc(
          day.year,
          day.month,
          day.day,
          bs,
          snapshot.timezone,
        );
        if (at > startedAt && at <= now) {
          candidates.push({ at, reason: "break" });
        }
      }
    }
  }

  if (candidates.length === 0) return null;
  return candidates.reduce((earliest, c) =>
    c.at < earliest.at ? c : earliest,
  );
}

export interface TimerAutoPauseResult {
  checked: number;
  paused: number;
  closedAtShiftEnd: number;
  skipped: number;
  errors: string[];
}

/**
 * Varredura do cronômetro de Tarefas — encerra automaticamente sessões HUMAN
 * ativas que já cruzaram um break (`autoPause`) ou o fim do expediente
 * (`autoCloseAtEnd`) da WorkSchedule ATUAL do usuário (nunca a fotografada no
 * Start: o toggle e a grade valem o AGORA — se o usuário desligar autoPause
 * ou editar o intervalo no meio do dia, a varredura seguinte já respeita
 * isso). A classificação regular/overtime da TaskTimeEntry resultante
 * continua vindo do `scheduleSnapshot` do Start, via `closeActiveSessionTx`
 * (intocado) — só o instante em que a sessão é fechada muda aqui.
 *
 * NUNCA inicia nem retoma cronômetro — só fecha o que já estava rodando.
 * Sem sessão ativa, não há o que fazer: nenhuma `TaskTimeEntry` nasce do
 * nada, nenhum "ponto eletrônico" às 08:00. Fecha exatamente no instante do
 * break/fim de expediente cruzado (nunca no instante em que o scheduler
 * rodou), então o intervalo/pós-expediente nunca é contado como trabalhado.
 * Se o usuário iniciar manualmente outra tarefa depois, o Start normal
 * (`startTimerSession`) cuida disso — o período fora da jornada é
 * classificado overtime pelo `classifyHumanSeconds` de sempre, sem nenhuma
 * regra nova aqui.
 *
 * Idempotente: revalida a sessão DENTRO da transação antes de fechar — rodar
 * o scheduler duas vezes, ou o usuário ter parado manualmente entre a
 * leitura e o fechamento, é um no-op silencioso na 2ª tentativa (mesma
 * sessão já não existe mais, `closeActiveSessionTx` nunca roda de novo).
 * AI/SYSTEM/MONITORING nunca entram aqui (mesma regra do resto do módulo —
 * este cronômetro não é jornada/ponto delas).
 */
export async function runTimerAutoPauseSweep(
  now: Date = new Date(),
): Promise<TimerAutoPauseResult> {
  const result: TimerAutoPauseResult = {
    checked: 0,
    paused: 0,
    closedAtShiftEnd: 0,
    skipped: 0,
    errors: [],
  };

  const sessions = await prisma.taskActiveSession.findMany({
    where: { executor: "HUMAN" },
  });

  for (const session of sessions) {
    result.checked++;
    try {
      const schedule = await getSchedule(
        session.userId,
        session.space as SpaceId,
      );
      if (!schedule.autoPause && !schedule.autoCloseAtEnd) {
        result.skipped++;
        continue;
      }

      const snapshot = toScheduleSnapshot(schedule);
      const stop = findEarliestAutoStopInstant(
        session.startedAt,
        now,
        snapshot,
        schedule.autoPause,
        schedule.autoCloseAtEnd,
      );
      if (!stop) {
        result.skipped++;
        continue;
      }

      const closed = await prisma.$transaction(
        async (tx) => {
          await acquireHumanTimerLock(tx, session.tenantId, session.userId);
          const fresh = await tx.taskActiveSession.findUnique({
            where: { id: session.id },
          });
          if (!fresh) return null;
          return closeActiveSessionTx(tx, fresh, stop.at, {
            autoStopped: stop.reason === "shift-end",
          });
        },
        { timeout: 15_000 },
      );

      if (!closed) {
        result.skipped++;
      } else if (stop.reason === "break") {
        result.paused++;
      } else {
        result.closedAtShiftEnd++;
      }
    } catch (err) {
      result.errors.push(
        `sessão ${session.id} (task ${session.taskId}): ${err instanceof Error ? err.message : String(err)}`,
      );
      await logWarn({
        scope: "tarefas",
        action: "timer-auto-pause",
        message:
          "Falha ao auto-pausar/encerrar um cronômetro — os demais continuam.",
        space: session.space,
        userId: session.userId,
        error: err,
      });
    }
  }

  return result;
}

export async function softDeleteTask(id: string): Promise<void> {
  const existing = await getTask(id);
  if (!existing) throw new NotFoundError("Tarefa não encontrada");

  // MyFamily (Integridade da Execução de Task): tarefa concluída é histórico
  // de execução — alimenta Jornada, ProjectPlan, relatórios e prestação de
  // contas/cobrança PJ. Excluir apagaria esse histórico do fluxo normal, sem
  // mecanismo de correção/reabertura nesta entrega. Mesma regra/mensagem de
  // updateTask/moveTask (só leitura após concluída) — outros Spaces
  // preservam o delete normal, inclusive de tarefas concluídas.
  const space = await getActiveSpace();
  if (
    space.id === "myfamily" &&
    space.board.doneStatuses.includes(existing.status)
  ) {
    throw new ConflictError(
      "Tarefa concluída é histórico de execução e não pode ser excluída.",
    );
  }

  if (existing.projectPlanId && !existing.ticketId) {
    const tenantId = await getCurrentTenantId();
    const projectPlanId = existing.projectPlanId;
    await prisma.$transaction(async (tx) => {
      await tx.task.update({
        where: { id },
        data: { deletedAt: new Date() },
      });
      await bumpPlanningRevision(tx, tenantId, projectPlanId);
    });
    return;
  }

  await prisma.task.update({
    where: { id },
    data: { deletedAt: new Date() },
  });
}
