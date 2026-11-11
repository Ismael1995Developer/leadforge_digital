/**
 * Núcleo de tarefa — Feature-017.4a.
 *
 * Quadro, ler, criar, editar, mover de status e excluir tarefas SEM nenhum
 * efeito da agência (ticket, cliente, projeto, precificação, cronômetro,
 * recorrência, notificação). É o que o cliente SaaS opera no Free (D40);
 * recorrência, cronômetro e projetos ficam fora deste ciclo (D41). O fluxo da
 * agência continua em `lib/tarefas/repository.ts`, intocado.
 *
 * Regras:
 *  - tenant e espaço do escopo; toda leitura e escrita filtra pelos dois;
 *  - status só das colunas do quadro do espaço; `completedAt` ao entrar num
 *    status de concluído e limpo ao sair;
 *  - relações só no mesmo tenant e espaço: responsável (vínculo ativo),
 *    contato e negócio (400 genérico);
 *  - escrita recebe o `tx` do `withQuota` (plano na mesma transação).
 */

import type { Prisma, Priority, TaskStatus } from "@prisma/client";
import { BadRequestError, NotFoundError } from "@backend/lib/api-errors";
import { prisma } from "@backend/lib/prisma";
import { getSpace } from "@backend/lib/spaces/config";
import { getActiveSpaceId } from "@backend/lib/spaces/server";
import { getCurrentTenantId } from "@backend/lib/tenant/context";
import { assertActiveTenantMember } from "@backend/lib/tenant/members";

type Db = Prisma.TransactionClient | typeof prisma;

export interface CoreChecklistItem {
  id: string;
  text: string;
  done: boolean;
}

export interface CoreTaskDTO {
  id: string;
  title: string;
  description: string | null;
  status: TaskStatus;
  priority: Priority;
  dueDate: string | null;
  position: number;
  assigneeId: string | null;
  assigneeName: string | null;
  contactId: string | null;
  dealId: string | null;
  checklist: CoreChecklistItem[];
  completedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

const coreInclude = {
  assignee: { select: { name: true } },
} satisfies Prisma.TaskInclude;

type CoreTaskRow = Prisma.TaskGetPayload<{ include: typeof coreInclude }>;

function checklistOf(value: Prisma.JsonValue | null): CoreChecklistItem[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((v) => {
    if (!v || typeof v !== "object" || Array.isArray(v)) return [];
    const item = v as Record<string, unknown>;
    if (typeof item.id !== "string" || typeof item.text !== "string") return [];
    return [{ id: item.id, text: item.text, done: item.done === true }];
  });
}

function toCoreDTO(t: CoreTaskRow): CoreTaskDTO {
  const iso = (v: Date | null) => (v ? v.toISOString() : null);
  return {
    id: t.id,
    title: t.title,
    description: t.description,
    status: t.status,
    priority: t.priority,
    dueDate: iso(t.dueDate),
    position: t.position,
    assigneeId: t.assigneeId,
    assigneeName: t.assignee?.name ?? null,
    contactId: t.contactId,
    dealId: t.dealId,
    checklist: checklistOf(t.checklist),
    completedAt: iso(t.completedAt),
    createdAt: t.createdAt.toISOString(),
    updatedAt: t.updatedAt.toISOString(),
  };
}

async function scope() {
  const space = await getActiveSpaceId();
  return {
    tenantId: await getCurrentTenantId(),
    space,
    board: getSpace(space).board,
  };
}

const INVALIDO = (campo: string) => new BadRequestError(`${campo} inválido.`);

function assertStatus(
  board: { columns: { status: TaskStatus }[] },
  status: TaskStatus,
) {
  if (!board.columns.some((c) => c.status === status)) throw INVALIDO("Status");
}

async function assertRelations(
  db: Db,
  t: string,
  s: string,
  input: {
    assigneeId?: string | null;
    contactId?: string | null;
    dealId?: string | null;
  },
) {
  await assertActiveTenantMember(db, t, input.assigneeId);
  if (input.contactId) {
    const ok = await db.crmContact.findFirst({
      where: { id: input.contactId, tenantId: t, space: s, deletedAt: null },
      select: { id: true },
    });
    if (!ok) throw INVALIDO("Contato");
  }
  if (input.dealId) {
    const ok = await db.deal.findFirst({
      where: { id: input.dealId, tenantId: t, space: s, deletedAt: null },
      select: { id: true },
    });
    if (!ok) throw INVALIDO("Negócio");
  }
}

// ── Leitura ─────────────────────────────────────────────────────────────────

export interface CoreTaskBoard {
  columns: { status: TaskStatus; label: string; tasks: CoreTaskDTO[] }[];
}

export async function getTaskBoardCore(filters: {
  q?: string;
  assigneeId?: string;
}): Promise<CoreTaskBoard> {
  const { tenantId, space, board } = await scope();
  const tasks = await prisma.task.findMany({
    where: {
      tenantId,
      space,
      deletedAt: null,
      ...(filters.assigneeId ? { assigneeId: filters.assigneeId } : {}),
      ...(filters.q
        ? { title: { contains: filters.q, mode: "insensitive" } }
        : {}),
    },
    orderBy: [{ position: "asc" }, { createdAt: "asc" }],
    include: coreInclude,
    take: 1000,
  });
  return {
    columns: board.columns.map((c) => ({
      status: c.status,
      label: c.label,
      tasks: tasks.filter((t) => t.status === c.status).map(toCoreDTO),
    })),
  };
}

export async function getTaskCore(id: string): Promise<CoreTaskDTO | null> {
  const { tenantId, space } = await scope();
  const t = await prisma.task.findFirst({
    where: { id, tenantId, space, deletedAt: null },
    include: coreInclude,
  });
  return t ? toCoreDTO(t) : null;
}

// ── Escrita (sempre com o `tx` do withQuota) ───────────────────────────────

export interface CoreTaskInput {
  title: string;
  description?: string | null;
  status?: TaskStatus;
  priority?: Priority;
  dueDate?: string | null;
  assigneeId?: string | null;
  contactId?: string | null;
  dealId?: string | null;
  checklist?: CoreChecklistItem[];
}

function completedPatch(
  doneStatuses: TaskStatus[],
  from: TaskStatus | null,
  to: TaskStatus,
): { completedAt?: Date | null } {
  const wasDone = from !== null && doneStatuses.includes(from);
  const isDone = doneStatuses.includes(to);
  if (isDone && !wasDone) return { completedAt: new Date() };
  if (!isDone && wasDone) return { completedAt: null };
  return {};
}

export async function createTaskCore(
  tx: Db,
  input: CoreTaskInput,
): Promise<CoreTaskDTO> {
  const { tenantId, space, board } = await scope();
  const status = input.status ?? board.defaultStatus;
  assertStatus(board, status);
  await assertRelations(tx, tenantId, space, input);
  const position = await tx.task.count({
    where: { tenantId, space, status, deletedAt: null },
  });
  const t = await tx.task.create({
    data: {
      tenantId,
      space,
      title: input.title,
      description: input.description ?? null,
      status,
      priority: input.priority ?? "MEDIUM",
      dueDate: input.dueDate ? new Date(input.dueDate) : null,
      assigneeId: input.assigneeId ?? null,
      contactId: input.contactId ?? null,
      dealId: input.dealId ?? null,
      checklist: (input.checklist ?? []) as unknown as Prisma.InputJsonValue,
      position,
      ...completedPatch(board.doneStatuses, null, status),
    },
    include: coreInclude,
  });
  return toCoreDTO(t);
}

export async function updateTaskCore(
  tx: Db,
  id: string,
  input: Partial<Omit<CoreTaskInput, "status">>,
): Promise<CoreTaskDTO> {
  const { tenantId, space } = await scope();
  const existing = await tx.task.findFirst({
    where: { id, tenantId, space, deletedAt: null },
    select: { id: true },
  });
  if (!existing) throw new NotFoundError("Tarefa não encontrada");
  await assertRelations(tx, tenantId, space, input);
  const t = await tx.task.update({
    where: { id },
    data: {
      ...(input.title !== undefined ? { title: input.title } : {}),
      ...(input.description !== undefined
        ? { description: input.description }
        : {}),
      ...(input.priority !== undefined ? { priority: input.priority } : {}),
      ...(input.dueDate !== undefined
        ? { dueDate: input.dueDate ? new Date(input.dueDate) : null }
        : {}),
      ...(input.assigneeId !== undefined
        ? { assigneeId: input.assigneeId }
        : {}),
      ...(input.contactId !== undefined ? { contactId: input.contactId } : {}),
      ...(input.dealId !== undefined ? { dealId: input.dealId } : {}),
      ...(input.checklist !== undefined
        ? { checklist: input.checklist as unknown as Prisma.InputJsonValue }
        : {}),
    },
    include: coreInclude,
  });
  return toCoreDTO(t);
}

export async function moveTaskCore(
  tx: Db,
  id: string,
  input: { status: TaskStatus; position?: number },
): Promise<CoreTaskDTO> {
  const { tenantId, space, board } = await scope();
  assertStatus(board, input.status);
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`task-move:${id}`})::bigint)`;
  const existing = await tx.task.findFirst({
    where: { id, tenantId, space, deletedAt: null },
    select: { id: true, status: true },
  });
  if (!existing) throw new NotFoundError("Tarefa não encontrada");
  const position =
    input.position ??
    (await tx.task.count({
      where: { tenantId, space, status: input.status, deletedAt: null },
    }));
  const t = await tx.task.update({
    where: { id },
    data: {
      status: input.status,
      position,
      ...completedPatch(board.doneStatuses, existing.status, input.status),
    },
    include: coreInclude,
  });
  return toCoreDTO(t);
}

export async function softDeleteTaskCore(tx: Db, id: string): Promise<void> {
  const { tenantId, space } = await scope();
  const r = await tx.task.updateMany({
    where: { id, tenantId, space, deletedAt: null },
    data: { deletedAt: new Date() },
  });
  if (r.count === 0) throw new NotFoundError("Tarefa não encontrada");
}
