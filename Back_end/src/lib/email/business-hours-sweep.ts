/**
 * Worker da fila de horário comercial — claim → revalidar → resolver TO → SMTP.
 */

import { prisma } from "@backend/lib/prisma";
import { sendEmail } from "./sender";
import { resolveEmailDispatch } from "./resolve-dispatch";
import { isEmailEventKey } from "./events";
import { describeEmailFailure } from "./test-message";
import { shouldSendNow, resolveToAtSendTime } from "./automatic-delivery";
import { loadEmailAttachments } from "./attachments";
import {
  claimEmailDelivery,
  listDueEmailDeliveries,
  markEmailDeliverySent,
  markEmailDeliveryFailed,
  rescheduleEmailDelivery,
  cancelEmailDelivery,
  ACTION_TOKEN_PLACEHOLDER,
  type EmailQueuePayload,
  type EmailQueueRecipientHint,
} from "./delivery-queue";
import type { EmailSenderProfile } from "./sender-profile";
import { logWarn } from "@backend/lib/observability/logger";

function asPayload(raw: unknown): EmailQueuePayload {
  const p = raw as EmailQueuePayload;
  return {
    subject: String(p?.subject ?? ""),
    html: p?.html,
    text: p?.text,
    senderProfile: p?.senderProfile as EmailSenderProfile | undefined,
    replyTo: p?.replyTo,
    revalidate: p?.revalidate,
    actionToken: p?.actionToken,
    sideEffects: Array.isArray(p?.sideEffects) ? p.sideEffects : undefined,
    attachments: Array.isArray(p?.attachments) ? p.attachments : undefined,
  };
}

async function runSideEffects(
  effects: EmailQueuePayload["sideEffects"],
  now: Date,
): Promise<void> {
  if (!effects?.length) return;
  for (const effect of effects) {
    if (effect.kind === "mark_invoice_charge_sent") {
      await prisma.invoice
        .update({
          where: { id: effect.invoiceId },
          data: { chargeSentAt: now, chargeError: null },
        })
        .catch(() => undefined);
    } else if (effect.kind === "finalize_ticket_email") {
      const { finalizeTicketEmailDelivery } = await import(
        "@backend/lib/tickets/ticket-email-delivery"
      );
      await finalizeTicketEmailDelivery(
        effect.ticketId,
        effect.emailKind,
        effect.attemptId,
        {
          status: "SENT",
          sentAt: now,
          attemptedAt: now,
          attempts: { increment: 1 },
          lastError: null,
          claimedAt: null,
        },
        { finishedAt: now, outcome: "SENT" },
      ).catch(() => undefined);
    } else if (effect.kind === "mark_ticket_closure_delivered") {
      const { markClosureConfirmationDelivered } = await import(
        "@backend/lib/tickets/closure-delivery"
      );
      await markClosureConfirmationDelivered(effect.cycleId, now).catch(
        () => undefined,
      );
    }
  }
}

function asHint(raw: unknown): EmailQueueRecipientHint {
  const h = raw as EmailQueueRecipientHint;
  if (h?.kind === "client_email" && h.clientId) return h;
  if (h?.kind === "ticket_requester" && h.ticketId) return h;
  if (h?.kind === "fixed" && h.to) return h;
  return { kind: "fixed", to: "" };
}

export async function revalidateStillValid(
  payload: EmailQueuePayload,
): Promise<{ ok: true } | { ok: false; reason: string }> {
  if (!payload.revalidate) return { ok: true };
  if (
    payload.revalidate.kind === "ticket_closure_awaiting" ||
    payload.revalidate.kind === "ticket_closure_closed"
  ) {
    const { revalidateClosureEmail } = await import(
      "@backend/lib/tickets/closure-delivery"
    );
    return revalidateClosureEmail(payload.revalidate);
  }
  if (payload.revalidate.kind === "billing_run_sendable") {
    const run = await prisma.billingRun.findFirst({
      where: { id: payload.revalidate.billingRunId },
      select: { status: true },
    });
    if (!run) return { ok: false, reason: "billing_run_missing" };
    return run.status === "FINALIZED" || run.status === "INVOICED"
      ? { ok: true }
      : { ok: false, reason: `billing_run_${run.status.toLowerCase()}` };
  }
  if (payload.revalidate.kind === "deal_lifecycle_stage") {
    // Pagamento (ou outra transição) depois de enfileirar: o aviso ficou
    // velho — ex.: "acesso suspenso" de um cliente que já pagou.
    const deal = await prisma.deal.findFirst({
      where: { id: payload.revalidate.dealId, deletedAt: null },
      select: { stageId: true },
    });
    if (deal?.stageId !== payload.revalidate.stageId) {
      return { ok: false, reason: "lifecycle_stage_changed" };
    }
    if (payload.revalidate.invoiceId) {
      const charged = await prisma.invoice.findFirst({
        where: { id: payload.revalidate.invoiceId },
        select: { status: true, deletedAt: true },
      });
      if (!charged || charged.deletedAt) {
        return { ok: false, reason: "invoice_missing" };
      }
      if (charged.status !== "PENDING") {
        return { ok: false, reason: `invoice_${charged.status.toLowerCase()}` };
      }
    }
    return { ok: true };
  }
  const inv = await prisma.invoice.findFirst({
    where: { id: payload.revalidate.invoiceId },
    select: { status: true, deletedAt: true },
  });
  if (!inv || inv.deletedAt) {
    return { ok: false, reason: "invoice_missing" };
  }
  const expected =
    payload.revalidate.kind === "invoice_paid" ? "PAID" : "PENDING";
  if (inv.status !== expected) {
    return { ok: false, reason: `invoice_${inv.status.toLowerCase()}` };
  }
  return { ok: true };
}

export async function processEmailDeliveryById(
  id: string,
  now: Date = new Date(),
): Promise<"sent" | "queued" | "failed" | "cancelled" | "skipped"> {
  const claim = await claimEmailDelivery(id, now);
  if (claim.kind !== "CLAIMED") return "skipped";

  const row = await prisma.emailDeliveryQueue.findUnique({
    where: { id },
  });
  if (!row) return "skipped";

  const payload = asPayload(row.payload);
  const hint = asHint(row.recipientHint);

  const still = await revalidateStillValid(payload);
  if (!still.ok) {
    await cancelEmailDelivery(id, still.reason, now);
    return "cancelled";
  }

  const hours = await shouldSendNow(now);
  if (!hours.open) {
    await rescheduleEmailDelivery(id, hours.nextOpening, now);
    return "queued";
  }

  const to = await resolveToAtSendTime(hint, row.space, row.tenantId);
  if (!to) {
    await markEmailDeliveryFailed(id, "no_recipient", hours.nextOpening, now);
    return "failed";
  }

  const dispatch = isEmailEventKey(row.eventKey)
    ? await resolveEmailDispatch({
        eventKey: row.eventKey,
        tenantId: row.tenantId,
        space: row.space,
        to,
        clientId: row.clientId,
      })
    : { cc: [] as string[], senderProfile: payload.senderProfile };

  let html = payload.html;
  let text = payload.text;
  if (payload.actionToken) {
    const { issueTicketActionToken } = await import(
      "@backend/lib/tickets/closure-delivery"
    );
    const token = await issueTicketActionToken(payload.actionToken, now);
    if (!token) {
      await cancelEmailDelivery(id, "action_token_unavailable", now);
      return "cancelled";
    }
    html = html?.split(ACTION_TOKEN_PLACEHOLDER).join(token);
    text = text?.split(ACTION_TOKEN_PLACEHOLDER).join(token);
  }

  try {
    const attachments = await loadEmailAttachments(payload.attachments);
    const result = await sendEmail({
      to,
      subject: payload.subject,
      html,
      text,
      replyTo: payload.replyTo,
      ...(dispatch.senderProfile || payload.senderProfile
        ? {
            senderProfile:
              dispatch.senderProfile ?? payload.senderProfile ?? undefined,
          }
        : {}),
      ...(dispatch.cc.length > 0 ? { cc: dispatch.cc } : {}),
      ...(attachments ? { attachments } : {}),
    });
    if (!result.success) {
      const cat = describeEmailFailure(result.error ?? "smtp_failed");
      await markEmailDeliveryFailed(id, cat, null, now);
      return "failed";
    }
    await markEmailDeliverySent(id, now);
    await runSideEffects(payload.sideEffects, now);
    return "sent";
  } catch (error) {
    const cat = describeEmailFailure(error);
    await markEmailDeliveryFailed(id, cat, null, now);
    await logWarn({
      scope: "email-business-hours",
      action: "queue-send-failed",
      message: "Falha ao enviar item da fila comercial.",
      tenantId: row.tenantId,
      space: row.space,
      metadata: { queueId: id, eventKey: row.eventKey },
    });
    return "failed";
  }
}

export async function runEmailBusinessHoursSweep(input?: {
  now?: Date;
  limit?: number;
}): Promise<{
  due: number;
  sent: number;
  queued: number;
  failed: number;
  cancelled: number;
  skipped: number;
}> {
  const now = input?.now ?? new Date();
  const due = await listDueEmailDeliveries(now, input?.limit ?? 50);
  let sent = 0;
  let queued = 0;
  let failed = 0;
  let cancelled = 0;
  let skipped = 0;
  for (const item of due) {
    const r = await processEmailDeliveryById(item.id, now);
    if (r === "sent") sent += 1;
    else if (r === "queued") queued += 1;
    else if (r === "failed") failed += 1;
    else if (r === "cancelled") cancelled += 1;
    else skipped += 1;
  }
  return { due: due.length, sent, queued, failed, cancelled, skipped };
}
