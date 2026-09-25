/**
 * Disparo best-effort de `ticket.execution_completed` ao RESOLVER o Ticket.
 * Idempotência: CommercialFlowEvent por ticketId + closedAt (ISO).
 * SMTP NUNCA desfaz o fechamento.
 */

import { prisma } from "@/lib/prisma";
import { getSpace, isSpaceId } from "@/lib/spaces/config";
import { sendAutomaticEmail } from "@/lib/email/automatic-delivery";
import { logCommercialEvent } from "@/lib/comercial/eventos";
import { logWarn } from "@/lib/observability/logger";
import { displayProtocol } from "@/lib/tickets/protocol";
import { renderTicketExecutionCompletedEmail } from "./execution-completed-email";

const EVENT_TYPE = "ticket.execution_completed" as const;

function completedAtLabel(d: Date): string {
  return d.toLocaleString("pt-BR", {
    timeZone: "America/Sao_Paulo",
    dateStyle: "short",
    timeStyle: "short",
  });
}

function isValidEmail(raw: string | null | undefined): boolean {
  const e = raw?.trim() ?? "";
  if (!e || e.length > 254) return false;
  if (/[\r\n]/.test(e)) return false;
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e);
}

async function alreadyClaimed(
  tenantId: string,
  space: string,
  ticketId: string,
  closedAtIso: string,
): Promise<boolean> {
  const row = await prisma.commercialFlowEvent.findFirst({
    where: {
      tenantId,
      space,
      type: EVENT_TYPE,
      ticketId,
      metadata: { path: ["closedAt"], equals: closedAtIso },
    },
    select: { id: true },
  });
  return Boolean(row);
}

/**
 * Envia o(s) parecer(es) ao solicitante quando o chamado é resolvido.
 * Nunca lança. Pré-condição: Ticket já em RESOLVED/CLOSED.
 */
export async function notifyTicketExecutionCompleted(
  ticketId: string,
  closedAt: Date = new Date(),
): Promise<void> {
  try {
    const ticket = await prisma.ticket.findFirst({
      where: { id: ticketId, deletedAt: null },
    });
    if (!ticket) return;
    if (ticket.status !== "RESOLVED" && ticket.status !== "CLOSED") return;

    const closedAtIso = closedAt.toISOString();
    if (
      await alreadyClaimed(
        ticket.tenantId,
        ticket.space,
        ticket.id,
        closedAtIso,
      )
    )
      return;

    const doneStatuses = isSpaceId(ticket.space)
      ? getSpace(ticket.space).board.doneStatuses
      : (["DONE"] as const);

    const tasks = await prisma.task.findMany({
      where: {
        ticketId: ticket.id,
        tenantId: ticket.tenantId,
        space: ticket.space,
        deletedAt: null,
        status: { in: [...doneStatuses] },
        completionReport: { not: null },
      },
      orderBy: { completedAt: "asc" },
      include: { assignee: { select: { name: true } } },
    });

    const reports = tasks
      .filter((t) => Boolean(t.completionReport?.trim()))
      .map((t) => ({
        taskTitle: t.title,
        completionReport: (t.completionReport as string).trim(),
        assigneeName: t.assignee?.name ?? null,
        completedAtLabel: completedAtLabel(t.completedAt ?? closedAt),
      }));

    await logCommercialEvent({
      tenantId: ticket.tenantId,
      space: ticket.space,
      type: EVENT_TYPE,
      ticketId: ticket.id,
      message: "Chamado resolvido — parecer enviado ao solicitante.",
      metadata: {
        ticketId: ticket.id,
        closedAt: closedAtIso,
        taskIds: tasks.map((t) => t.id),
      },
    });

    if (!isValidEmail(ticket.requesterEmail)) {
      await logWarn({
        scope: "tickets",
        action: "execution-completed-email",
        message:
          "Solicitante sem e-mail válido — Ticket resolvido preservado, envio omitido.",
        tenantId: ticket.tenantId,
        space: ticket.space,
        metadata: { ticketId: ticket.id },
      });
      return;
    }

    const brandName = isSpaceId(ticket.space)
      ? getSpace(ticket.space).name
      : "LeadForge";
    const rendered = renderTicketExecutionCompletedEmail({
      brandName,
      protocol: displayProtocol(ticket),
      ticketSubject: ticket.subject?.trim() || ticket.type,
      reports,
    });

    const outcome = await sendAutomaticEmail({
      eventKey: "ticket.execution_completed",
      tenantId: ticket.tenantId,
      space: ticket.space,
      idempotencyKey: `ticket.execution_completed:${ticket.id}:${closedAtIso}`,
      eventOccurredAt: closedAt,
      clientId: ticket.clientId,
      ticketId: ticket.id,
      to: ticket.requesterEmail.trim(),
      subject: rendered.subject,
      html: rendered.html,
      recipientHint: {
        kind: "ticket_requester",
        ticketId: ticket.id,
      },
    });

    if (outcome.kind === "FAILED") {
      await logWarn({
        scope: "tickets",
        action: "execution-completed-email",
        message:
          "Falha SMTP em ticket.execution_completed — Ticket resolvido preservado.",
        tenantId: ticket.tenantId,
        space: ticket.space,
        metadata: { ticketId: ticket.id },
      });
    }
  } catch (err) {
    await logWarn({
      scope: "tickets",
      action: "execution-completed-email",
      message:
        "Exceção em ticket.execution_completed — Ticket resolvido preservado.",
      error: err,
      metadata: { ticketId },
    }).catch(() => undefined);
  }
}
