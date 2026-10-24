/**
 * Efeitos DEPOIS do commit das transições do encerramento (2D): e-mails e
 * sino. Best-effort — nunca lançam: a transição já está gravada, e uma falha
 * de SMTP vira item da fila (retentativa) ou aviso no log, nunca rollback.
 *
 * E-mails ao solicitante passam por `sendAutomaticEmail` com
 * BUSINESS_HOURS_ONLY (registry): fora do expediente vão para a fila, e o
 * token só é emitido no envio. O aviso interno de contestação é
 * INTERNAL_UNRESTRICTED e sai na hora.
 */

import { prisma } from "@backend/lib/prisma";
import { getSpace, isSpaceId } from "@backend/lib/spaces/config";
import { sendAutomaticEmail } from "@backend/lib/email/automatic-delivery";
import { ACTION_TOKEN_PLACEHOLDER } from "@backend/lib/email/delivery-queue";
import { resolveEmailDispatch } from "@backend/lib/email/resolve-dispatch";
import { sendEmail } from "@backend/lib/email/sender";
import { logWarn } from "@backend/lib/observability/logger";
import { getTicketForm } from "./form-config";
import { resolveOpeningRecipients } from "./notification-config";
import { ticketPanelUrl } from "./opening-email";
import { notifyTicketTeamSafe } from "./notifications";
import { displayProtocol } from "./protocol";
import { getClosureAutoConfig } from "./closure-auto-config";
import {
  claimClosureReminder,
  closureCompletedEmailKey,
  closureConfirmationEmailKey,
  closureReminderEmailKey,
  parseReportSnapshot,
  requestSummaryOf,
} from "./closure-repository";
import {
  renderClosureCompletedEmail,
  renderClosureConfirmationEmail,
  renderClosureContestedInternalEmail,
} from "./closure-email";

function baseUrl(): string {
  return (
    process.env.NEXT_PUBLIC_BASE_URL?.replace(/\/$/, "") ||
    "https://leadforgedigital.com.br"
  );
}

/** Destinatário externo: sem CR/LF (header injection), formato mínimo. */
export function isDeliverableEmail(raw: string | null | undefined): boolean {
  const e = raw?.trim() ?? "";
  if (!e || e.length > 254) return false;
  if (/[\r\n]/.test(e)) return false;
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e);
}

function brandNameOf(space: string): string {
  return isSpaceId(space) ? getSpace(space).name : "LeadForge";
}

async function loadCycle(cycleId: string) {
  return prisma.ticketClosureCycle.findUnique({
    where: { id: cycleId },
    include: {
      ticket: {
        select: {
          id: true,
          tenantId: true,
          space: true,
          code: true,
          protocol: true,
          subject: true,
          type: true,
          description: true,
          requesterEmail: true,
          clientId: true,
          deletedAt: true,
        },
      },
    },
  });
}

async function warn(
  action: string,
  message: string,
  cycleId: string,
  err?: unknown,
) {
  await logWarn({
    scope: "tickets",
    action,
    message,
    ...(err ? { error: err } : {}),
    metadata: { cycleId },
  }).catch(() => undefined);
}

/** Pedido de confirmação (parecer + botões). */
export async function sendClosureConfirmationEmail(
  cycleId: string,
  opts: { now?: Date } = {},
): Promise<void> {
  try {
    const cycle = await loadCycle(cycleId);
    if (!cycle || cycle.ticket.deletedAt) return;
    if (cycle.status !== "AWAITING_REQUESTER") return;
    const ticket = cycle.ticket;
    if (!isDeliverableEmail(ticket.requesterEmail)) {
      await warn(
        "closure-confirmation-email",
        "Solicitante sem e-mail válido — pedido de confirmação aberto sem envio; o gestor pode decidir pelo painel.",
        cycleId,
      );
      return;
    }
    const protocol = displayProtocol(ticket);
    const link = `${baseUrl()}/chamados/encerramento?t=${ACTION_TOKEN_PLACEHOLDER}`;
    const rendered = renderClosureConfirmationEmail({
      brandName: brandNameOf(ticket.space),
      protocol,
      ticketSubject: ticket.subject?.trim() || ticket.type,
      requestSummary: requestSummaryOf(ticket.description),
      reports: parseReportSnapshot(cycle.reportSnapshot),
      requestedAt: cycle.requestedAt,
      deadlineAt: cycle.deadlineAt,
      confirmUrl: `${link}&acao=confirmar`,
      contestUrl: `${link}&acao=corrigir`,
      autoCloseEnabled: (
        await getClosureAutoConfig(ticket.tenantId, ticket.space)
      ).enabled,
    });
    const outcome = await sendAutomaticEmail({
      eventKey: "ticket.closure_confirmation_requested",
      tenantId: ticket.tenantId,
      space: ticket.space,
      idempotencyKey: closureConfirmationEmailKey(cycle.id),
      eventOccurredAt: cycle.requestedAt,
      clientId: ticket.clientId,
      ticketId: ticket.id,
      to: ticket.requesterEmail.trim(),
      subject: rendered.subject,
      html: rendered.html,
      recipientHint: { kind: "ticket_requester", ticketId: ticket.id },
      revalidate: { kind: "ticket_closure_awaiting", cycleId: cycle.id },
      actionToken: { kind: "ticket_closure", cycleId: cycle.id },
      sideEffects: [
        { kind: "mark_ticket_closure_delivered", cycleId: cycle.id },
      ],
      now: opts.now,
    });
    if (outcome.kind === "FAILED") {
      await warn(
        "closure-confirmation-email",
        "Falha SMTP no pedido de confirmação — ciclo preservado; a fila tenta de novo.",
        cycleId,
      );
    }
  } catch (err) {
    await warn(
      "closure-confirmation-email",
      "Exceção no pedido de confirmação — ciclo preservado.",
      cycleId,
      err,
    );
  }
}

/**
 * Lembrete antes do encerramento automático. A reserva (`reminderSentAt`) é
 * atômica e acontece ANTES do envio: no máximo um lembrete por ciclo. O
 * conteúdo é o mesmo do pedido (parecer da execução), sem responsável, e o
 * link novo substitui o anterior (token emitido no envio).
 */
export async function sendClosureReminderEmail(
  cycleId: string,
  opts: { now?: Date } = {},
): Promise<"SENT" | "SKIPPED"> {
  try {
    const now = opts.now ?? new Date();
    const cycle = await loadCycle(cycleId);
    if (!cycle || cycle.ticket.deletedAt) return "SKIPPED";
    if (cycle.status !== "AWAITING_REQUESTER") return "SKIPPED";
    const ticket = cycle.ticket;
    if (!isDeliverableEmail(ticket.requesterEmail)) return "SKIPPED";
    const config = await getClosureAutoConfig(ticket.tenantId, ticket.space);
    if (!config.enabled || !config.reminderEnabled) return "SKIPPED";
    if (!(await claimClosureReminder(cycleId, now))) return "SKIPPED";

    const protocol = displayProtocol(ticket);
    const link = `${baseUrl()}/chamados/encerramento?t=${ACTION_TOKEN_PLACEHOLDER}`;
    const rendered = renderClosureConfirmationEmail({
      brandName: brandNameOf(ticket.space),
      protocol,
      ticketSubject: ticket.subject?.trim() || ticket.type,
      requestSummary: requestSummaryOf(ticket.description),
      reports: parseReportSnapshot(cycle.reportSnapshot),
      requestedAt: cycle.requestedAt,
      deadlineAt: cycle.deadlineAt,
      confirmUrl: `${link}&acao=confirmar`,
      contestUrl: `${link}&acao=corrigir`,
      kind: "REMINDER",
      autoCloseEnabled: true,
    });
    const outcome = await sendAutomaticEmail({
      eventKey: "ticket.closure_confirmation_requested",
      tenantId: ticket.tenantId,
      space: ticket.space,
      idempotencyKey: closureReminderEmailKey(cycle.id),
      eventOccurredAt: now,
      clientId: ticket.clientId,
      ticketId: ticket.id,
      to: ticket.requesterEmail.trim(),
      subject: rendered.subject,
      html: rendered.html,
      recipientHint: { kind: "ticket_requester", ticketId: ticket.id },
      revalidate: { kind: "ticket_closure_awaiting", cycleId: cycle.id },
      actionToken: { kind: "ticket_closure", cycleId: cycle.id },
      now,
    });
    if (outcome.kind === "FAILED") {
      await warn(
        "closure-reminder-email",
        "Falha SMTP no lembrete — a fila tenta de novo; o ciclo não é afetado.",
        cycleId,
      );
    }
    return "SENT";
  } catch (err) {
    await warn(
      "closure-reminder-email",
      "Exceção no lembrete — o ciclo não é afetado.",
      cycleId,
      err,
    );
    return "SKIPPED";
  }
}

/** Aviso de encerramento (motivo real) + link de avaliação. */
export async function sendClosureCompletedEmail(
  cycleId: string,
  opts: { now?: Date } = {},
): Promise<void> {
  try {
    const cycle = await loadCycle(cycleId);
    if (!cycle || cycle.ticket.deletedAt) return;
    if (!cycle.closedAt || !cycle.closureReason) return;
    const ticket = cycle.ticket;
    if (!isDeliverableEmail(ticket.requesterEmail)) return;
    const protocol = displayProtocol(ticket);
    const rendered = renderClosureCompletedEmail({
      brandName: brandNameOf(ticket.space),
      protocol,
      ticketSubject: ticket.subject?.trim() || ticket.type,
      reason: cycle.closureReason,
      justification: cycle.managerJustification,
      closedAt: cycle.closedAt,
      feedbackUrl: `${baseUrl()}/chamados/avaliacao?t=${ACTION_TOKEN_PLACEHOLDER}`,
    });
    const outcome = await sendAutomaticEmail({
      eventKey: "ticket.completed",
      tenantId: ticket.tenantId,
      space: ticket.space,
      idempotencyKey: closureCompletedEmailKey(cycle.id),
      eventOccurredAt: cycle.closedAt,
      clientId: ticket.clientId,
      ticketId: ticket.id,
      to: ticket.requesterEmail.trim(),
      subject: rendered.subject,
      html: rendered.html,
      recipientHint: { kind: "ticket_requester", ticketId: ticket.id },
      revalidate: { kind: "ticket_closure_closed", cycleId: cycle.id },
      actionToken: { kind: "ticket_feedback", cycleId: cycle.id },
      now: opts.now,
    });
    if (outcome.kind === "FAILED") {
      await warn(
        "closure-completed-email",
        "Falha SMTP no aviso de encerramento — chamado continua encerrado.",
        cycleId,
      );
    }
  } catch (err) {
    await warn(
      "closure-completed-email",
      "Exceção no aviso de encerramento — chamado continua encerrado.",
      cycleId,
      err,
    );
  }
}

/** Contestação: sino da equipe + e-mail interno (sem token, sai na hora). */
export async function notifyClosureContested(
  cycleId: string,
  opts: { now?: Date } = {},
): Promise<void> {
  try {
    const cycle = await loadCycle(cycleId);
    if (!cycle || cycle.ticket.deletedAt || cycle.status !== "CONTESTED") {
      return;
    }
    const ticket = cycle.ticket;
    await notifyTicketTeamSafe(ticket.id, {
      kind: "closure_contested",
      occurredAt: cycle.respondedAt ?? opts.now ?? new Date(),
    });

    const form = isSpaceId(ticket.space) ? getTicketForm(ticket.space) : null;
    const destinatarios = await resolveOpeningRecipients(
      ticket.tenantId,
      ticket.space,
      form,
    );
    if (destinatarios.to.length === 0) return;
    const dispatch = await resolveEmailDispatch({
      eventKey: "ticket.contested",
      tenantId: ticket.tenantId,
      space: ticket.space,
      to: destinatarios.to,
      clientId: ticket.clientId,
    });
    const rendered = renderClosureContestedInternalEmail({
      brandName: brandNameOf(ticket.space),
      protocol: displayProtocol(ticket),
      ticketSubject: ticket.subject?.trim() || ticket.type,
      cycle: cycle.cycle,
      reason: cycle.contestReason ?? "",
      reopenSlaDueAt: cycle.reopenSlaDueAt,
      panelUrl: ticketPanelUrl(ticket.id),
    });
    const result = await sendEmail({
      to: destinatarios.to,
      ...(dispatch.cc.length > 0 ? { cc: dispatch.cc } : {}),
      ...(dispatch.senderProfile
        ? { senderProfile: dispatch.senderProfile }
        : {}),
      subject: rendered.subject,
      html: rendered.html,
    });
    if (result?.success !== true) {
      await warn(
        "closure-contested-email",
        "Falha SMTP no aviso interno de contestação — reabertura preservada.",
        cycleId,
      );
    }
  } catch (err) {
    await warn(
      "closure-contested-email",
      "Exceção no aviso interno de contestação — reabertura preservada.",
      cycleId,
      err,
    );
  }
}
