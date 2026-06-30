/**
 * Repositório do módulo de Tarefas/Kanban — PostgreSQL (Prisma).
 * Board agrupado por status, CRUD, soft delete e reordenação (drag-and-drop).
 */

import { prisma } from "@/lib/prisma";
import type { Task, Prisma, TimeExecutor } from "@prisma/client";
import { NotFoundError, ForbiddenError } from "@/lib/api";
import { getActiveSpace, getActiveSpaceId } from "@/lib/spaces/server";
import {
  type ChecklistItem,
  type TaskBoard,
  type TaskDTO,
  type TaskListFilters,
} from "./types";
import type { TaskCreateInput, TaskUpdateInput } from "./validation";

const TENANT_ID = "leadforge";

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
    clientName: t.client?.companyName ?? null,
    assigneeName: t.assignee?.name ?? null,
  };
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

/** Board do espaço ativo — apenas as colunas configuradas, ordenadas. */
export async function getBoard(
  filters: TaskListFilters = {},
): Promise<TaskBoard> {
  const space = await getActiveSpace();

  const where: Prisma.TaskWhereInput = {
    tenantId: TENANT_ID,
    space: space.id,
    deletedAt: null,
  };
  if (filters.clientId) where.clientId = filters.clientId;
  if (filters.priority) where.priority = filters.priority;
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
  for (const row of rows) board[row.status]?.push(toTaskDTO(row));
  return board;
}

export async function getTask(id: string): Promise<TaskDTO | null> {
  const space = await getActiveSpaceId();
  const t = await prisma.task.findFirst({
    where: { id, tenantId: TENANT_ID, space, deletedAt: null },
    include: includeClient,
  });
  return t ? toTaskDTO(t) : null;
}

export async function createTask(
  input: TaskCreateInput,
  userId?: string,
): Promise<TaskDTO> {
  const space = await getActiveSpace();
  const status = input.status ?? space.board.defaultStatus;
  // Nova tarefa entra no fim da coluna (dentro do espaço).
  const count = await prisma.task.count({
    where: { tenantId: TENANT_ID, space: space.id, status, deletedAt: null },
  });

  const t = await prisma.task.create({
    data: {
      ...(toPrismaData(input) as Prisma.TaskUncheckedCreateInput),
      tenantId: TENANT_ID,
      space: space.id,
      status,
      position: count,
      createdById: userId ?? null,
    },
    include: includeClient,
  });
  return toTaskDTO(t);
}

export async function updateTask(
  id: string,
  input: TaskUpdateInput,
): Promise<TaskDTO> {
  const existing = await getTask(id);
  if (!existing) throw new NotFoundError("Tarefa não encontrada");

  const t = await prisma.task.update({
    where: { id },
    data: toPrismaData(input) as Prisma.TaskUncheckedUpdateInput,
    include: includeClient,
  });
  return toTaskDTO(t);
}

/** Move o card para `status` no índice `position` e renumera a coluna destino. */
export async function moveTask(
  id: string,
  status: TaskDTO["status"],
  position: number,
): Promise<void> {
  const space = await getActiveSpaceId();
  const moved = await prisma.task.findFirst({
    where: { id, tenantId: TENANT_ID, space, deletedAt: null },
  });
  if (!moved) throw new NotFoundError("Tarefa não encontrada");

  const others = await prisma.task.findMany({
    where: { tenantId: TENANT_ID, space, status, deletedAt: null, NOT: { id } },
    orderBy: { position: "asc" },
    select: { id: true },
  });

  const ordered = others.map((o) => o.id);
  const idx = Math.min(Math.max(0, position), ordered.length);
  ordered.splice(idx, 0, id);

  await prisma.$transaction([
    prisma.task.update({ where: { id }, data: { status } }),
    ...ordered.map((taskId, i) =>
      prisma.task.update({ where: { id: taskId }, data: { position: i } }),
    ),
  ]);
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
  const exists = await prisma.task.findFirst({
    where: { id, tenantId: TENANT_ID, space, deletedAt: null },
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
        tenantId: TENANT_ID,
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
  const entry = await prisma.taskTimeEntry.findFirst({
    where: { id: entryId, tenantId: TENANT_ID, space },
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

export async function softDeleteTask(id: string): Promise<void> {
  const existing = await getTask(id);
  if (!existing) throw new NotFoundError("Tarefa não encontrada");

  await prisma.task.update({
    where: { id },
    data: { deletedAt: new Date() },
  });
}
