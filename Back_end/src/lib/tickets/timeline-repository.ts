/**
 * Carrega as fontes do histórico do chamado e entrega a timeline montada.
 *
 * Escopo: tenant dos Tickets + espaço ATIVO + soft delete, conferidos no
 * Ticket; as fontes seguintes são buscadas por `ticketId` E pelo mesmo
 * tenant/espaço — um id de outro espaço nunca devolve nada (404, não 403).
 * Uma consulta por fonte, todas em paralelo: nada de N+1.
 */

import { prisma } from "@backend/lib/prisma";
import { getActiveSpaceId } from "@backend/lib/spaces/server";
import { EMAIL_EVENTS, isEmailEventKey } from "@backend/lib/email/events";
import { TICKETS_TENANT_ID as TENANT_ID } from "./scope";
import { displayProtocol } from "./protocol";
import { DEFAULT_DECISION_TIMEZONE } from "./approval-decision";
import {
  buildTicketTimeline,
  toRequesterTimeline,
  type TicketTimelineItem,
  type TimelineBillingRunInput,
  type TimelineSources,
} from "./timeline";

/** Limites por fonte — o histórico de um chamado, não um relatório. */
const MAX_EVENTS = 500;
const MAX_TIME_ENTRIES = 3000;
const MAX_QUEUED_EMAILS = 100;
const MAX_BILLING_LINES = 3000;

export interface TicketTimelineHeader {
  id: string;
  protocol: string;
  subject: string;
  status: string;
  priority: string;
  requesterName: string;
  clientName: string | null;
  createdAt: string;
  closedAt: string | null;
  closureReason: string | null;
  triageDueAt: string | null;
  triagedAt: string | null;
  slaStartDueAt: string | null;
  billingKind: string;
  /** Soma dos apontamentos HUMANOS (segundos). */
  humanSeconds: number;
  completionReports: Array<{ taskTitle: string; report: string }>;
}

export interface TicketTimelineResult {
  header: TicketTimelineHeader;
  items: TicketTimelineItem[];
}

export async function loadTicketTimelineSources(
  ticketId: string,
  opts: { canSeeFinance: boolean },
): Promise<{ sources: TimelineSources; header: TicketTimelineHeader } | null> {
  const space = await getActiveSpaceId();
  const ticket = await prisma.ticket.findFirst({
    where: { id: ticketId, tenantId: TENANT_ID, space, deletedAt: null },
    select: {
      id: true,
      code: true,
      protocol: true,
      subject: true,
      status: true,
      priority: true,
      requesterName: true,
      source: true,
      clientId: true,
      createdAt: true,
      triageDueAt: true,
      triagedAt: true,
      triagedById: true,
      billingKind: true,
      billingDecisionAt: true,
      billingDecisionById: true,
      billingReason: true,
      hourlyRateCentsSnapshot: true,
      estimatedAmountCents: true,
      slaStartDueAt: true,
      closedAt: true,
      closureReason: true,
    },
  });
  if (!ticket) return null;

  const scope = { tenantId: TENANT_ID, space };
  const tasksPromise = prisma.task.findMany({
    where: { ...scope, ticketId: ticket.id, deletedAt: null },
    orderBy: { createdAt: "asc" },
    select: {
      id: true,
      title: true,
      createdAt: true,
      startedAt: true,
      completedAt: true,
      completionReport: true,
      assignee: { select: { name: true } },
    },
  });

  const [client, events, cycles, tasks, ticketEmails, queued, billingLines] =
    await Promise.all([
      ticket.clientId
        ? prisma.client.findFirst({
            where: { id: ticket.clientId, ...scope },
            select: { companyName: true },
          })
        : null,
      prisma.commercialFlowEvent.findMany({
        where: { ...scope, ticketId: ticket.id },
        orderBy: { createdAt: "asc" },
        take: MAX_EVENTS,
        select: {
          id: true,
          type: true,
          message: true,
          metadata: true,
          createdAt: true,
          createdById: true,
        },
      }),
      prisma.ticketClosureCycle.findMany({
        where: { ...scope, ticketId: ticket.id },
        orderBy: { cycle: "asc" },
        select: {
          id: true,
          cycle: true,
          status: true,
          requestedAt: true,
          requestedById: true,
          deliveredAt: true,
          deadlineAt: true,
          respondedAt: true,
          contestReason: true,
          reopenSlaDueAt: true,
          managerDecision: true,
          managerDecisionAt: true,
          managerDecisionById: true,
          managerJustification: true,
          closedAt: true,
          closureReason: true,
          feedbackRating: true,
          feedbackComment: true,
          feedbackAt: true,
        },
      }),
      tasksPromise,
      prisma.ticketEmailDelivery.findMany({
        where: { ticketId: ticket.id },
        select: {
          id: true,
          kind: true,
          status: true,
          sentAt: true,
          attemptedAt: true,
          createdAt: true,
        },
      }),
      prisma.emailDeliveryQueue.findMany({
        where: { ...scope, ticketId: ticket.id },
        orderBy: { createdAt: "asc" },
        take: MAX_QUEUED_EMAILS,
        // Nunca `payload` nem `recipientHint`: o histórico mostra que houve
        // o envio, não o conteúdo nem o destinatário.
        select: {
          id: true,
          eventKey: true,
          status: true,
          sentAt: true,
          createdAt: true,
        },
      }),
      // BillingRun exige Cliente: sem cliente não há linha de fechamento.
      opts.canSeeFinance && ticket.clientId
        ? prisma.billingLine.findMany({
            where: { ...scope, clientId: ticket.clientId, ticketId: ticket.id },
            take: MAX_BILLING_LINES,
            select: {
              billingRunId: true,
              workedSeconds: true,
              amountCents: true,
              billable: true,
              releasedAt: true,
              billingRun: {
                select: {
                  status: true,
                  createdAt: true,
                  finalizedAt: true,
                  invoicedAt: true,
                  cancelledAt: true,
                },
              },
            },
          })
        : null,
    ]);

  const taskIds = tasks.map((t) => t.id);
  const humanWhere = {
    ...scope,
    taskId: { in: taskIds },
    executor: "HUMAN" as const,
  };
  const [timeEntries, humanTotal] =
    taskIds.length > 0
      ? await Promise.all([
          prisma.taskTimeEntry.findMany({
            where: humanWhere,
            orderBy: { startedAt: "asc" },
            take: MAX_TIME_ENTRIES,
            select: {
              taskId: true,
              performedById: true,
              seconds: true,
              startedAt: true,
              endedAt: true,
            },
          }),
          prisma.taskTimeEntry.aggregate({
            where: humanWhere,
            _sum: { seconds: true },
          }),
        ])
      : [[], null];

  const userIds = new Set<string>();
  for (const e of events) if (e.createdById) userIds.add(e.createdById);
  for (const c of cycles) {
    if (c.requestedById) userIds.add(c.requestedById);
    if (c.managerDecisionById) userIds.add(c.managerDecisionById);
  }
  for (const t of timeEntries)
    if (t.performedById) userIds.add(t.performedById);
  if (ticket.triagedById) userIds.add(ticket.triagedById);
  if (ticket.billingDecisionById) userIds.add(ticket.billingDecisionById);
  const users =
    userIds.size > 0
      ? await prisma.user.findMany({
          where: { id: { in: [...userIds] } },
          select: { id: true, name: true },
        })
      : [];

  let billingRuns: TimelineBillingRunInput[] | null = null;
  if (billingLines) {
    const byRun = new Map<string, TimelineBillingRunInput>();
    for (const l of billingLines) {
      const cur =
        byRun.get(l.billingRunId) ??
        ({
          runId: l.billingRunId,
          status: l.billingRun.status,
          createdAt: l.billingRun.createdAt,
          finalizedAt: l.billingRun.finalizedAt,
          invoicedAt: l.billingRun.invoicedAt,
          cancelledAt: l.billingRun.cancelledAt,
          billableSeconds: 0,
          nonBillableSeconds: 0,
          amountCents: 0,
          released: false,
        } satisfies TimelineBillingRunInput);
      const secs = l.workedSeconds ?? 0;
      if (l.billable) {
        cur.billableSeconds += secs;
        cur.amountCents += l.amountCents;
      } else {
        cur.nonBillableSeconds += secs;
      }
      if (l.releasedAt) cur.released = true;
      byRun.set(l.billingRunId, cur);
    }
    billingRuns = [...byRun.values()];
  }

  const sources: TimelineSources = {
    ticket,
    events,
    cycles,
    tasks: tasks.map((t) => ({
      id: t.id,
      title: t.title,
      createdAt: t.createdAt,
      startedAt: t.startedAt,
      completedAt: t.completedAt,
      assigneeName: t.assignee?.name ?? null,
    })),
    timeEntries,
    ticketEmails,
    queuedEmails: queued.map((q) => ({
      id: q.id,
      eventKey: q.eventKey,
      eventLabel: isEmailEventKey(q.eventKey)
        ? EMAIL_EVENTS[q.eventKey].label
        : "E-mail",
      status: q.status,
      sentAt: q.sentAt,
      createdAt: q.createdAt,
    })),
    billingRuns,
    userNames: new Map(users.map((u) => [u.id, u.name])),
    canSeeFinance: opts.canSeeFinance,
    timeZone: DEFAULT_DECISION_TIMEZONE,
  };

  const header: TicketTimelineHeader = {
    id: ticket.id,
    protocol: displayProtocol(ticket),
    subject: ticket.subject ?? "",
    status: ticket.status,
    priority: ticket.priority,
    requesterName: ticket.requesterName,
    clientName: client?.companyName ?? null,
    createdAt: ticket.createdAt.toISOString(),
    closedAt: ticket.closedAt?.toISOString() ?? null,
    closureReason: ticket.closureReason,
    triageDueAt: ticket.triageDueAt?.toISOString() ?? null,
    triagedAt: ticket.triagedAt?.toISOString() ?? null,
    slaStartDueAt: ticket.slaStartDueAt?.toISOString() ?? null,
    billingKind: ticket.billingKind,
    humanSeconds: humanTotal?._sum.seconds ?? 0,
    completionReports: tasks
      .filter((t) => t.completionReport && t.completionReport.trim() !== "")
      .map((t) => ({
        taskTitle: t.title,
        report: t.completionReport as string,
      })),
  };

  return { sources, header };
}

/** Timeline da equipe (painel). `null` quando o chamado não está no escopo. */
export async function getTicketTimeline(
  ticketId: string,
  opts: { canSeeFinance: boolean },
): Promise<TicketTimelineResult | null> {
  const loaded = await loadTicketTimelineSources(ticketId, opts);
  if (!loaded) return null;
  return { header: loaded.header, items: buildTicketTimeline(loaded.sources) };
}

/** Timeline na visão do solicitante — sempre sem Financeiro. */
export async function getRequesterTicketTimeline(
  ticketId: string,
): Promise<TicketTimelineItem[] | null> {
  const loaded = await loadTicketTimelineSources(ticketId, {
    canSeeFinance: false,
  });
  if (!loaded) return null;
  return toRequesterTimeline(loaded.sources);
}
