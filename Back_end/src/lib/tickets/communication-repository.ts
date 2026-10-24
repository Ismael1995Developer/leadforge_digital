/**
 * Comunicação manual ao solicitante (2E): prévia, envio e histórico.
 *
 * Reaproveita a Central de E-mails: evento `ticket.client_response`
 * (NO_CC, horário comercial) via `sendAutomaticEmail`, que grava na
 * `EmailDeliveryQueue` e só chama o SMTP dentro do expediente. O destinatário
 * é SEMPRE o solicitante do chamado, resolvido aqui e de novo no envio.
 *
 * Escopo: tenant dos Tickets + espaço ativo + soft delete — id de outro
 * espaço é 404. A trilha (`ticket.communication_sent`) guarda só modelo,
 * situação e id da fila: nunca o texto, o destinatário ou o payload.
 */

import { prisma } from "@backend/lib/prisma";
import { BadRequestError, NotFoundError } from "@backend/lib/api";
import { getActiveSpaceId } from "@backend/lib/spaces/server";
import { getSpace } from "@backend/lib/spaces/config";
import { sendAutomaticEmail } from "@backend/lib/email/automatic-delivery";
import { EMAIL_EVENTS } from "@backend/lib/email/events";
import { PRIORITY_LABELS } from "@backend/lib/tarefas/types";
import { TICKETS_TENANT_ID as TENANT_ID } from "./scope";
import { TICKET_STATUS_LABELS } from "./types";
import { CLOSURE_REASON_LABELS } from "./closure";
import { displayProtocol } from "./protocol";
import { DEFAULT_DECISION_TIMEZONE } from "./approval-decision";
import { isDeliverableEmail } from "./closure-notify";
import { logTicketEvent } from "./repository";
import { QUEUE_STATUS } from "./timeline";
import {
  COMMUNICATION_EVENT_KEY,
  COMMUNICATION_TEMPLATES,
  communicationValues,
  getCommunicationTemplate,
  listCommunicationVariables,
  maskRecipient,
  renderCommunication,
} from "./communication";

const MAX_HISTORY = 50;

async function loadCommunicationContext(ticketId: string, now: Date) {
  const space = await getActiveSpaceId();
  const ticket = await prisma.ticket.findFirst({
    where: { id: ticketId, tenantId: TENANT_ID, space, deletedAt: null },
    select: {
      id: true,
      code: true,
      protocol: true,
      subject: true,
      type: true,
      status: true,
      priority: true,
      requesterName: true,
      requesterEmail: true,
      clientId: true,
      taskId: true,
      slaStartDueAt: true,
      closureReason: true,
    },
  });
  if (!ticket) throw new NotFoundError("Chamado não encontrado.");

  const scope = { tenantId: TENANT_ID, space };
  const [client, tasks, contested] = await Promise.all([
    ticket.clientId
      ? prisma.client.findFirst({
          where: { id: ticket.clientId, ...scope },
          select: { companyName: true },
        })
      : null,
    prisma.task.findMany({
      where: { ...scope, ticketId: ticket.id, deletedAt: null },
      orderBy: { createdAt: "asc" },
      take: 50,
      select: {
        id: true,
        completionReport: true,
        assignee: { select: { name: true } },
      },
    }),
    prisma.ticketClosureCycle.findFirst({
      where: { ...scope, ticketId: ticket.id, contestReason: { not: null } },
      orderBy: { cycle: "desc" },
      select: { reopenSlaDueAt: true },
    }),
  ]);

  const main = tasks.find((t) => t.id === ticket.taskId) ?? null;
  const reports = tasks
    .map((t) => t.completionReport?.trim())
    .filter((r): r is string => Boolean(r));
  const protocol = displayProtocol(ticket);
  const title = ticket.subject?.trim() || ticket.type;
  const values = communicationValues({
    protocol,
    title,
    statusLabel: TICKET_STATUS_LABELS[ticket.status],
    priorityLabel: PRIORITY_LABELS[ticket.priority],
    requesterName: ticket.requesterName,
    assigneeName: main?.assignee?.name ?? null,
    slaDueAt: ticket.slaStartDueAt,
    reopenSlaDueAt: contested?.reopenSlaDueAt ?? null,
    completionReport: reports.length ? reports.join("\n\n") : null,
    closureReasonLabel: ticket.closureReason
      ? CLOSURE_REASON_LABELS[ticket.closureReason]
      : null,
    clientName: client?.companyName ?? null,
    spaceName: getSpace(space).name,
    today: now,
    timeZone: DEFAULT_DECISION_TIMEZONE,
  });
  return {
    space,
    ticket,
    values,
    layout: { brandName: getSpace(space).name, protocol, title },
  };
}

function templateOrThrow(id: string) {
  const template = getCommunicationTemplate(id);
  if (!template) throw new BadRequestError("Modelo de mensagem desconhecido.");
  return template;
}

export interface CommunicationHistoryItem {
  id: string;
  channel: "E-mail";
  type: string;
  templateLabel: string | null;
  recipient: string;
  author: string | null;
  createdAt: string;
  scheduledFor: string;
  sentAt: string | null;
  status: string;
  statusLabel: string;
}

export interface TicketCommunicationDTO {
  recipient: string;
  hasDeliverableRecipient: boolean;
  templates: Array<{
    id: string;
    label: string;
    subject: string;
    body: string;
  }>;
  variables: Array<{ key: string; label: string }>;
  history: CommunicationHistoryItem[];
}

/** Modelos, variáveis e histórico (fila + trilha), sem payload nem token. */
export async function getTicketCommunication(
  ticketId: string,
): Promise<TicketCommunicationDTO> {
  const space = await getActiveSpaceId();
  const ticket = await prisma.ticket.findFirst({
    where: { id: ticketId, tenantId: TENANT_ID, space, deletedAt: null },
    select: { id: true, requesterEmail: true },
  });
  if (!ticket) throw new NotFoundError("Chamado não encontrado.");
  const scope = { tenantId: TENANT_ID, space, ticketId: ticket.id };

  const [queued, events] = await Promise.all([
    prisma.emailDeliveryQueue.findMany({
      where: { ...scope, eventKey: COMMUNICATION_EVENT_KEY },
      orderBy: { createdAt: "desc" },
      take: MAX_HISTORY,
      select: {
        id: true,
        status: true,
        createdAt: true,
        scheduledFor: true,
        sentAt: true,
      },
    }),
    prisma.commercialFlowEvent.findMany({
      where: { ...scope, type: "ticket.communication_sent" },
      orderBy: { createdAt: "desc" },
      take: MAX_HISTORY,
      select: { metadata: true, createdById: true },
    }),
  ]);

  const byQueue = new Map<
    string,
    { templateLabel: string | null; authorId: string | null }
  >();
  for (const e of events) {
    const meta =
      e.metadata && typeof e.metadata === "object" && !Array.isArray(e.metadata)
        ? (e.metadata as Record<string, unknown>)
        : {};
    if (typeof meta.queueId === "string" && !byQueue.has(meta.queueId)) {
      byQueue.set(meta.queueId, {
        templateLabel:
          typeof meta.templateLabel === "string" ? meta.templateLabel : null,
        authorId: e.createdById,
      });
    }
  }
  const authorIds = [
    ...new Set([...byQueue.values()].map((v) => v.authorId).filter(Boolean)),
  ] as string[];
  const users = authorIds.length
    ? await prisma.user.findMany({
        where: { id: { in: authorIds } },
        select: { id: true, name: true },
      })
    : [];
  const names = new Map(users.map((u) => [u.id, u.name]));
  const recipient = maskRecipient(ticket.requesterEmail);

  return {
    recipient,
    hasDeliverableRecipient: isDeliverableEmail(ticket.requesterEmail),
    templates: COMMUNICATION_TEMPLATES.map((t) => ({
      id: t.id,
      label: t.label,
      subject: t.subject,
      body: t.body,
    })),
    variables: listCommunicationVariables(),
    history: queued.map((q) => {
      const trail = byQueue.get(q.id);
      return {
        id: q.id,
        channel: "E-mail" as const,
        type: EMAIL_EVENTS[COMMUNICATION_EVENT_KEY].label,
        templateLabel: trail?.templateLabel ?? null,
        recipient,
        author: trail?.authorId
          ? (names.get(trail.authorId) ?? "Usuário removido")
          : null,
        createdAt: q.createdAt.toISOString(),
        scheduledFor: q.scheduledFor.toISOString(),
        sentAt: q.sentAt?.toISOString() ?? null,
        status: q.status,
        statusLabel: QUEUE_STATUS[q.status] ?? q.status,
      };
    }),
  };
}

/** Prévia: mesma validação do envio, nada é gravado. */
export async function previewTicketCommunication(
  ticketId: string,
  input: { templateId: string; subject: string; body: string },
  now: Date = new Date(),
): Promise<{ subject: string; text: string; recipient: string }> {
  templateOrThrow(input.templateId);
  const ctx = await loadCommunicationContext(ticketId, now);
  const rendered = renderCommunication(input, ctx.values, ctx.layout);
  return {
    subject: rendered.subject,
    text: rendered.text,
    recipient: maskRecipient(ctx.ticket.requesterEmail),
  };
}

export type CommunicationOutcome = "SENT" | "QUEUED" | "FAILED" | "SKIPPED";

/**
 * Envia (ou agenda) a mensagem. Idempotente por `requestId`: duplo clique
 * ou reenvio do mesmo pedido reaproveita a mesma linha da fila e não grava
 * um segundo evento na trilha.
 */
export async function sendTicketCommunication(
  ticketId: string,
  input: {
    templateId: string;
    subject: string;
    body: string;
    requestId: string;
  },
  actor: { id: string },
  now: Date = new Date(),
): Promise<{ outcome: CommunicationOutcome; scheduledFor: string | null }> {
  const template = templateOrThrow(input.templateId);
  const ctx = await loadCommunicationContext(ticketId, now);
  const to = ctx.ticket.requesterEmail?.trim() ?? "";
  if (!isDeliverableEmail(to)) {
    throw new BadRequestError(
      "O solicitante não tem um e-mail válido cadastrado.",
    );
  }
  const rendered = renderCommunication(input, ctx.values, ctx.layout);
  const idempotencyKey = `ticket-communication:${ctx.ticket.id}:${input.requestId}`;

  const result = await sendAutomaticEmail({
    eventKey: COMMUNICATION_EVENT_KEY,
    tenantId: TENANT_ID,
    space: ctx.space,
    idempotencyKey,
    eventOccurredAt: now,
    clientId: ctx.ticket.clientId,
    ticketId: ctx.ticket.id,
    to,
    subject: rendered.subject,
    html: rendered.html,
    recipientHint: { kind: "ticket_requester", ticketId: ctx.ticket.id },
    now,
  });

  const queue = await prisma.emailDeliveryQueue.findUnique({
    where: {
      tenantId_space_idempotencyKey: {
        tenantId: TENANT_ID,
        space: ctx.space,
        idempotencyKey,
      },
    },
    select: { id: true },
  });
  const already = await prisma.commercialFlowEvent.findFirst({
    where: {
      tenantId: TENANT_ID,
      space: ctx.space,
      ticketId: ctx.ticket.id,
      type: "ticket.communication_sent",
      metadata: { path: ["requestId"], equals: input.requestId },
    },
    select: { id: true },
  });
  if (!already) {
    await logTicketEvent({
      space: ctx.space,
      ticketId: ctx.ticket.id,
      type: "ticket.communication_sent",
      message: `Mensagem "${template.label}" enviada ao solicitante do chamado ${ctx.layout.protocol}.`,
      userId: actor.id,
      metadata: {
        templateId: template.id,
        templateLabel: template.label,
        outcome: result.kind,
        queueId: queue?.id ?? null,
        requestId: input.requestId,
      },
    });
  }

  return {
    outcome: result.kind,
    scheduledFor: result.kind === "QUEUED" ? result.scheduledFor : null,
  };
}
