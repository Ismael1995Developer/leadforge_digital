/**
 * Repositório do módulo de Reuniões — PostgreSQL (Prisma).
 *
 * A reunião é ancorada numa Task real (taskId) para o tempo cronometrado entrar
 * na Jornada de Trabalho reusando toda a infra de Tarefas. Ao encerrar, os itens
 * de checklist viram tarefas (próprias ou agrupadas) via createTask.
 */

import { prisma } from "@/lib/prisma";
import type { Meeting, Prisma } from "@prisma/client";
import { NotFoundError, BadRequestError, ConflictError } from "@/lib/api";
import { getActiveSpace, getActiveSpaceId } from "@/lib/spaces/server";
import { getSpace } from "@/lib/spaces/config";
import { DEFAULT_TIMEZONE } from "@/lib/usuarios/schedule";
import {
  createTask,
  closeActiveSessionOnConclusion,
} from "@/lib/tarefas/repository";
import type { ChecklistItem } from "@/lib/tarefas/types";
// `toProjectPlanDTO` vive em lib/planejamentos/repository.ts (não aqui) —
// esse módulo não pode importar `tarefas/repository.ts` (createTask, logo
// acima) e SER importado por ele ao mesmo tempo: um ciclo de módulos ES
// (tarefas → planejamentos → reunioes → tarefas) que quebraria em runtime.
// Como reunioes já depende de tarefas, o mapper do plano mora no módulo
// "folha" (planejamentos, que não depende de nenhum dos dois).
import { toProjectPlanDTO } from "@/lib/planejamentos/repository";
import { BUILTIN_TEMPLATES, getBuiltin } from "./templates";
import { resolveTemplateVariables } from "@/lib/templates/resolver";
import type { TemplateVariableContext } from "@/lib/templates/registry";
import type {
  MeetingAnswer,
  MeetingDTO,
  MeetingItem,
  MeetingStatus,
  MeetingTemplateDTO,
  EndMeetingPayload,
  ProjectPlanDTO,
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

/** Carimbo de origem — igual pra toda tarefa gerada por esta reunião, vira
 *  parte da `description`. Data no fuso da operação (DEFAULT_TIMEZONE), não
 *  no fuso do processo (mesma técnica de classify-hours.ts, aqui só pra
 *  formatação de exibição, sem matemática de data). */
function meetingOriginStamp(meetingTitle: string, startedAt: Date): string {
  const formatted = startedAt.toLocaleDateString("pt-BR", {
    timeZone: DEFAULT_TIMEZONE,
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  });
  return `— Gerado a partir da reunião "${meetingTitle}" em ${formatted}.`;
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

/** Inicia uma reunião: cria a Task-âncora e o Meeting IN_PROGRESS.
 *
 * `actor` é o mesmo `{name, email}` que `requireAuth()` já resolveu na rota
 * (`app/api/painel/reunioes/route.ts`) — só repassado um nível mais fundo,
 * nenhum fetch novo (§8). Opcional: chamadas antigas/teste sem `actor` só
 * deixam `{{user.*}}` indisponível, nunca quebram. */
export async function startMeeting(
  input: StartMeetingInput,
  userId?: string,
  actor?: { name?: string | null; email?: string | null },
): Promise<{ meeting: MeetingDTO; anchorTaskId: string }> {
  const space = await getActiveSpace();
  const template = await getTemplateByRef(input.templateRef);

  // Resolve variáveis dinâmicas (§8) ANTES de qualquer escrita no banco —
  // tudo-ou-nada: se alguma variável não resolver, nada é criado (nem a
  // Task-âncora), nunca uma Meeting "pela metade" com `{{...}}` literal.
  const variableContext: TemplateVariableContext = {
    user: { name: actor?.name, email: actor?.email },
    meeting: { title: input.title, startedAt: new Date().toISOString() },
    space: { name: space.name },
  };
  const resolvedDefaultItems: { text: string }[] = [];
  for (const item of template?.defaultItems ?? []) {
    const result = resolveTemplateVariables(item.text, variableContext);
    if (!result.ok) {
      throw new BadRequestError(
        `Não foi possível iniciar a reunião: ${result.errors.map((e) => e.message).join(" ")}`,
      );
    }
    resolvedDefaultItems.push({ text: result.text });
  }
  const resolvedQuestions: { id: string; label: string }[] = [];
  for (const q of template?.questions ?? []) {
    const result = resolveTemplateVariables(q.label, variableContext);
    if (!result.ok) {
      throw new BadRequestError(
        `Não foi possível iniciar a reunião: ${result.errors.map((e) => e.message).join(" ")}`,
      );
    }
    resolvedQuestions.push({ id: q.id, label: result.text });
  }

  // Tarefa-âncora que carrega o tempo cronometrado (→ Jornada).
  const anchor = await createTask(
    {
      title: `Reunião: ${input.title}`,
      priority: "MEDIUM",
      ...(space.showAssignee && userId ? { assigneeId: userId } : {}),
    },
    userId,
  );

  // Semeia os itens do checklist a partir do template escolhido (já com as
  // variáveis resolvidas acima).
  const seededItems: MeetingItem[] = resolvedDefaultItems.map((it) => ({
    id: newId("it"),
    text: it.text,
    done: false,
  }));

  const answers: MeetingAnswer[] = resolvedQuestions.map((q) => ({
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
 * Encerra a reunião: grava a duração (do total da tarefa-âncora), gera as
 * tarefas a partir dos itens (e, na Evolução MyFamily, opcionalmente um
 * `ProjectPlan` vinculado) e marca ENDED. Retorna quantas tarefas foram
 * criadas e o plano de projeto, se houver.
 *
 * Idempotência sob concorrência real (duplo clique, retry): igual à técnica
 * de `ensureTicketTask` (lib/tickets/repository.ts) — advisory lock +
 * releitura do status DENTRO do lock. Diferença: `createTask` não pode
 * participar de uma `$transaction` (ela mesma resolve tenant/space via
 * sessão e usa o client global do Prisma — mesmo motivo documentado em
 * tickets/repository.ts pra não reaproveitá-la ali). Por isso o "claim" é
 * separado da criação: uma transação pequena e rápida marca a reunião como
 * ENDED sob o lock ANTES de criar qualquer tarefa — nenhuma chamada
 * concorrente consegue passar dessa marcação 2x, mesmo que a criação das
 * tarefas em si (fora da transação) demore ou falhe no meio.
 */
export async function endMeeting(
  id: string,
  payload: EndMeetingPayload,
  userId?: string,
): Promise<{
  meeting: MeetingDTO;
  createdTasks: number;
  projectPlan: ProjectPlanDTO | null;
}> {
  const meeting = await getMeeting(id);
  if (!meeting) throw new NotFoundError("Reunião não encontrada");
  if (meeting.status === "CANCELLED") {
    throw new ConflictError("Reunião cancelada não pode ser encerrada.");
  }

  const actionMode = payload.actionMode ?? "tasks";
  const wantsProjectPlan = actionMode === "project" || actionMode === "both";

  if (wantsProjectPlan) {
    const space = getSpace(meeting.space);
    if (!space.showMeetingProjectPlanning) {
      throw new BadRequestError(
        "Planejamento de projeto não está disponível neste espaço.",
      );
    }
    if (!payload.projectPlan) {
      throw new BadRequestError("Informe nome e período do plano de projeto.");
    }
  }

  if (meeting.status === "ENDED") {
    const existingPlan = await prisma.projectPlan.findUnique({
      where: { meetingId: id },
    });
    return {
      meeting,
      createdTasks: 0,
      projectPlan: existingPlan ? toProjectPlanDTO(existingPlan) : null,
    };
  }

  // Lido ANTES do claim — o cronômetro já foi parado pelo client
  // (timer.stop) antes desta chamada, então o valor já é o final.
  let durationSeconds = 0;
  if (meeting.taskId) {
    const anchor = await prisma.task.findUnique({
      where: { id: meeting.taskId },
      select: { trackedSeconds: true },
    });
    durationSeconds = anchor?.trackedSeconds ?? 0;
  }

  // "Claim": sob advisory lock, releitura do status + marcação ENDED numa
  // transação curta. Só quem ganha o claim (fresh.status !== "ENDED")
  // prossegue pra criar plano/tarefas — uma 2ª chamada concorrente vê ENDED
  // e retorna sem duplicar nada, mesmo que chegue no meio da criação das
  // tarefas da 1ª chamada.
  const claim = await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`meeting-end:${id}`})::bigint)`;
    const fresh = await tx.meeting.findFirst({
      where: { id, tenantId: TENANT_ID, deletedAt: null },
    });
    if (!fresh) throw new NotFoundError("Reunião não encontrada");
    // Releitura sob o MESMO lock de `cancelMeeting` — se ela venceu a
    // corrida e já commitou CANCELLED, esta chamada tem que parar aqui,
    // nunca sobrescrever pra ENDED nem seguir criando tarefas/plano (ver
    // `cancelMeeting`, que faz a checagem simétrica pro caso inverso).
    if (fresh.status === "CANCELLED") {
      throw new ConflictError("Reunião cancelada não pode ser encerrada.");
    }
    if (fresh.status === "ENDED") {
      return { alreadyEnded: true as const, meeting: fresh };
    }
    const updated = await tx.meeting.update({
      where: { id },
      data: { status: "ENDED", endedAt: new Date(), durationSeconds },
    });
    return { alreadyEnded: false as const, meeting: updated };
  });

  if (claim.alreadyEnded) {
    const existingPlan = await prisma.projectPlan.findUnique({
      where: { meetingId: id },
    });
    return {
      meeting: toMeetingDTO(claim.meeting),
      createdTasks: 0,
      projectPlan: existingPlan ? toProjectPlanDTO(existingPlan) : null,
    };
  }

  const itemById = new Map(meeting.items.map((it) => [it.id, it]));
  const originStamp = meetingOriginStamp(
    meeting.title,
    new Date(meeting.startedAt),
  );
  let createdTasks = 0;

  // Plano de projeto — no máximo 1 por reunião (ProjectPlan.meetingId
  // @unique é a defesa em profundidade no banco, mesmo padrão de
  // Ticket.taskId/Task.ticketId: mesmo que o claim acima falhasse por algum
  // motivo, o banco rejeitaria um 2º plano pra mesma reunião).
  let projectPlan: ProjectPlanDTO | null = null;
  if (wantsProjectPlan && payload.projectPlan) {
    const created = await prisma.projectPlan.create({
      data: {
        tenantId: TENANT_ID,
        space: meeting.space,
        meetingId: id,
        name: payload.projectPlan.name,
        startDate: new Date(payload.projectPlan.startDate),
        endDate: new Date(payload.projectPlan.endDate),
        complexity: payload.projectPlan.complexity ?? null,
        plannedEstimatedMinutes:
          payload.projectPlan.plannedEstimatedMinutes ?? null,
        createdById: userId ?? null,
      },
    });
    projectPlan = toProjectPlanDTO(created);
  }

  // Itens em modo "own": cada um vira uma tarefa própria (título, prazo,
  // responsável e prioridade — todos sobrescrevíveis por item na Evolução
  // MyFamily; sem eles, comportamento idêntico ao anterior).
  for (const spec of payload.specs) {
    if (spec.mode !== "own") continue;
    const item = itemById.get(spec.itemId);
    if (!item) continue;
    const includeInPlan =
      Boolean(projectPlan) && (spec.includeInProjectPlan ?? true);
    const description =
      [spec.note || item.note, originStamp].filter(Boolean).join("\n\n") ||
      undefined;
    await createTask(
      {
        title: spec.title?.trim() || item.text,
        description,
        priority: spec.priority ?? "MEDIUM",
        ...(spec.dueDate ? { dueDate: spec.dueDate } : {}),
        ...(spec.assigneeId ? { assigneeId: spec.assigneeId } : {}),
        ...(includeInPlan && projectPlan
          ? { projectPlanId: projectPlan.id, projectName: projectPlan.name }
          : {}),
        meetingId: id,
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
        description: originStamp,
        priority: payload.groupPriority ?? "MEDIUM",
        ...(payload.groupDueDate ? { dueDate: payload.groupDueDate } : {}),
        ...(payload.groupAssigneeId
          ? { assigneeId: payload.groupAssigneeId }
          : {}),
        ...(projectPlan
          ? { projectPlanId: projectPlan.id, projectName: projectPlan.name }
          : {}),
        checklist,
        meetingId: id,
      },
      userId,
    );
    createdTasks++;
  }

  return {
    meeting: toMeetingDTO(claim.meeting),
    createdTasks,
    projectPlan,
  };
}

/**
 * Cancela uma reunião IN_PROGRESS: preserva o tempo já registrado (fecha o
 * cronômetro da Task-âncora se houver um ativo, via o mesmo mecanismo de
 * `updateTask`/`moveTask` ao concluir — `closeActiveSessionOnConclusion`,
 * que cria a `TaskTimeEntry` e incrementa `trackedSeconds`) e marca a
 * Task-âncora como CANCELLED, pra ela não ficar aberta no Kanban. NUNCA
 * gera tarefas dos itens da pauta nem cria ProjectPlan — diferença central
 * para `endMeeting`. Task e TaskTimeEntry nunca são apagadas.
 *
 * Idempotência/concorrência: MESMO lock (`meeting-end:${id}`) e MESMO
 * padrão de "claim" de `endMeeting` (releitura do status sob o advisory
 * lock antes de decidir) — as duas operações disputam o mesmo lock nesta
 * reunião, então só uma vence; a outra, ao ganhar o lock em seguida, vê o
 * status já resolvido (CANCELLED ou ENDED) e para sem duplicar nem
 * sobrescrever nada (ver a guarda simétrica em `endMeeting` pro caso
 * `fresh.status === "CANCELLED"`).
 *
 * `userId` não é usado hoje (cancelar não gera tarefa/plano pra atribuir, e
 * `endMeeting` não faz checagem de dono) — mantido só pela mesma assinatura
 * de `endMeeting`/`startMeeting`, pra não exigir mudar a rota se um uso
 * futuro aparecer (trilha de auditoria, por exemplo).
 */
export async function cancelMeeting(
  id: string,
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  userId?: string,
): Promise<{ meeting: MeetingDTO }> {
  const meeting = await getMeeting(id);
  if (!meeting) throw new NotFoundError("Reunião não encontrada");

  // Fora do lock: resposta rápida pros dois casos que não precisam dele —
  // idempotente se já CANCELLED, erro claro se já ENDED. A garantia real
  // contra corrida é a releitura dentro da transação abaixo.
  if (meeting.status === "CANCELLED") return { meeting };
  if (meeting.status === "ENDED") {
    throw new ConflictError("Reunião já encerrada não pode ser cancelada.");
  }

  const claim = await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`meeting-end:${id}`})::bigint)`;
    const fresh = await tx.meeting.findFirst({
      where: { id, tenantId: TENANT_ID, deletedAt: null },
    });
    if (!fresh) throw new NotFoundError("Reunião não encontrada");
    if (fresh.status === "CANCELLED") {
      return { meeting: fresh };
    }
    if (fresh.status === "ENDED") {
      throw new ConflictError("Reunião já encerrada não pode ser cancelada.");
    }

    // Fecha o cronômetro da Task-âncora (se houver um ativo) preservando o
    // tempo rodado, e marca a própria Task-âncora como CANCELLED — nunca
    // deletada, nunca some a TaskTimeEntry já gerada. `durationSeconds` só é
    // lido DEPOIS de fechar a sessão (mesma chamada, via `select`): pode ter
    // acabado de incrementar dentro desta própria transação.
    let durationSeconds = fresh.durationSeconds;
    if (fresh.taskId) {
      await closeActiveSessionOnConclusion(tx, fresh.taskId);
      const anchor = await tx.task.update({
        where: { id: fresh.taskId },
        data: { status: "CANCELLED" },
        select: { trackedSeconds: true },
      });
      durationSeconds = anchor.trackedSeconds;
    }

    const updated = await tx.meeting.update({
      where: { id },
      data: { status: "CANCELLED", endedAt: new Date(), durationSeconds },
    });
    return { meeting: updated };
  });

  return { meeting: toMeetingDTO(claim.meeting) };
}

export async function softDeleteMeeting(id: string): Promise<void> {
  const existing = await getMeeting(id);
  if (!existing) throw new NotFoundError("Reunião não encontrada");
  await prisma.meeting.update({
    where: { id },
    data: { deletedAt: new Date() },
  });
}
