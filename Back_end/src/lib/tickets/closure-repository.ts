/**
 * Ciclo de encerramento do chamado (2D): conclusão → pedido de confirmação →
 * aceite | contestação | prazo vencido | decisão do gestor → avaliação.
 *
 * **Estado do chamado.** Reaproveita `RESOLVED` ("resolvido — aguardando
 * confirmação/fechamento", o sentido que o enum já tinha) como AGUARDANDO
 * CONFIRMAÇÃO DO SOLICITANTE, e `CLOSED` como encerrado. O detalhe de cada
 * pedido mora em `TicketClosureCycle` — nunca flags únicas no chamado, porque
 * um mesmo chamado pode passar por vários ciclos.
 *
 * **Concorrência.** Toda transição roda sob `lockTicketClosure` (advisory
 * lock por chamado, mesma técnica de `ticket-task:`/`ticket-sla:`), relê o
 * chamado depois do lock e troca o estado do ciclo por compare-and-swap
 * (`updateMany` com o status esperado no WHERE). O índice parcial da
 * migration garante no banco um único ciclo aguardando por chamado.
 *
 * **Trilha.** Cada transição grava o seu evento em `CommercialFlowEvent` NA
 * MESMA transação (`recordCommercialEventTx`) — sem token, sem e-mail do
 * solicitante. Efeitos externos (e-mail, sino) ficam para depois do commit,
 * em `closure-notify.ts`, e nunca desfazem a transição.
 */

import crypto from "crypto";
import type {
  Prisma,
  Priority,
  TicketClosureCycle,
  TicketClosureCycleStatus,
  TicketClosureReason,
  TicketManagerDecision,
  TicketStatus,
} from "@prisma/client";
import { prisma } from "@backend/lib/prisma";
import {
  BadRequestError,
  ConflictError,
  NotFoundError,
} from "@backend/lib/api";
import { getSpace, isSpaceId } from "@backend/lib/spaces/config";
import { recordCommercialEventTx } from "@backend/lib/comercial/eventos";
import type { CommercialEventType } from "@backend/lib/comercial/eventos";
import { hashApprovalToken } from "./approval";
import { getTicketCalendar } from "./calendar-repository";
import {
  allTicketTasksAllowClose,
  TICKET_CLOSE_REQUIRES_TASKS_DONE,
} from "./task-closure";
import { TICKETS_TENANT_ID } from "./scope";
import {
  computeClosureDeadline,
  getClosureAutoConfig,
  listClosureAutoDisabledSpaces,
  reminderLeadMs,
} from "./closure-auto-config";
import { displayProtocol } from "./protocol";
import {
  businessDeadline,
  closureTokenState,
  CLOSURE_CYCLE_STATUS_LABELS,
  CLOSURE_REASON_LABELS,
  feedbackTokenState,
  normalizeContestReason,
  normalizeFeedback,
  normalizeManagerJustification,
  REOPEN_SLA_BUSINESS_DAYS,
  sanitizeFreeText,
  type ClosureReportItem,
  type ClosureTokenState,
  type FeedbackTokenState,
} from "./closure";

export const CLOSURE_REQUIRES_REPORT_MESSAGE =
  "Para concluir o atendimento é preciso ao menos uma tarefa concluída com o parecer da execução.";

export const CLOSE_ONLY_BY_FLOW_MESSAGE =
  "O chamado é encerrado pela confirmação do solicitante, pelo prazo sem resposta ou pela decisão do gestor (com justificativa) — não por troca direta de status.";

/** Chave da fila de e-mail do pedido de confirmação de um ciclo. */
export function closureConfirmationEmailKey(cycleId: string): string {
  return `ticket.closure_confirmation_requested:${cycleId}`;
}

/** Chave da fila de e-mail do aviso de encerramento de um ciclo. */
export function closureCompletedEmailKey(cycleId: string): string {
  return `ticket.completed:${cycleId}`;
}

type Tx = Prisma.TransactionClient;

interface TicketRef {
  id: string;
  tenantId: string;
  space: string;
  code: string;
  protocol: string | null;
}

/** Chamado convertido não reabre: o trabalho novo vai para o projeto. */
export const CONVERTED_TICKET_MESSAGE =
  "Este chamado foi convertido em projeto e não pode ser reaberto. Registre o trabalho novo no projeto.";

export async function lockTicketClosure(
  tx: Tx,
  ticketId: string,
): Promise<void> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`ticket-closure:${ticketId}`})::bigint)`;
}

function doneStatusesOf(space: string) {
  return isSpaceId(space)
    ? getSpace(space).board.doneStatuses
    : (["DONE"] as const);
}

async function assertTasksAllowClose(tx: Tx, ticket: TicketRef) {
  const tasks = await tx.task.findMany({
    where: {
      ticketId: ticket.id,
      tenantId: ticket.tenantId,
      space: ticket.space,
      deletedAt: null,
    },
    select: { status: true },
  });
  if (!allTicketTasksAllowClose(tasks, doneStatusesOf(ticket.space))) {
    throw new ConflictError(TICKET_CLOSE_REQUIRES_TASKS_DONE);
  }
}

/** Pareceres das tarefas concluídas, na ordem de conclusão. */
export async function loadClosureReports(
  tx: Tx | typeof prisma,
  ticket: Pick<TicketRef, "id" | "tenantId" | "space">,
): Promise<ClosureReportItem[]> {
  const tasks = await tx.task.findMany({
    where: {
      ticketId: ticket.id,
      tenantId: ticket.tenantId,
      space: ticket.space,
      deletedAt: null,
      status: { in: [...doneStatusesOf(ticket.space)] },
      completionReport: { not: null },
    },
    orderBy: [{ completedAt: "asc" }, { createdAt: "asc" }],
    select: {
      id: true,
      title: true,
      completionReport: true,
      completedAt: true,
      assignee: { select: { name: true } },
    },
  });
  return tasks
    .filter((t) => Boolean(t.completionReport?.trim()))
    .map((t) => ({
      taskId: t.id,
      taskTitle: t.title,
      completionReport: (t.completionReport as string).trim(),
      assigneeName: t.assignee?.name ?? null,
      completedAt: t.completedAt ? t.completedAt.toISOString() : null,
    }));
}

export function parseReportSnapshot(raw: unknown): ClosureReportItem[] {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((item) => {
    const r = item as Partial<ClosureReportItem>;
    if (typeof r?.completionReport !== "string") return [];
    return [
      {
        taskId: String(r.taskId ?? ""),
        taskTitle: String(r.taskTitle ?? ""),
        completionReport: r.completionReport,
        assigneeName:
          typeof r.assigneeName === "string" ? r.assigneeName : null,
        completedAt: typeof r.completedAt === "string" ? r.completedAt : null,
      },
    ];
  });
}

async function trail(
  tx: Tx,
  ticket: TicketRef,
  type: CommercialEventType,
  message: string,
  metadata: Prisma.InputJsonObject,
  userId?: string | null,
): Promise<void> {
  await recordCommercialEventTx(tx, {
    tenantId: ticket.tenantId,
    space: ticket.space,
    ticketId: ticket.id,
    type,
    message,
    userId: userId ?? null,
    metadata: { code: ticket.code, ...metadata },
  });
}

export interface OpenedClosureCycle {
  cycleId: string;
  cycle: number;
}

/**
 * Abre o pedido de confirmação — chamado já em `RESOLVED` na mesma transação,
 * sob `lockTicketClosure`. Exige ao menos um parecer: sem ele não há o que o
 * solicitante confirmar.
 *
 * O prazo gravado aqui é o ESPERADO (2 dias úteis a partir da próxima
 * abertura do expediente, que é quando a fila comercial entrega); a entrega
 * real só pode estendê-lo (`markClosureConfirmationDelivered`), nunca
 * encurtá-lo.
 */
export async function openClosureCycle(
  tx: Tx,
  ticket: TicketRef,
  opts: { requestedById?: string | null; now: Date },
): Promise<OpenedClosureCycle> {
  const reports = await loadClosureReports(tx, ticket);
  if (reports.length === 0) {
    throw new BadRequestError(CLOSURE_REQUIRES_REPORT_MESSAGE);
  }
  const last = await tx.ticketClosureCycle.findFirst({
    where: { ticketId: ticket.id },
    orderBy: { cycle: "desc" },
    select: { cycle: true },
  });
  const cycle = (last?.cycle ?? 0) + 1;
  const calendar = await getTicketCalendar(tx);
  // Prazo e regra de contagem vêm da configuração do Space (padrão: 48h
  // úteis, o comportamento anterior).
  const autoConfig = await getClosureAutoConfig(
    ticket.tenantId,
    ticket.space,
    tx,
  );
  const deadlineAt = computeClosureDeadline(opts.now, autoConfig, calendar);

  const row = await tx.ticketClosureCycle.create({
    data: {
      tenantId: ticket.tenantId,
      space: ticket.space,
      ticketId: ticket.id,
      cycle,
      status: "AWAITING_REQUESTER",
      reportSnapshot: reports as unknown as Prisma.InputJsonValue,
      requestedAt: opts.now,
      requestedById: opts.requestedById ?? null,
      deadlineAt,
    },
    select: { id: true },
  });

  await trail(
    tx,
    ticket,
    "ticket.execution_completed",
    `Execução do chamado ${ticket.code} concluída.`,
    { cycle, taskIds: reports.map((r) => r.taskId) },
    opts.requestedById,
  );
  await trail(
    tx,
    ticket,
    "ticket.closure_confirmation_requested",
    `Confirmação da conclusão pedida ao solicitante (ciclo ${cycle}).`,
    {
      cycle,
      deadlineAt: deadlineAt?.toISOString() ?? null,
      calendarUnavailable: deadlineAt === null,
    },
    opts.requestedById,
  );
  return { cycleId: row.id, cycle };
}

/**
 * A equipe tirou o chamado de RESOLVED antes da resposta (tarefa nova ou
 * status manual): o pedido aberto deixa de valer — e o link junto, porque o
 * token só age com o ciclo aguardando. Nada é apagado.
 */
export async function supersedeAwaitingClosure(
  tx: Tx,
  ticket: TicketRef,
  opts: { reason: "NEW_TASK" | "STATUS_CHANGE"; actorId?: string | null },
): Promise<number> {
  const awaiting = await tx.ticketClosureCycle.findFirst({
    where: { ticketId: ticket.id, status: "AWAITING_REQUESTER" },
    select: { id: true, cycle: true },
  });
  if (!awaiting) return 0;
  const changed = await tx.ticketClosureCycle.updateMany({
    where: { id: awaiting.id, status: "AWAITING_REQUESTER" },
    data: { status: "SUPERSEDED" },
  });
  if (changed.count > 0) {
    await trail(
      tx,
      ticket,
      "ticket.closure_superseded",
      `Pedido de confirmação do ciclo ${awaiting.cycle} substituído: a equipe reabriu o chamado.`,
      { cycle: awaiting.cycle, reason: opts.reason },
      opts.actorId,
    );
  }
  return changed.count;
}

/**
 * Transição de status pedida pela equipe no painel. Chamar sob
 * `lockTicketClosure`, com `existing` relido depois do lock. Devolve o que
 * gravar no chamado ALÉM do novo status e o ciclo aberto, se houver.
 */
export async function applyManualStatusTransition(
  tx: Tx,
  existing: TicketRef & {
    status: TicketStatus;
    closureReason?: TicketClosureReason | null;
  },
  next: TicketStatus,
  opts: { actorId?: string | null; now: Date },
): Promise<{
  data: Prisma.TicketUpdateInput;
  opened: OpenedClosureCycle | null;
}> {
  if (next === existing.status) return { data: {}, opened: null };
  if (next === "CLOSED") throw new ConflictError(CLOSE_ONLY_BY_FLOW_MESSAGE);

  const data: Prisma.TicketUpdateInput = {};
  if (existing.status === "RESOLVED") {
    await supersedeAwaitingClosure(tx, existing, {
      reason: "STATUS_CHANGE",
      actorId: opts.actorId,
    });
  }
  if (existing.status === "CLOSED") {
    if (existing.closureReason === "CONVERTED_TO_PROJECT") {
      throw new ConflictError(CONVERTED_TICKET_MESSAGE);
    }
    data.closedAt = null;
    data.closureReason = null;
    await trail(
      tx,
      existing,
      "ticket.reopened",
      `Chamado ${existing.code} reaberto pela equipe.`,
      { source: "INTERNAL", from: existing.status, to: next },
      opts.actorId,
    );
  }

  let opened: OpenedClosureCycle | null = null;
  if (next === "RESOLVED") {
    await assertTasksAllowClose(tx, existing);
    opened = await openClosureCycle(tx, existing, {
      requestedById: opts.actorId,
      now: opts.now,
    });
  }
  return { data, opened };
}

// ---------------------------------------------------------------------------
// Link público de aceite/contestação
// ---------------------------------------------------------------------------

export interface ClosureRequestView {
  protocol: string;
  subject: string;
  /** Resumo do que foi pedido (texto do próprio solicitante, truncado). */
  requestSummary: string | null;
  reports: ClosureReportItem[];
  requestedAt: string;
  deadlineAt: string | null;
}

const REQUEST_SUMMARY_MAX = 300;

export function requestSummaryOf(description: string | null): string | null {
  const text = (description ?? "").replace(/\s+/g, " ").trim();
  if (!text) return null;
  return text.length > REQUEST_SUMMARY_MAX
    ? `${text.slice(0, REQUEST_SUMMARY_MAX - 1)}…`
    : text;
}

function looksLikeToken(token: string | null | undefined): token is string {
  return typeof token === "string" && token.length >= 32 && token.length <= 200;
}

const CYCLE_TICKET_SELECT = {
  id: true,
  tenantId: true,
  space: true,
  code: true,
  protocol: true,
  subject: true,
  type: true,
  description: true,
  status: true,
  priority: true,
  closedAt: true,
  deletedAt: true,
} as const;

type CycleWithTicket = TicketClosureCycle & {
  ticket: Prisma.TicketGetPayload<{ select: typeof CYCLE_TICKET_SELECT }>;
};

/** O ciclo e o chamado precisam contar a mesma história de escopo. */
function scopeOk(row: CycleWithTicket | null): row is CycleWithTicket {
  return Boolean(
    row &&
      !row.ticket.deletedAt &&
      row.tenantId === TICKETS_TENANT_ID &&
      row.ticket.tenantId === row.tenantId &&
      row.ticket.space === row.space,
  );
}

/** Leitura para a página — não altera nada. Detalhes só com link válido. */
export async function peekClosureToken(
  token: string | null | undefined,
  now: Date = new Date(),
): Promise<{ state: ClosureTokenState; view: ClosureRequestView | null }> {
  if (!looksLikeToken(token)) return { state: "NOT_FOUND", view: null };
  const row = await prisma.ticketClosureCycle.findUnique({
    where: { tokenHash: hashApprovalToken(token) },
    include: { ticket: { select: CYCLE_TICKET_SELECT } },
  });
  if (!scopeOk(row)) return { state: "NOT_FOUND", view: null };
  const state = closureTokenState(row, row.ticket.status, now);
  if (state !== "VALID") return { state, view: null };
  return {
    state,
    view: {
      protocol: displayProtocol(row.ticket),
      subject: row.ticket.subject?.trim() || row.ticket.type,
      requestSummary: requestSummaryOf(row.ticket.description),
      // Responsável é dado interno: nunca vai ao solicitante (política de
      // confidencialidade da execução). O snapshot histórico segue intacto.
      reports: parseReportSnapshot(row.reportSnapshot).map((r) => ({
        ...r,
        assigneeName: null,
      })),
      requestedAt: row.requestedAt.toISOString(),
      deadlineAt: row.deadlineAt ? row.deadlineAt.toISOString() : null,
    },
  };
}

export type ClosureResponseOutcome =
  | { outcome: "ACCEPTED"; ticketId: string; cycleId: string; closedAt: Date }
  | {
      outcome: "CONTESTED";
      ticketId: string;
      cycleId: string;
      contestedAt: Date;
      reopenSlaDueAt: Date | null;
    }
  | { outcome: Exclude<ClosureTokenState, "VALID"> };

/**
 * Resposta do solicitante pelo link. Atômica: token, ciclo, prazo, "ainda não
 * respondido" e "chamado ainda aguardando" são conferidos sob o lock do
 * chamado, e o ciclo só muda por compare-and-swap — duplo clique, replay e
 * requisições concorrentes produzem UMA resposta.
 */
export async function respondToClosure(input: {
  token: string;
  action: "ACCEPT" | "CONTEST";
  reason?: string | null;
  now?: Date;
}): Promise<ClosureResponseOutcome> {
  const now = input.now ?? new Date();
  // Valida o texto ANTES de tocar no banco: um motivo vazio nunca gasta o link.
  const reason =
    input.action === "CONTEST" ? normalizeContestReason(input.reason) : null;
  if (!looksLikeToken(input.token)) return { outcome: "NOT_FOUND" };
  const tokenHash = hashApprovalToken(input.token);

  const found = await prisma.ticketClosureCycle.findUnique({
    where: { tokenHash },
    select: { id: true, ticketId: true },
  });
  if (!found) return { outcome: "NOT_FOUND" };

  return prisma.$transaction(async (tx): Promise<ClosureResponseOutcome> => {
    await lockTicketClosure(tx, found.ticketId);
    const row = await tx.ticketClosureCycle.findFirst({
      where: { id: found.id, tokenHash },
      include: { ticket: { select: CYCLE_TICKET_SELECT } },
    });
    if (!scopeOk(row)) return { outcome: "NOT_FOUND" as const };
    const state = closureTokenState(row, row.ticket.status, now);
    if (state !== "VALID") return { outcome: state };
    const ticket = row.ticket;

    if (input.action === "ACCEPT") {
      const claimed = await tx.ticketClosureCycle.updateMany({
        where: { id: row.id, tokenHash, status: "AWAITING_REQUESTER" },
        data: {
          status: "ACCEPTED",
          respondedAt: now,
          closedAt: now,
          closureReason: "REQUESTER_ACCEPTED",
        },
      });
      if (claimed.count !== 1) return { outcome: "ANSWERED" as const };
      await tx.ticket.update({
        where: { id: ticket.id },
        data: {
          status: "CLOSED",
          closedAt: now,
          closureReason: "REQUESTER_ACCEPTED",
        },
      });
      await trail(
        tx,
        ticket,
        "ticket.requester_accepted",
        `Solicitante confirmou a conclusão do chamado ${ticket.code} (ciclo ${row.cycle}).`,
        { cycle: row.cycle },
      );
      await trail(
        tx,
        ticket,
        "ticket.closed",
        `Chamado ${ticket.code} encerrado — ${CLOSURE_REASON_LABELS.REQUESTER_ACCEPTED.toLowerCase()}.`,
        { cycle: row.cycle, closureReason: "REQUESTER_ACCEPTED" },
      );
      return {
        outcome: "ACCEPTED" as const,
        ticketId: ticket.id,
        cycleId: row.id,
        closedAt: now,
      };
    }

    const calendar = await getTicketCalendar(tx);
    const reopenSlaDueAt = businessDeadline(
      now,
      REOPEN_SLA_BUSINESS_DAYS,
      calendar,
    );
    const claimed = await tx.ticketClosureCycle.updateMany({
      where: { id: row.id, tokenHash, status: "AWAITING_REQUESTER" },
      data: {
        status: "CONTESTED",
        respondedAt: now,
        contestReason: reason,
        previousPriority: ticket.priority,
        reopenedAt: now,
        reopenSlaDueAt,
      },
    });
    if (claimed.count !== 1) return { outcome: "ANSWERED" as const };
    // Mesmo chamado, mesmo protocolo: volta à execução, urgente. A
    // classificação financeira (`billingKind`) não é tocada — a contestação
    // pode ser falha, garantia ou escopo novo, e quem decide é a triagem.
    await tx.ticket.update({
      where: { id: ticket.id },
      data: { status: "IN_PROGRESS", priority: "URGENT" },
    });
    await trail(
      tx,
      ticket,
      "ticket.requester_contested",
      `Solicitante pediu correção no chamado ${ticket.code} (ciclo ${row.cycle}).`,
      { cycle: row.cycle, reason },
    );
    await trail(
      tx,
      ticket,
      "ticket.reopened",
      `Chamado ${ticket.code} reaberto por contestação do solicitante.`,
      {
        cycle: row.cycle,
        source: "REQUESTER_CONTESTATION",
        reopenSlaDueAt: reopenSlaDueAt?.toISOString() ?? null,
        calendarUnavailable: reopenSlaDueAt === null,
      },
    );
    if (ticket.priority !== "URGENT") {
      await trail(
        tx,
        ticket,
        "ticket.priority_changed",
        `Prioridade do chamado ${ticket.code} elevada para urgente pela contestação.`,
        {
          from: ticket.priority,
          to: "URGENT",
          reason: "Contestação do solicitante",
          cycle: row.cycle,
        },
      );
    }
    return {
      outcome: "CONTESTED" as const,
      ticketId: ticket.id,
      cycleId: row.id,
      contestedAt: now,
      reopenSlaDueAt,
    };
  });
}

// ---------------------------------------------------------------------------
// Decisão do gestor
// ---------------------------------------------------------------------------

export type ManagerDecisionOutcome =
  | { outcome: "REOPEN_CONFIRMED"; ticketId: string; cycleId: string }
  | { outcome: "CLOSED"; ticketId: string; cycleId: string; closedAt: Date };

/**
 * A) confirmar a reabertura pedida numa contestação; B) encerrar com
 * justificativa — um pedido ainda aguardando, uma contestação pendente ou um
 * chamado RESOLVED anterior à 2D (sem ciclo). A autorização (papel) é da
 * rota; aqui o escopo (tenant + espaço) e as regras.
 */
export async function decideClosureAsManager(input: {
  ticketId: string;
  space: string;
  decision: TicketManagerDecision;
  justification?: string | null;
  actorId: string;
  now?: Date;
}): Promise<ManagerDecisionOutcome> {
  const now = input.now ?? new Date();
  const justification =
    input.decision === "CLOSE"
      ? normalizeManagerJustification(input.justification)
      : sanitizeFreeText(input.justification).slice(0, 1000) || null;

  return prisma.$transaction(async (tx): Promise<ManagerDecisionOutcome> => {
    await lockTicketClosure(tx, input.ticketId);
    const ticket = await tx.ticket.findFirst({
      where: {
        id: input.ticketId,
        tenantId: TICKETS_TENANT_ID,
        space: input.space,
        deletedAt: null,
      },
      select: {
        id: true,
        tenantId: true,
        space: true,
        code: true,
        protocol: true,
        status: true,
      },
    });
    if (!ticket) throw new NotFoundError("Chamado não encontrado");
    const latest = await tx.ticketClosureCycle.findFirst({
      where: { ticketId: ticket.id },
      orderBy: { cycle: "desc" },
    });
    const decisionData = {
      managerDecision: input.decision,
      managerDecisionAt: now,
      managerDecisionById: input.actorId,
      managerJustification: justification,
    };

    if (input.decision === "CONFIRM_REOPEN") {
      if (
        !latest ||
        latest.status !== "CONTESTED" ||
        latest.managerDecision ||
        ticket.status === "CLOSED" ||
        ticket.status === "CANCELLED"
      ) {
        throw new ConflictError("Não há contestação pendente de decisão.");
      }
      const claimed = await tx.ticketClosureCycle.updateMany({
        where: { id: latest.id, status: "CONTESTED", managerDecision: null },
        data: decisionData,
      });
      if (claimed.count !== 1) {
        throw new ConflictError("Não há contestação pendente de decisão.");
      }
      await trail(
        tx,
        ticket,
        "ticket.manager_decision",
        `Gestor confirmou a reabertura do chamado ${ticket.code} (ciclo ${latest.cycle}).`,
        { cycle: latest.cycle, decision: "CONFIRM_REOPEN" },
        input.actorId,
      );
      return {
        outcome: "REOPEN_CONFIRMED" as const,
        ticketId: ticket.id,
        cycleId: latest.id,
      };
    }

    if (ticket.status === "CLOSED" || ticket.status === "CANCELLED") {
      throw new ConflictError("O chamado já está encerrado.");
    }
    await assertTasksAllowClose(tx, ticket);

    const closeData = {
      ...decisionData,
      status: "MANAGER_CLOSED" as TicketClosureCycleStatus,
      closedAt: now,
      closureReason: "MANAGER_DECISION" as TicketClosureReason,
    };
    let cycleId: string;
    let cycleNumber: number;
    if (
      latest &&
      (latest.status === "AWAITING_REQUESTER" ||
        (latest.status === "CONTESTED" && !latest.managerDecision))
    ) {
      const claimed = await tx.ticketClosureCycle.updateMany({
        where: {
          id: latest.id,
          status: latest.status,
          managerDecision: null,
        },
        data: closeData,
      });
      if (claimed.count !== 1) {
        throw new ConflictError(
          "O ciclo mudou enquanto a decisão era gravada.",
        );
      }
      cycleId = latest.id;
      cycleNumber = latest.cycle;
    } else if (ticket.status === "RESOLVED") {
      // Resolvido antes da 2D: não há pedido aberto — o encerramento vira um
      // ciclo próprio, para o histórico ter o mesmo formato.
      const reports = await loadClosureReports(tx, ticket);
      cycleNumber = (latest?.cycle ?? 0) + 1;
      const created = await tx.ticketClosureCycle.create({
        data: {
          tenantId: ticket.tenantId,
          space: ticket.space,
          ticketId: ticket.id,
          cycle: cycleNumber,
          reportSnapshot: reports as unknown as Prisma.InputJsonValue,
          requestedAt: now,
          requestedById: input.actorId,
          ...closeData,
        },
        select: { id: true },
      });
      cycleId = created.id;
    } else {
      throw new ConflictError(
        "Nada a encerrar por decisão do gestor: o chamado não aguarda confirmação nem tem contestação pendente.",
      );
    }

    await tx.ticket.update({
      where: { id: ticket.id },
      data: {
        status: "CLOSED",
        closedAt: now,
        closureReason: "MANAGER_DECISION",
      },
    });
    await trail(
      tx,
      ticket,
      "ticket.manager_decision",
      `Gestor encerrou o chamado ${ticket.code} com justificativa (ciclo ${cycleNumber}).`,
      { cycle: cycleNumber, decision: "CLOSE", justification },
      input.actorId,
    );
    await trail(
      tx,
      ticket,
      "ticket.closed",
      `Chamado ${ticket.code} encerrado — ${CLOSURE_REASON_LABELS.MANAGER_DECISION.toLowerCase()}.`,
      { cycle: cycleNumber, closureReason: "MANAGER_DECISION" },
      input.actorId,
    );
    return {
      outcome: "CLOSED" as const,
      ticketId: ticket.id,
      cycleId,
      closedAt: now,
    };
  });
}

// ---------------------------------------------------------------------------
// Conversão do chamado em projeto
// ---------------------------------------------------------------------------

export type ConvertToProjectOutcome =
  | { outcome: "CONVERTED"; ticketId: string; projectPlanId: string }
  | { outcome: "ALREADY_CONVERTED"; ticketId: string; projectPlanId: string };

/**
 * Encerra o chamado como `CONVERTED_TO_PROJECT`. Exige que o projeto de
 * origem (`ProjectPlan.originTicketId`) já exista, no mesmo tenant, espaço e
 * cliente.
 *
 * Efeito financeiro (feito na LEITURA, em `faturamento-horas/collect.ts`,
 * sem reescrever nenhuma sessão): o chamado fica R$ 0 como chamado e as
 * sessões ainda NÃO faturadas passam a ser horas do projeto, com a taxa e a
 * modalidade do projeto e competência pela data de cada sessão. Sessão já
 * faturada continua faturada — a correção dela é o estorno do fechamento.
 *
 * Idempotente (repetir devolve `ALREADY_CONVERTED`) e serializado pela mesma
 * trava de encerramento do chamado. Autorização (papel) é da rota.
 */
export async function convertTicketToProject(input: {
  ticketId: string;
  space: string;
  actorId: string;
  now?: Date;
}): Promise<ConvertToProjectOutcome> {
  const now = input.now ?? new Date();
  return prisma.$transaction(async (tx): Promise<ConvertToProjectOutcome> => {
    await lockTicketClosure(tx, input.ticketId);
    const ticket = await tx.ticket.findFirst({
      where: {
        id: input.ticketId,
        tenantId: TICKETS_TENANT_ID,
        space: input.space,
        deletedAt: null,
      },
      select: {
        id: true,
        tenantId: true,
        space: true,
        code: true,
        protocol: true,
        status: true,
        clientId: true,
        closureReason: true,
      },
    });
    if (!ticket) throw new NotFoundError("Chamado não encontrado");

    const plan = await tx.projectPlan.findFirst({
      where: {
        originTicketId: ticket.id,
        tenantId: ticket.tenantId,
        space: ticket.space,
        deletedAt: null,
      },
      select: { id: true, clientId: true },
    });

    if (
      ticket.status === "CLOSED" &&
      ticket.closureReason === "CONVERTED_TO_PROJECT"
    ) {
      if (!plan) throw new ConflictError("Projeto de origem não encontrado.");
      return {
        outcome: "ALREADY_CONVERTED",
        ticketId: ticket.id,
        projectPlanId: plan.id,
      };
    }
    if (ticket.status === "CLOSED" || ticket.status === "CANCELLED") {
      throw new ConflictError(
        "O chamado já está encerrado ou cancelado e não pode ser convertido.",
      );
    }
    if (!plan) {
      throw new ConflictError(
        "Crie o projeto a partir deste chamado antes de convertê-lo.",
      );
    }
    if (!plan.clientId || plan.clientId !== ticket.clientId) {
      throw new ConflictError(
        "O projeto de origem precisa ser do mesmo cliente do chamado.",
      );
    }
    await assertTasksAllowClose(tx, ticket);

    if (ticket.status === "RESOLVED") {
      await supersedeAwaitingClosure(tx, ticket, {
        reason: "STATUS_CHANGE",
        actorId: input.actorId,
      });
    }
    // Atualização condicional: duas conversões concorrentes não gravam duas
    // vezes (a trava já serializa; isto é a segunda proteção).
    const claimed = await tx.ticket.updateMany({
      where: {
        id: ticket.id,
        status: {
          in: ["OPEN", "IN_QUEUE", "IN_PROGRESS", "WAITING", "RESOLVED"],
        },
      },
      data: {
        status: "CLOSED",
        closedAt: now,
        closureReason: "CONVERTED_TO_PROJECT",
      },
    });
    if (claimed.count !== 1) {
      throw new ConflictError("O chamado mudou — atualize a tela.");
    }
    await trail(
      tx,
      ticket,
      "ticket.closed",
      `Chamado ${ticket.code} encerrado — ${CLOSURE_REASON_LABELS.CONVERTED_TO_PROJECT.toLowerCase()}.`,
      { closureReason: "CONVERTED_TO_PROJECT", projectPlanId: plan.id },
      input.actorId,
    );
    return {
      outcome: "CONVERTED",
      ticketId: ticket.id,
      projectPlanId: plan.id,
    };
  });
}

// ---------------------------------------------------------------------------
// Encerramento automático (prazo vencido sem manifestação)
// ---------------------------------------------------------------------------

/**
 * Candidatos: aguardando, e-mail ENTREGUE, prazo vencido. Sem entrega não há
 * prazo correndo para o solicitante — nunca fecha quem nem recebeu o pedido.
 */
export async function listAutoCloseCandidates(
  now: Date,
  take: number,
): Promise<string[]> {
  const disabled = await listClosureAutoDisabledSpaces(TICKETS_TENANT_ID);
  const rows = await prisma.ticketClosureCycle.findMany({
    where: {
      tenantId: TICKETS_TENANT_ID,
      status: "AWAITING_REQUESTER",
      deliveredAt: { not: null },
      deadlineAt: { lte: now },
      ...(disabled.length ? { space: { notIn: disabled } } : {}),
      ticket: { status: "RESOLVED", deletedAt: null },
    },
    orderBy: { deadlineAt: "asc" },
    take,
    select: { id: true },
  });
  return rows.map((r) => r.id);
}

/**
 * Candidatos ao LEMBRETE: pedido entregue, ainda aguardando, sem lembrete,
 * faltando no máximo `reminderLeadMs` para o prazo, em Space com o
 * encerramento automático E o lembrete ligados.
 */
export async function listClosureReminderCandidates(
  now: Date,
  take: number,
): Promise<string[]> {
  const horizon = new Date(now.getTime() + 24 * 3_600_000);
  const rows = await prisma.ticketClosureCycle.findMany({
    where: {
      tenantId: TICKETS_TENANT_ID,
      status: "AWAITING_REQUESTER",
      deliveredAt: { not: null },
      reminderSentAt: null,
      deadlineAt: { gt: now, lte: horizon },
      ticket: { status: "RESOLVED", deletedAt: null },
    },
    orderBy: { deadlineAt: "asc" },
    take: take * 3,
    select: { id: true, space: true, deadlineAt: true },
  });
  const cache = new Map<
    string,
    Awaited<ReturnType<typeof getClosureAutoConfig>>
  >();
  const out: string[] = [];
  for (const r of rows) {
    let cfg = cache.get(r.space);
    if (!cfg) {
      cfg = await getClosureAutoConfig(TICKETS_TENANT_ID, r.space);
      cache.set(r.space, cfg);
    }
    if (!cfg.enabled || !cfg.reminderEnabled || !r.deadlineAt) continue;
    if (
      r.deadlineAt.getTime() - now.getTime() >
      reminderLeadMs(cfg.windowHours)
    ) {
      continue;
    }
    out.push(r.id);
    if (out.length >= take) break;
  }
  return out;
}

/**
 * Reserva ATÔMICA do lembrete: só uma varredura leva (`count === 1`). Gravar
 * antes de enviar garante no máximo UM lembrete por ciclo, mesmo com o
 * agendador rodando em paralelo.
 */
export async function claimClosureReminder(
  cycleId: string,
  now: Date,
): Promise<boolean> {
  const claimed = await prisma.ticketClosureCycle.updateMany({
    where: {
      id: cycleId,
      tenantId: TICKETS_TENANT_ID,
      status: "AWAITING_REQUESTER",
      deliveredAt: { not: null },
      reminderSentAt: null,
      deadlineAt: { gt: now },
    },
    data: { reminderSentAt: now },
  });
  return claimed.count === 1;
}

export function closureReminderEmailKey(cycleId: string): string {
  return `ticket.closure_reminder:${cycleId}`;
}

/**
 * Fecha UM ciclo vencido. Duas varreduras concorrentes disputam o mesmo
 * compare-and-swap: só uma fecha, a outra recebe `closed: false`.
 */
export async function autoCloseCycle(
  cycleId: string,
  now: Date,
): Promise<{ closed: false } | { closed: true; ticketId: string }> {
  const found = await prisma.ticketClosureCycle.findUnique({
    where: { id: cycleId },
    select: { ticketId: true },
  });
  if (!found) return { closed: false };

  return prisma.$transaction(async (tx) => {
    await lockTicketClosure(tx, found.ticketId);
    const row = await tx.ticketClosureCycle.findUnique({
      where: { id: cycleId },
      include: { ticket: { select: CYCLE_TICKET_SELECT } },
    });
    if (!scopeOk(row) || row.ticket.status !== "RESOLVED") {
      return { closed: false as const };
    }
    // O Space pode ter DESLIGADO o encerramento depois do pedido: nunca
    // fecha por silêncio num espaço que desligou.
    const autoConfig = await getClosureAutoConfig(
      row.ticket.tenantId,
      row.ticket.space,
      tx,
    );
    if (!autoConfig.enabled) return { closed: false as const };
    // Tarefa impeditiva (reaberta/nova) impede o encerramento.
    const openTasks = await tx.task.findMany({
      where: {
        ticketId: row.ticket.id,
        tenantId: row.ticket.tenantId,
        space: row.ticket.space,
        deletedAt: null,
      },
      select: { status: true },
    });
    if (
      !allTicketTasksAllowClose(openTasks, doneStatusesOf(row.ticket.space))
    ) {
      return { closed: false as const };
    }
    const claimed = await tx.ticketClosureCycle.updateMany({
      where: {
        id: cycleId,
        status: "AWAITING_REQUESTER",
        deliveredAt: { not: null },
        deadlineAt: { lte: now },
      },
      data: {
        status: "AUTO_CLOSED",
        closedAt: now,
        closureReason: "NO_REQUESTER_RESPONSE",
      },
    });
    if (claimed.count !== 1) return { closed: false as const };
    const ticket = row.ticket;
    await tx.ticket.update({
      where: { id: ticket.id },
      data: {
        status: "CLOSED",
        closedAt: now,
        closureReason: "NO_REQUESTER_RESPONSE",
      },
    });
    await trail(
      tx,
      ticket,
      "ticket.auto_closed",
      `Chamado ${ticket.code} encerrado automaticamente: prazo de manifestação vencido (ciclo ${row.cycle}).`,
      { cycle: row.cycle, deadlineAt: row.deadlineAt?.toISOString() ?? null },
    );
    await trail(
      tx,
      ticket,
      "ticket.closed",
      `Chamado ${ticket.code} encerrado — ${CLOSURE_REASON_LABELS.NO_REQUESTER_RESPONSE.toLowerCase()}.`,
      { cycle: row.cycle, closureReason: "NO_REQUESTER_RESPONSE" },
    );
    return { closed: true as const, ticketId: ticket.id };
  });
}

// ---------------------------------------------------------------------------
// Avaliação
// ---------------------------------------------------------------------------

export async function peekFeedbackToken(
  token: string | null | undefined,
  now: Date = new Date(),
): Promise<{
  state: FeedbackTokenState;
  view: { protocol: string; subject: string } | null;
}> {
  if (!looksLikeToken(token)) return { state: "NOT_FOUND", view: null };
  const row = await prisma.ticketClosureCycle.findUnique({
    where: { feedbackTokenHash: hashApprovalToken(token) },
    include: { ticket: { select: CYCLE_TICKET_SELECT } },
  });
  if (!scopeOk(row)) return { state: "NOT_FOUND", view: null };
  const state = feedbackTokenState(row, row.ticket, now);
  if (state !== "VALID") return { state, view: null };
  return {
    state,
    view: {
      protocol: displayProtocol(row.ticket),
      subject: row.ticket.subject?.trim() || row.ticket.type,
    },
  };
}

export type FeedbackOutcome =
  | { outcome: "SAVED"; ticketId: string }
  | { outcome: Exclude<FeedbackTokenState, "VALID"> };

/**
 * Uma avaliação por ciclo de encerramento. Não toca no chamado: nem status,
 * nem SLA, nem financeiro, nem o motivo do encerramento.
 */
export async function submitFeedback(input: {
  token: string;
  rating: number;
  comment?: string | null;
  now?: Date;
}): Promise<FeedbackOutcome> {
  const now = input.now ?? new Date();
  const feedback = normalizeFeedback(input);
  if (!looksLikeToken(input.token)) return { outcome: "NOT_FOUND" };
  const tokenHash = hashApprovalToken(input.token);
  const found = await prisma.ticketClosureCycle.findUnique({
    where: { feedbackTokenHash: tokenHash },
    select: { id: true, ticketId: true },
  });
  if (!found) return { outcome: "NOT_FOUND" };

  return prisma.$transaction(async (tx): Promise<FeedbackOutcome> => {
    await lockTicketClosure(tx, found.ticketId);
    const row = await tx.ticketClosureCycle.findFirst({
      where: { id: found.id, feedbackTokenHash: tokenHash },
      include: { ticket: { select: CYCLE_TICKET_SELECT } },
    });
    if (!scopeOk(row)) return { outcome: "NOT_FOUND" as const };
    const state = feedbackTokenState(row, row.ticket, now);
    if (state !== "VALID") return { outcome: state };
    const claimed = await tx.ticketClosureCycle.updateMany({
      where: { id: row.id, feedbackTokenHash: tokenHash, feedbackAt: null },
      data: {
        feedbackRating: feedback.rating,
        feedbackComment: feedback.comment,
        feedbackAt: now,
      },
    });
    if (claimed.count !== 1) return { outcome: "ALREADY_SENT" as const };
    await trail(
      tx,
      row.ticket,
      "ticket.feedback_received",
      `Avaliação recebida para o chamado ${row.ticket.code}: nota ${feedback.rating}.`,
      { cycle: row.cycle, rating: feedback.rating },
    );
    return { outcome: "SAVED" as const, ticketId: row.ticket.id };
  });
}

// ---------------------------------------------------------------------------
// Leitura para o painel
// ---------------------------------------------------------------------------

export interface TicketClosureCycleDTO {
  id: string;
  cycle: number;
  status: TicketClosureCycleStatus;
  statusLabel: string;
  reports: ClosureReportItem[];
  requestedAt: string;
  deliveredAt: string | null;
  deadlineAt: string | null;
  respondedAt: string | null;
  contestReason: string | null;
  previousPriority: Priority | null;
  reopenedAt: string | null;
  reopenSlaDueAt: string | null;
  managerDecision: TicketManagerDecision | null;
  managerDecisionAt: string | null;
  managerDecisionByName: string | null;
  managerJustification: string | null;
  closedAt: string | null;
  closureReason: TicketClosureReason | null;
  closureReasonLabel: string | null;
  feedbackRating: number | null;
  feedbackComment: string | null;
  feedbackAt: string | null;
  /** Situação do e-mail com os botões (fila de horário comercial). */
  confirmationEmail: {
    status: string;
    scheduledFor: string;
    sentAt: string | null;
    lastError: string | null;
  } | null;
}

const iso = (d: Date | null) => (d ? d.toISOString() : null);

/** Ciclos de um chamado JÁ escopado pelo chamador (tenant + espaço). */
export async function listTicketClosureCycles(ticket: {
  id: string;
  tenantId: string;
  space: string;
}): Promise<TicketClosureCycleDTO[]> {
  const rows = await prisma.ticketClosureCycle.findMany({
    where: {
      ticketId: ticket.id,
      tenantId: ticket.tenantId,
      space: ticket.space,
    },
    orderBy: { cycle: "asc" },
  });
  if (rows.length === 0) return [];

  const managerIds = [
    ...new Set(rows.map((r) => r.managerDecisionById).filter(Boolean)),
  ] as string[];
  const managers = managerIds.length
    ? await prisma.user.findMany({
        where: { id: { in: managerIds } },
        select: { id: true, name: true },
      })
    : [];
  const managerName = new Map(managers.map((m) => [m.id, m.name]));

  const emails = await prisma.emailDeliveryQueue.findMany({
    where: {
      tenantId: ticket.tenantId,
      space: ticket.space,
      idempotencyKey: {
        in: rows.map((r) => closureConfirmationEmailKey(r.id)),
      },
    },
    select: {
      idempotencyKey: true,
      status: true,
      scheduledFor: true,
      sentAt: true,
      lastError: true,
    },
  });
  const emailByKey = new Map(emails.map((e) => [e.idempotencyKey, e]));

  return rows.map((r) => {
    const email = emailByKey.get(closureConfirmationEmailKey(r.id));
    return {
      id: r.id,
      cycle: r.cycle,
      status: r.status,
      statusLabel: CLOSURE_CYCLE_STATUS_LABELS[r.status],
      reports: parseReportSnapshot(r.reportSnapshot),
      requestedAt: r.requestedAt.toISOString(),
      deliveredAt: iso(r.deliveredAt),
      deadlineAt: iso(r.deadlineAt),
      respondedAt: iso(r.respondedAt),
      contestReason: r.contestReason,
      previousPriority: r.previousPriority,
      reopenedAt: iso(r.reopenedAt),
      reopenSlaDueAt: iso(r.reopenSlaDueAt),
      managerDecision: r.managerDecision,
      managerDecisionAt: iso(r.managerDecisionAt),
      managerDecisionByName: r.managerDecisionById
        ? (managerName.get(r.managerDecisionById) ?? null)
        : null,
      managerJustification: r.managerJustification,
      closedAt: iso(r.closedAt),
      closureReason: r.closureReason,
      closureReasonLabel: r.closureReason
        ? CLOSURE_REASON_LABELS[r.closureReason]
        : null,
      feedbackRating: r.feedbackRating,
      feedbackComment: r.feedbackComment,
      feedbackAt: iso(r.feedbackAt),
      confirmationEmail: email
        ? {
            status: email.status,
            scheduledFor: email.scheduledFor.toISOString(),
            sentAt: iso(email.sentAt),
            lastError: email.lastError,
          }
        : null,
    };
  });
}

/** Token forte, cru — só viaja no e-mail; o banco guarda o hash. */
export function newActionToken(): { token: string; hash: string } {
  const token = crypto.randomBytes(32).toString("hex");
  return { token, hash: hashApprovalToken(token) };
}
