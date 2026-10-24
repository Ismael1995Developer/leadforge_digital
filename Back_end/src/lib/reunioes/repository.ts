/**
 * Repositório do módulo de Reuniões — PostgreSQL (Prisma).
 *
 * A reunião é ancorada numa Task real (taskId) para o tempo cronometrado entrar
 * na Jornada de Trabalho reusando toda a infra de Tarefas. Ao encerrar, os itens
 * de checklist viram tarefas (próprias ou agrupadas) via createTask.
 */

import { prisma } from "@backend/lib/prisma";
import type { Meeting, Prisma } from "@prisma/client";
import {
  NotFoundError,
  BadRequestError,
  ConflictError,
} from "@backend/lib/api";
import { getActiveSpace, getActiveSpaceId } from "@backend/lib/spaces/server";
import { getSpace } from "@backend/lib/spaces/config";
import { getCurrentTenantId } from "@backend/lib/tenant/context";
import { DEFAULT_TIMEZONE } from "@backend/lib/usuarios/schedule";
import {
  createTask,
  closeActiveSessionOnConclusion,
} from "@backend/lib/tarefas/repository";
import type { ChecklistItem } from "@backend/lib/tarefas/types";
// `toProjectPlanDTO` vive em lib/planejamentos/repository.ts (não aqui) —
// esse módulo não pode importar `tarefas/repository.ts` (createTask, logo
// acima) e SER importado por ele ao mesmo tempo: um ciclo de módulos ES
// (tarefas → planejamentos → reunioes → tarefas) que quebraria em runtime.
// Como reunioes já depende de tarefas, o mapper do plano mora no módulo
// "folha" (planejamentos, que não depende de nenhum dos dois).
import { toProjectPlanDTO } from "@backend/lib/planejamentos/repository";
import { buildDefaultStages } from "@backend/lib/planejamentos/stages";
import { getPricingSettings } from "@backend/lib/precifica/repository";
import { BUILTIN_TEMPLATES, getBuiltin } from "./templates";
import { resolveTemplateVariables } from "@backend/lib/templates/resolver";
import type { TemplateVariableContext } from "@backend/lib/templates/registry";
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

function newId(prefix: string): string {
  return `${prefix}_${Math.random().toString(36).slice(2, 10)}`;
}

/**
 * Projeto desta reunião, pelo vínculo VIVO (`Meeting.projectPlanId`).
 *
 * Substitui o antigo `findUnique({ where: { meetingId } })`, que só existia
 * porque `ProjectPlan.meetingId` era `@unique` — restrição removida na Fase C
 * para permitir várias reuniões no mesmo projeto. A migration fez o backfill
 * do lado novo, então isto também encontra o projeto de reuniões antigas.
 */
async function findPlanOfMeeting(meetingId: string) {
  const meeting = await prisma.meeting.findUnique({
    where: { id: meetingId },
    select: { projectPlan: true },
  });
  return meeting?.projectPlan ?? null;
}

/** `dealTitles` é o mapa resolvido em lote por `batchDealTitles` (§12/§17 —
 *  nunca uma query de Deal por Meeting). `client` só existe na linha quando
 *  o caller já pediu `include: { client }` (getMeeting/listMeetings);
 *  ausente nos demais usos (start/update/end/cancel), onde os labels não
 *  são necessários e ficam `null`. */
export function toMeetingDTO(
  m: Meeting & { client?: { companyName: string } | null },
  dealTitles?: Map<string, string>,
): MeetingDTO {
  const { client, ...row } = m;
  return {
    ...row,
    status: row.status as MeetingStatus,
    answers: Array.isArray(row.answers)
      ? (row.answers as unknown as MeetingAnswer[])
      : [],
    items: Array.isArray(row.items)
      ? (row.items as unknown as MeetingItem[])
      : [],
    startedAt: row.startedAt.toISOString(),
    endedAt: row.endedAt ? row.endedAt.toISOString() : null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    deletedAt: row.deletedAt ? row.deletedAt.toISOString() : null,
    clientName: client?.companyName ?? null,
    dealTitle: row.dealId ? (dealTitles?.get(row.dealId) ?? null) : null,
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
  const tenantId = await getCurrentTenantId();
  const space = await getActiveSpaceId();
  const rows = await prisma.meetingTemplate.findMany({
    where: {
      tenantId,
      active: true,
      deletedAt: null,
      OR: [{ space }, { space: null }],
    },
    orderBy: { createdAt: "asc" },
  });
  return [...BUILTIN_TEMPLATES, ...rows.map(templateRowToDTO)];
}

/** Resolve um template pela ref (slug built-in ou id do banco).
 *
 * `tenantId`/`space` são obrigatórios pra resolução usada por `startMeeting`
 * (PR10, hotfix de segurança): sem eles, um template customizado de OUTRO
 * tenant/espaço podia ser iniciado só por adivinhar/copiar o `id` —
 * `listTemplates` já escopava certo, mas esta função não. `active: true`
 * também é exigido aqui, pelo mesmo motivo que já vale pra listagem
 * (template soft-deletado/inativo nunca deveria poder ser iniciado, mesmo
 * sabendo o id). Não amplia esse escopo pro CRUD de template
 * (`softDeleteTemplate` segue sem filtro de `space` — dívida separada,
 * `updateTemplate` ganhou o filtro no hotfix pós-#290, ver comentário lá). */
export async function getTemplateByRef(
  ref: string,
  tenantId: string,
  space: string,
): Promise<MeetingTemplateDTO | null> {
  const builtin = getBuiltin(ref);
  if (builtin) return builtin;
  const row = await prisma.meetingTemplate.findFirst({
    where: {
      id: ref,
      tenantId,
      deletedAt: null,
      active: true,
      OR: [{ space }, { space: null }],
    },
  });
  return row ? templateRowToDTO(row) : null;
}

/** Hotfix pós-#291 (P2): mesma regra de `updateTemplate` — `input.space`
 *  só pode ser `null` (global) ou o espaço ATIVO, nunca um espaço
 *  arbitrário diferente de onde o usuário está. Validado ANTES do INSERT. */
export async function createTemplate(
  input: TemplateInput,
  userId?: string,
): Promise<MeetingTemplateDTO> {
  const tenantId = await getCurrentTenantId();
  const space = await getActiveSpaceId();
  if (input.space != null && input.space !== space) {
    throw new BadRequestError("Espaço inválido para este template.");
  }
  const row = await prisma.meetingTemplate.create({
    data: {
      tenantId,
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

/** Hotfix pós-#290 (P2 conhecido): antes só filtrava `tenantId` — um
 *  usuário autenticado em QUALQUER espaço do tenant podia editar um
 *  template de outro espaço. Agora exige que o template pertença ao espaço
 *  ATIVO ou seja global (`space: null`), e rejeita `input.space` apontando
 *  pra um espaço arbitrário diferente do ativo (nunca um espaço vindo do
 *  body que o usuário nem está usando). */
export async function updateTemplate(
  id: string,
  input: TemplateInput,
): Promise<MeetingTemplateDTO> {
  const tenantId = await getCurrentTenantId();
  const space = await getActiveSpaceId();
  if (input.space != null && input.space !== space) {
    throw new BadRequestError("Espaço inválido para este template.");
  }
  const existing = await prisma.meetingTemplate.findFirst({
    where: {
      id,
      tenantId,
      deletedAt: null,
      OR: [{ space }, { space: null }],
    },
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
  const tenantId = await getCurrentTenantId();
  const space = await getActiveSpaceId();
  const existing = await prisma.meetingTemplate.findFirst({
    where: {
      id,
      tenantId,
      deletedAt: null,
      OR: [{ space }, { space: null }],
    },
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

/** Resolve e valida o contexto comercial opcional (Client/Deal) de uma
 *  Meeting (PR10) — nunca confia na combinação enviada pelo browser; se
 *  `dealId` resolve um `clientId`, esse é sempre o que vale. Espelha a
 *  filosofia de `assertProposalQualification` (propostas/repository.ts),
 *  mas sem a parte de qualificação de negócio (exclusiva de Proposta —
 *  Meeting não exige cliente). Filtra `deletedAt: null` nos dois lados
 *  (mais estrito que `assertClientInSpace`, que hoje não filtra — não
 *  herdamos essa fraqueza no código novo). */
async function resolveMeetingContext(
  input: { clientId?: string; dealId?: string },
  tenantId: string,
  space: string,
): Promise<{ clientId: string | null; dealId: string | null }> {
  const { clientId, dealId } = input;

  if (!dealId) {
    if (!clientId) return { clientId: null, dealId: null };
    const client = await prisma.client.findFirst({
      where: { id: clientId, tenantId, space, deletedAt: null },
      select: { id: true },
    });
    if (!client) {
      throw new BadRequestError(
        "Cliente inválido: não pertence a este espaço.",
      );
    }
    return { clientId, dealId: null };
  }

  const deal = await prisma.deal.findFirst({
    where: { id: dealId, tenantId, space, deletedAt: null },
    select: { id: true, clientId: true },
  });
  if (!deal) {
    throw new BadRequestError("Negócio inválido: não pertence a este espaço.");
  }

  if (!clientId) {
    // Deal sem Client (CASO C): dealId permanece, clientId fica null. Deal
    // com Client (CASO B): deriva — e o Client APONTADO precisa existir
    // escopado. Hotfix pós-#290 (P1): antes, um Client quebrado
    // (soft-deletado ou fora do tenant/space — `createDeal` não garante
    // consistência, debt pré-existente) fazia o código degradar
    // silenciosamente pra `clientId: null`, permitindo `Meeting.dealId = X`
    // com `Meeting.clientId = null` mesmo quando `Deal X` TEM cliente — uma
    // Meeting mentindo sobre o próprio contexto. Agora rejeita: Deal→Client
    // é autoridade, nunca degrada.
    if (!deal.clientId) return { clientId: null, dealId };
    const derivedClient = await prisma.client.findFirst({
      where: { id: deal.clientId, tenantId, space, deletedAt: null },
      select: { id: true },
    });
    if (!derivedClient) {
      throw new BadRequestError(
        "O cliente vinculado a este negócio não foi encontrado neste espaço.",
      );
    }
    return { clientId: deal.clientId, dealId };
  }

  // Client também informado (CASOS D/E/F): nunca decidir arbitrariamente
  // qual prevalece — ou os dois concordam, ou é rejeitado.
  if (deal.clientId !== clientId) {
    throw new BadRequestError(
      "O negócio informado ainda não está vinculado a este cliente.",
    );
  }
  const client = await prisma.client.findFirst({
    where: { id: clientId, tenantId, space, deletedAt: null },
    select: { id: true },
  });
  if (!client) {
    throw new BadRequestError("Cliente inválido: não pertence a este espaço.");
  }
  return { clientId, dealId };
}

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
  const tenantId = await getCurrentTenantId();
  const space = await getActiveSpace();
  const template = await getTemplateByRef(
    input.templateRef,
    tenantId,
    space.id,
  );
  // Hotfix pós-#290 (fail-closed): antes, um `templateRef` inexistente,
  // soft-deletado, inativo, ou de outro tenant/espaço simplesmente
  // resultava numa reunião vazia (sem itens/perguntas) — silenciosamente.
  // Um template inválido agora é um erro explícito, ANTES de qualquer
  // escrita (mesma filosofia tudo-ou-nada de baixo).
  if (!template) {
    throw new BadRequestError(
      "Modelo de reunião não encontrado ou indisponível neste espaço.",
    );
  }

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

  // Contexto comercial opcional (Client/Deal, PR10) — resolvido/validado
  // ANTES de qualquer escrita, mesma filosofia tudo-ou-nada de cima: se o
  // Client/Deal for inválido ou incompatível, nada é criado (nem a
  // Task-âncora). Nunca confia na combinação enviada pelo browser.
  const context = await resolveMeetingContext(
    { clientId: input.clientId, dealId: input.dealId },
    tenantId,
    space.id,
  );

  // Tarefa-âncora que carrega o tempo cronometrado (→ Jornada). Propaga o
  // contexto já RESOLVIDO no servidor acima — nunca o payload cru.
  const anchor = await createTask(
    {
      title: `Reunião: ${input.title}`,
      priority: "MEDIUM",
      ...(space.showAssignee && userId ? { assigneeId: userId } : {}),
      ...(context.clientId ? { clientId: context.clientId } : {}),
      ...(context.dealId ? { dealId: context.dealId } : {}),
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
      tenantId,
      space: space.id,
      taskId: anchor.id,
      templateRef: input.templateRef,
      title: input.title,
      status: "IN_PROGRESS",
      answers: answers as unknown as Prisma.InputJsonValue,
      items: seededItems as unknown as Prisma.InputJsonValue,
      createdById: userId ?? null,
      clientId: context.clientId,
      dealId: context.dealId,
    },
  });

  return { meeting: toMeetingDTO(meeting), anchorTaskId: anchor.id };
}

/** Resolve `dealTitle` em lote pra uma página de reuniões — `dealId` é
 *  soft-FK (sem `@relation`), então não dá pra usar `include` como se faz
 *  com `client`; UMA query pra todos os `dealId` da página (nunca uma por
 *  Meeting), sempre escopada por tenant/space (PR10, §12/§17). */
async function batchDealTitles(
  dealIds: string[],
  tenantId: string,
  space: string,
): Promise<Map<string, string>> {
  if (dealIds.length === 0) return new Map();
  const deals = await prisma.deal.findMany({
    where: { id: { in: dealIds }, tenantId, space },
    select: { id: true, title: true },
  });
  return new Map(deals.map((d) => [d.id, d.title]));
}

/**
 * `overrides` deixa `endMeeting`/`cancelMeeting` reaproveitarem o MESMO
 * tenant/space já resolvido uma vez no início da operação (hotfix pós-#290,
 * §2 — "resolver tenant uma vez por operação"), em vez de cada função
 * resolver a sua própria fonte independente dentro da mesma chamada.
 * Chamadores diretos (rotas) continuam sem passar nada, resolvendo aqui.
 */
export async function getMeeting(
  id: string,
  overrides?: { tenantId?: string; space?: string },
): Promise<MeetingDTO | null> {
  const tenantId = overrides?.tenantId ?? (await getCurrentTenantId());
  const space = overrides?.space ?? (await getActiveSpaceId());
  const m = await prisma.meeting.findFirst({
    where: { id, tenantId, space, deletedAt: null },
    include: { client: { select: { companyName: true } } },
  });
  if (!m) return null;
  const dealTitles = m.dealId
    ? await batchDealTitles([m.dealId], tenantId, space)
    : new Map<string, string>();
  return toMeetingDTO(m, dealTitles);
}

export async function listMeetings(): Promise<MeetingDTO[]> {
  const tenantId = await getCurrentTenantId();
  const space = await getActiveSpaceId();
  const rows = await prisma.meeting.findMany({
    where: { tenantId, space, deletedAt: null },
    orderBy: [{ status: "asc" }, { startedAt: "desc" }],
    take: 100,
    include: { client: { select: { companyName: true } } },
  });
  const dealIds = [
    ...new Set(rows.map((r) => r.dealId).filter(Boolean)),
  ] as string[];
  const dealTitles = await batchDealTitles(dealIds, tenantId, space);
  return rows.map((r) => toMeetingDTO(r, dealTitles));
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
  // Resolvidos UMA vez e reaproveitados em toda a operação — inclusive na
  // releitura sob o advisory lock abaixo (hotfix pós-#290, §2/§3).
  const tenantId = await getCurrentTenantId();
  const space = await getActiveSpaceId();
  const meeting = await getMeeting(id, { tenantId, space });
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
    // Vínculo vivo: Meeting -> ProjectPlan. O `meetingId @unique` do plano
    // caiu na Fase C, então `findUnique({ meetingId })` não existe mais.
    const existingPlan = await findPlanOfMeeting(id);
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
    // Hotfix pós-#290 (§3): releitura sob o lock agora escopa por
    // tenantId+space+deletedAt (não só id+tenantId) — mesmo escopo completo
    // de qualquer outra leitura de Meeting do módulo. Lock key/protocolo
    // inalterados.
    const fresh = await tx.meeting.findFirst({
      where: { id, tenantId, space, deletedAt: null },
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
    // Vínculo vivo: Meeting -> ProjectPlan. O `meetingId @unique` do plano
    // caiu na Fase C, então `findUnique({ meetingId })` não existe mais.
    const existingPlan = await findPlanOfMeeting(id);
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
    // Etapas do projeto: criadas JUNTO do plano, num `create` aninhado — ou
    // nascem as duas coisas, ou nenhuma. Um projeto sem etapas seria um
    // estado que nenhuma tela sabe representar.
    //
    // As horas de planejamento e a reserva do Beta viram estimativa das
    // etapas PLANNING e BETA e ficam CONGELADAS aqui: mudar a configuração
    // depois não repreça projeto já criado (a mesma regra que
    // `attributedMonthlyPrice` já segue nos entitlements).
    const settings = await getPricingSettings(meeting.space);
    const stages = buildDefaultStages(settings);

    const created = await prisma.projectPlan.create({
      data: {
        tenantId,
        space: meeting.space,
        origin: "MEETING",
        // `meetingId` (legado) NÃO é mais escrito: o vínculo vivo é
        // `Meeting.projectPlanId`, gravado logo abaixo. Escrever nos dois
        // lados criaria duas verdades sobre a mesma relação.
        name: payload.projectPlan.name,
        startDate: new Date(payload.projectPlan.startDate),
        endDate: new Date(payload.projectPlan.endDate),
        complexity: payload.projectPlan.complexity ?? null,
        plannedEstimatedMinutes:
          payload.projectPlan.plannedEstimatedMinutes ?? null,
        createdById: userId ?? null,
        stages: {
          create: stages.map((stage) => ({
            tenantId,
            space: meeting.space,
            code: stage.code,
            label: stage.label,
            position: stage.position,
            estimatedMinutes: stage.estimatedMinutes,
            createdById: userId ?? null,
          })),
        },
      },
    });
    // Amarra a reunião ao projeto pelo lado novo (N reuniões → 1 projeto).
    await prisma.meeting.update({
      where: { id },
      data: { projectPlanId: created.id },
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
        // Contexto herdado da própria Meeting (PR10) — nunca do payload, que
        // não tem (nem deve ter) campo `clientId`/`dealId` por item: o
        // browser nunca escolhe outro contexto no encerramento.
        ...(meeting.clientId ? { clientId: meeting.clientId } : {}),
        ...(meeting.dealId ? { dealId: meeting.dealId } : {}),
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
        // Contexto herdado da própria Meeting (PR10) — ver comentário
        // equivalente no modo "own" acima.
        ...(meeting.clientId ? { clientId: meeting.clientId } : {}),
        ...(meeting.dealId ? { dealId: meeting.dealId } : {}),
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
  // Resolvidos UMA vez e reaproveitados em toda a operação (hotfix pós-#290,
  // §2/§3).
  const tenantId = await getCurrentTenantId();
  const space = await getActiveSpaceId();
  const meeting = await getMeeting(id, { tenantId, space });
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
    // Hotfix pós-#290 (§3): mesmo escopo completo da releitura de `endMeeting`.
    const fresh = await tx.meeting.findFirst({
      where: { id, tenantId, space, deletedAt: null },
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
        data: { status: "CANCELLED", cancelledAt: new Date() },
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
