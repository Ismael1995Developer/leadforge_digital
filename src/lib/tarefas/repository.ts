/**
 * Repositório do módulo de Tarefas/Kanban — PostgreSQL (Prisma).
 * Board agrupado por status, CRUD, soft delete e reordenação (drag-and-drop).
 */

import { prisma } from "@/lib/prisma";
import { Prisma } from "@prisma/client";
import type { Task, TimeExecutor } from "@prisma/client";
import { NotFoundError, ForbiddenError } from "@/lib/api";
import { getActiveSpace, getActiveSpaceId } from "@/lib/spaces/server";
import { getSpace } from "@/lib/spaces/config";
import type { SpaceId, SpaceConfig } from "@/lib/spaces/config";
import {
  type ActiveTimerSessionDTO,
  type ChecklistItem,
  type Executor,
  type TaskBoard,
  type TaskDTO,
  type TaskListFilters,
} from "./types";
import type { TaskCreateInput, TaskUpdateInput } from "./validation";
import { addTaskRecurrence } from "./recurrence";
import { getCurrentTenantId } from "@/lib/tenant/context";
import { getSchedule } from "@/lib/usuarios/repository";
import {
  classifyHumanSeconds,
  isScheduleSnapshot,
  toScheduleSnapshot,
  type ScheduleSnapshot,
} from "@/lib/usuarios/classify-hours";

type TaskWithClient = Task & {
  client?: { companyName: string } | null;
  assignee?: { name: string } | null;
};

export function toTaskDTO(t: TaskWithClient): TaskDTO {
  return {
    ...t,
    checklist: Array.isArray(t.checklist)
      ? (t.checklist as unknown as ChecklistItem[])
      : [],
    dueDate: t.dueDate ? t.dueDate.toISOString() : null,
    nextActionAt: t.nextActionAt ? t.nextActionAt.toISOString() : null,
    createdAt: t.createdAt.toISOString(),
    updatedAt: t.updatedAt.toISOString(),
    deletedAt: t.deletedAt ? t.deletedAt.toISOString() : null,
    completedAt: t.completedAt ? t.completedAt.toISOString() : null,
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

/** Converte a entrada validada no shape do Prisma (datas + checklist JSON). */
function toPrismaData(input: TaskCreateInput | TaskUpdateInput) {
  const { dueDate, nextActionAt, checklist, ...rest } = input;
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
 * Ao concluir uma tarefa recorrente, gera a próxima ocorrência (mesmo padrão
 * de `spawnNextOccurrence` do Financeiro — clona os campos de negócio, avança
 * a data pela cadência, volta pro status inicial da coluna). Só roda na
 * transição PARA um status concluído (`completedAt` acabou de ser carimbado)
 * — chamar de novo com a task já concluída não duplica.
 */
async function spawnNextTaskOccurrence(task: Task): Promise<void> {
  if (!task.recurrence) return;
  const space = getSpace(task.space as SpaceId);
  const status = space.board.defaultStatus;
  const nextDue = addTaskRecurrence(
    task.dueDate ?? new Date(),
    task.recurrence,
  );
  const count = await prisma.task.count({
    where: {
      tenantId: task.tenantId,
      space: task.space,
      status,
      deletedAt: null,
    },
  });
  await prisma.task.create({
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
      dueDate: nextDue,
      status,
      position: count,
      createdById: task.createdById,
    },
  });
}

/** Board do espaço ativo — apenas as colunas configuradas, ordenadas. */
export async function getBoard(
  filters: TaskListFilters = {},
): Promise<TaskBoard> {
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

  const rows = await prisma.task.findMany({
    where,
    orderBy: [{ position: "asc" }, { createdAt: "asc" }],
    include: includeClient,
  });

  const board = Object.fromEntries(
    space.board.columns.map((c) => [c.status, [] as TaskDTO[]]),
  ) as TaskBoard;
  // Só agrupa em colunas conhecidas do espaço (status fora do board é ignorado).
  const enriched = await attachContactNames(
    await attachRoleAndDependencyInfo(rows.map(toTaskDTO), space),
  );
  for (const row of enriched) board[row.status]?.push(row);
  return board;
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
  const [enriched] = await attachContactNames(
    await attachRoleAndDependencyInfo([toTaskDTO(t)], getSpace(space)),
  );
  return enriched;
}

/**
 * Resolve o valor de `completedAt` diante de uma transição de status: entrou
 * num status "concluído" do espaço → carimba agora; saiu de um "concluído"
 * para outro status → limpa; sem mudança relevante → não mexe (undefined).
 * Usada por `updateTask` e `moveTask` para manter o campo consistente com o
 * Kanban sem exigir ação manual do usuário.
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

export async function createTask(
  input: TaskCreateInput & Partial<Pick<Task, "contractId" | "proposalId">>,
  userId?: string,
  spaceOverride?: SpaceId,
): Promise<TaskDTO> {
  const space = spaceOverride
    ? getSpace(spaceOverride)
    : await getActiveSpace();
  const tenantId = await getCurrentTenantId();
  const status = input.status ?? space.board.defaultStatus;
  // Nova tarefa entra no fim da coluna (dentro do espaço).
  const count = await prisma.task.count({
    where: { tenantId, space: space.id, status, deletedAt: null },
  });

  const t = await prisma.task.create({
    data: {
      ...(toPrismaData(input) as Prisma.TaskUncheckedCreateInput),
      tenantId,
      space: space.id,
      status,
      position: count,
      createdById: userId ?? null,
      ...(space.board.doneStatuses.includes(status)
        ? { completedAt: new Date() }
        : {}),
    },
    include: includeClient,
  });
  return toTaskDTO(t);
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
  const completedAt = resolveCompletedAt(space, existing.status, input.status);

  const t = await prisma.task.update({
    where: { id },
    data: {
      ...(toPrismaData(input) as Prisma.TaskUncheckedUpdateInput),
      ...(completedAt !== undefined ? { completedAt } : {}),
    },
    include: includeClient,
  });
  await syncFollowUpStatus(id, t.status);
  // completedAt truthy = acabou de entrar num status concluído agora mesmo
  // (resolveCompletedAt só devolve Date novo nessa transição — null/undefined
  // são as outras duas transições, não geram próxima ocorrência).
  if (completedAt) await spawnNextTaskOccurrence(t);
  return toTaskDTO(t);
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
  const completedAt = resolveCompletedAt(space, moved.status, status);

  const others = await prisma.task.findMany({
    where: { tenantId, space: space.id, status, deletedAt: null, NOT: { id } },
    orderBy: { position: "asc" },
    select: { id: true },
  });

  const ordered = others.map((o) => o.id);
  const idx = Math.min(Math.max(0, position), ordered.length);
  ordered.splice(idx, 0, id);

  await prisma.$transaction([
    prisma.task.update({
      where: { id },
      data: {
        status,
        ...(completedAt !== undefined ? { completedAt } : {}),
      },
    }),
    ...ordered.map((taskId, i) =>
      prisma.task.update({ where: { id: taskId }, data: { position: i } }),
    ),
  ]);
  await syncFollowUpStatus(id, status);
  if (completedAt) await spawnNextTaskOccurrence({ ...moved, status });
}

/**
 * Soma `seconds` ao tempo executado da tarefa (atômico via increment) e grava
 * uma sessão detalhada em TaskTimeEntry (executor + intervalo) para a Jornada.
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
        executor: opts.executor ?? "HUMAN",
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

/**
 * Corrige uma sessão de cronômetro (TaskTimeEntry): aplica novo intervalo e
 * ajusta o total da tarefa pelo delta. Exige motivo (registrado em editReason).
 * Escopo: colaborador só edita as próprias sessões; admin, qualquer uma.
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
  if (!opts.isAdmin && entry.createdById !== opts.userId) {
    throw new ForbiddenError("Você só pode corrigir as suas próprias sessões.");
  }

  const start = new Date(input.startedAt);
  const end = new Date(input.endedAt);
  const seconds = Math.floor((end.getTime() - start.getTime()) / 1000);
  if (seconds <= 0) throw new NotFoundError("Intervalo inválido.");
  const delta = seconds - entry.seconds;

  await prisma.$transaction([
    prisma.taskTimeEntry.update({
      where: { id: entryId },
      data: {
        startedAt: start,
        endedAt: end,
        seconds,
        editReason: input.reason,
        editedAt: new Date(),
      },
    }),
    prisma.task.update({
      where: { id: entry.taskId },
      data: { trackedSeconds: { increment: delta } },
    }),
  ]);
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
  if (session.executor === "HUMAN") {
    const snapshot = await resolveScheduleSnapshotForClassification(session);
    const classified = classifyHumanSeconds(
      session.startedAt,
      endedAt,
      snapshot,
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
      seconds,
      startedAt: session.startedAt,
      endedAt,
      createdById: session.userId,
      regularSeconds,
      overtimeSeconds,
    },
  });

  return {
    taskId: session.taskId,
    seconds,
    trackedSeconds: updated.trackedSeconds,
  };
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
    select: { id: true, trackedSeconds: true },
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

  return prisma.$transaction(async (tx) => {
    const session = await tx.taskActiveSession.findUnique({
      where: { taskId },
    });
    if (!session) {
      return {
        taskId,
        stopped: false,
        seconds: 0,
        trackedSeconds: task.trackedSeconds,
      };
    }

    if (session.executor === "HUMAN" && session.userId !== userId) {
      throw new ForbiddenError("Você só pode parar o seu próprio cronômetro.");
    }

    const closed = await closeActiveSessionTx(tx, session, new Date());
    return { ...closed, stopped: true };
  });
}

/**
 * Sessões ativas do usuário no espaço atual — consumida na abertura/reload do
 * painel pra reconstruir o cronômetro visual sem depender de localStorage
 * (fechar a aba ou trocar de dispositivo não perde mais o timer).
 */
export async function listActiveSessions(
  userId: string,
  spaceOverride?: SpaceId,
): Promise<ActiveTimerSessionDTO[]> {
  const space = spaceOverride ?? (await getActiveSpaceId());
  const tenantId = await getCurrentTenantId();

  const sessions = await prisma.taskActiveSession.findMany({
    where: { tenantId, space, userId },
    include: { task: { select: { title: true, trackedSeconds: true } } },
    orderBy: { startedAt: "asc" },
  });

  return sessions.map((s) => ({
    taskId: s.taskId,
    taskTitle: s.task.title,
    executor: s.executor,
    startedAt: s.startedAt.toISOString(),
    baseSeconds: s.task.trackedSeconds,
  }));
}

export async function softDeleteTask(id: string): Promise<void> {
  const existing = await getTask(id);
  if (!existing) throw new NotFoundError("Tarefa não encontrada");

  await prisma.task.update({
    where: { id },
    data: { deletedAt: new Date() },
  });
}
