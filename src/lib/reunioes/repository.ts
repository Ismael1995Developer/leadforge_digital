/**
 * Repositório do módulo de Reuniões — PostgreSQL (Prisma).
 *
 * A reunião é ancorada numa Task real (taskId) para o tempo cronometrado entrar
 * na Jornada de Trabalho reusando toda a infra de Tarefas. Ao encerrar, os itens
 * de checklist viram tarefas (próprias ou agrupadas) via createTask.
 */

import { prisma } from "@/lib/prisma";
import type { Meeting, Prisma } from "@prisma/client";
import { NotFoundError } from "@/lib/api";
import { getActiveSpace, getActiveSpaceId } from "@/lib/spaces/server";
import { createTask } from "@/lib/tarefas/repository";
import type { ChecklistItem } from "@/lib/tarefas/types";
import { BUILTIN_TEMPLATES, getBuiltin } from "./templates";
import type {
  MeetingAnswer,
  MeetingDTO,
  MeetingItem,
  MeetingStatus,
  MeetingTemplateDTO,
  EndMeetingPayload,
} from "./types";
import type {
  StartMeetingInput,
  UpdateMeetingInput,
  TemplateInput,
} from "./validation";

const TENANT_ID = "leadforge";

function newId(prefix: string): string {
  return `${prefix}_${Math.random().toString(36).slice(2, 10)}`;
}

export function toMeetingDTO(m: Meeting): MeetingDTO {
  return {
    ...m,
    status: m.status as MeetingStatus,
    answers: Array.isArray(m.answers)
      ? (m.answers as unknown as MeetingAnswer[])
      : [],
    items: Array.isArray(m.items) ? (m.items as unknown as MeetingItem[]) : [],
    startedAt: m.startedAt.toISOString(),
    endedAt: m.endedAt ? m.endedAt.toISOString() : null,
    createdAt: m.createdAt.toISOString(),
    updatedAt: m.updatedAt.toISOString(),
    deletedAt: m.deletedAt ? m.deletedAt.toISOString() : null,
  };
}

// ---------------------------------------------------------------------------
// Templates
// ---------------------------------------------------------------------------

/** Normaliza uma linha de MeetingTemplate do banco em DTO. */
function templateRowToDTO(row: {
  id: string;
  space: string | null;
  name: string;
  description: string | null;
  questions: Prisma.JsonValue;
  defaultItems: Prisma.JsonValue;
}): MeetingTemplateDTO {
  return {
    ref: row.id,
    name: row.name,
    description: row.description ?? undefined,
    questions: Array.isArray(row.questions)
      ? (row.questions as unknown as MeetingTemplateDTO["questions"])
      : [],
    defaultItems: Array.isArray(row.defaultItems)
      ? (row.defaultItems as unknown as MeetingTemplateDTO["defaultItems"])
      : [],
    builtin: false,
    space: row.space,
  };
}

/** Todos os templates disponíveis no espaço ativo (built-in + customizados). */
export async function listTemplates(): Promise<MeetingTemplateDTO[]> {
  const space = await getActiveSpaceId();
  const rows = await prisma.meetingTemplate.findMany({
    where: {
      tenantId: TENANT_ID,
      active: true,
      deletedAt: null,
      OR: [{ space }, { space: null }],
    },
    orderBy: { createdAt: "asc" },
  });
  return [...BUILTIN_TEMPLATES, ...rows.map(templateRowToDTO)];
}

/** Resolve um template pela ref (slug built-in ou id do banco). */
export async function getTemplateByRef(
  ref: string,
): Promise<MeetingTemplateDTO | null> {
  const builtin = getBuiltin(ref);
  if (builtin) return builtin;
  const row = await prisma.meetingTemplate.findFirst({
    where: { id: ref, tenantId: TENANT_ID, deletedAt: null },
  });
  return row ? templateRowToDTO(row) : null;
}

export async function createTemplate(
  input: TemplateInput,
  userId?: string,
): Promise<MeetingTemplateDTO> {
  const row = await prisma.meetingTemplate.create({
    data: {
      tenantId: TENANT_ID,
      space: input.space ?? null,
      name: input.name,
      description: input.description ?? null,
      questions: input.questions as unknown as Prisma.InputJsonValue,
      defaultItems: input.defaultItems as unknown as Prisma.InputJsonValue,
      builtinSlug: input.builtinSlug ?? null,
      createdById: userId ?? null,
    },
  });
  return templateRowToDTO(row);
}

export async function updateTemplate(
  id: string,
  input: TemplateInput,
): Promise<MeetingTemplateDTO> {
  const existing = await prisma.meetingTemplate.findFirst({
    where: { id, tenantId: TENANT_ID, deletedAt: null },
    select: { id: true },
  });
  if (!existing) throw new NotFoundError("Template não encontrado");
  const row = await prisma.meetingTemplate.update({
    where: { id },
    data: {
      space: input.space ?? null,
      name: input.name,
      description: input.description ?? null,
      questions: input.questions as unknown as Prisma.InputJsonValue,
      defaultItems: input.defaultItems as unknown as Prisma.InputJsonValue,
    },
  });
  return templateRowToDTO(row);
}

export async function softDeleteTemplate(id: string): Promise<void> {
  const existing = await prisma.meetingTemplate.findFirst({
    where: { id, tenantId: TENANT_ID, deletedAt: null },
    select: { id: true },
  });
  if (!existing) throw new NotFoundError("Template não encontrado");
  await prisma.meetingTemplate.update({
    where: { id },
    data: { deletedAt: new Date(), active: false },
  });
}

// ---------------------------------------------------------------------------
// Reuniões
// ---------------------------------------------------------------------------

/** Inicia uma reunião: cria a Task-âncora e o Meeting IN_PROGRESS. */
export async function startMeeting(
  input: StartMeetingInput,
  userId?: string,
): Promise<{ meeting: MeetingDTO; anchorTaskId: string }> {
  const space = await getActiveSpace();
  const template = await getTemplateByRef(input.templateRef);

  // Tarefa-âncora que carrega o tempo cronometrado (→ Jornada).
  const anchor = await createTask(
    {
      title: `Reunião: ${input.title}`,
      priority: "MEDIUM",
      ...(space.showAssignee && userId ? { assigneeId: userId } : {}),
    },
    userId,
  );

  // Semeia os itens do checklist a partir do template escolhido.
  const seededItems: MeetingItem[] = (template?.defaultItems ?? []).map(
    (it) => ({
      id: newId("it"),
      text: it.text,
      done: false,
    }),
  );

  const answers: MeetingAnswer[] = (template?.questions ?? []).map((q) => ({
    id: q.id,
    label: q.label,
    value: "",
  }));

  const meeting = await prisma.meeting.create({
    data: {
      tenantId: TENANT_ID,
      space: space.id,
      taskId: anchor.id,
      templateRef: input.templateRef,
      title: input.title,
      status: "IN_PROGRESS",
      answers: answers as unknown as Prisma.InputJsonValue,
      items: seededItems as unknown as Prisma.InputJsonValue,
      createdById: userId ?? null,
    },
  });

  return { meeting: toMeetingDTO(meeting), anchorTaskId: anchor.id };
}

export async function getMeeting(id: string): Promise<MeetingDTO | null> {
  const space = await getActiveSpaceId();
  const m = await prisma.meeting.findFirst({
    where: { id, tenantId: TENANT_ID, space, deletedAt: null },
  });
  return m ? toMeetingDTO(m) : null;
}

export async function listMeetings(): Promise<MeetingDTO[]> {
  const space = await getActiveSpaceId();
  const rows = await prisma.meeting.findMany({
    where: { tenantId: TENANT_ID, space, deletedAt: null },
    orderBy: [{ status: "asc" }, { startedAt: "desc" }],
    take: 100,
  });
  return rows.map(toMeetingDTO);
}

/** Autosave da sala (respostas / itens / notas). */
export async function updateMeeting(
  id: string,
  patch: UpdateMeetingInput,
): Promise<MeetingDTO> {
  const existing = await getMeeting(id);
  if (!existing) throw new NotFoundError("Reunião não encontrada");

  const m = await prisma.meeting.update({
    where: { id },
    data: {
      ...(patch.answers !== undefined
        ? { answers: patch.answers as unknown as Prisma.InputJsonValue }
        : {}),
      ...(patch.items !== undefined
        ? { items: patch.items as unknown as Prisma.InputJsonValue }
        : {}),
      ...(patch.notes !== undefined ? { notes: patch.notes ?? null } : {}),
    },
  });
  return toMeetingDTO(m);
}

/**
 * Encerra a reunião: grava a duração (do total da tarefa-âncora), gera as tarefas
 * a partir dos itens e marca ENDED. Retorna quantas tarefas foram criadas.
 */
export async function endMeeting(
  id: string,
  payload: EndMeetingPayload,
  userId?: string,
): Promise<{ meeting: MeetingDTO; createdTasks: number }> {
  const meeting = await getMeeting(id);
  if (!meeting) throw new NotFoundError("Reunião não encontrada");
  if (meeting.status === "ENDED") {
    return { meeting, createdTasks: 0 };
  }

  const itemById = new Map(meeting.items.map((it) => [it.id, it]));
  let createdTasks = 0;

  // Itens em modo "own": cada um vira uma tarefa própria (prazo/prioridade).
  for (const spec of payload.specs) {
    if (spec.mode !== "own") continue;
    const item = itemById.get(spec.itemId);
    if (!item) continue;
    await createTask(
      {
        title: item.text,
        description: item.note || undefined,
        priority: spec.priority ?? "MEDIUM",
        ...(spec.dueDate ? { dueDate: spec.dueDate } : {}),
      },
      userId,
    );
    createdTasks++;
  }

  // Itens em modo "group": viram UMA tarefa com checklist de atividades.
  const grouped = payload.specs
    .filter((s) => s.mode === "group")
    .map((s) => itemById.get(s.itemId))
    .filter((it): it is MeetingItem => Boolean(it));

  if (grouped.length > 0) {
    const checklist: ChecklistItem[] = grouped.map((it) => ({
      text: it.note ? `${it.text} — ${it.note}` : it.text,
      done: false,
    }));
    await createTask(
      {
        title:
          payload.groupTitle?.trim() || `Ações da reunião: ${meeting.title}`,
        priority: payload.groupPriority ?? "MEDIUM",
        ...(payload.groupDueDate ? { dueDate: payload.groupDueDate } : {}),
        checklist,
      },
      userId,
    );
    createdTasks++;
  }

  // Duração final = tempo acumulado na tarefa-âncora.
  let durationSeconds = 0;
  if (meeting.taskId) {
    const anchor = await prisma.task.findUnique({
      where: { id: meeting.taskId },
      select: { trackedSeconds: true },
    });
    durationSeconds = anchor?.trackedSeconds ?? 0;
  }

  const updated = await prisma.meeting.update({
    where: { id },
    data: {
      status: "ENDED",
      endedAt: new Date(),
      durationSeconds,
    },
  });

  return { meeting: toMeetingDTO(updated), createdTasks };
}

export async function softDeleteMeeting(id: string): Promise<void> {
  const existing = await getMeeting(id);
  if (!existing) throw new NotFoundError("Reunião não encontrada");
  await prisma.meeting.update({
    where: { id },
    data: { deletedAt: new Date() },
  });
}
