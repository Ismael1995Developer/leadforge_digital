/**
 * Entrada única: enviar agora OU enfileirar até o horário comercial.
 * Atomicidade: SEND XOR QUEUE via EmailDeliveryQueue.idempotencyKey.
 */

import { prisma } from "@/lib/prisma";
import { sendEmail, type EmailResult } from "./sender";
import { resolveEmailDispatch } from "./resolve-dispatch";
import {
  isEmailEventKey,
  isBusinessHoursGated,
  type EmailEventKey,
} from "./events";
import { loadEmailAttachments } from "./attachments";
import {
  enqueueEmailDelivery,
  type EmailQueueActionToken,
  type EmailQueueAttachment,
  type EmailQueuePayload,
  type EmailQueueRecipientHint,
  type EmailQueueRevalidate,
  type EmailQueueSideEffect,
} from "./delivery-queue";
import { describeEmailFailure } from "./test-message";
import type { EmailSenderProfile } from "./sender-profile";
import { resolveClientPrimaryEmail } from "./functional-recipients";
import { evaluateBusinessHours } from "./business-hours";

export type AutomaticEmailOutcome =
  | { kind: "SENT"; result: EmailResult }
  | { kind: "QUEUED"; queueId: string; scheduledFor: string }
  | { kind: "SKIPPED"; reason: string }
  | { kind: "FAILED"; error: string };

export type SendAutomaticEmailInput = {
  eventKey: EmailEventKey;
  tenantId: string;
  space: string;
  idempotencyKey: string;
  /** Instantâneo do evento de negócio (aparece no conteúdo). */
  eventOccurredAt?: Date;
  clientId?: string | null;
  ticketId?: string | null;
  /** TO já resolvido pela regra de negócio (pode ser re-resolvido no worker). */
  to: string;
  subject: string;
  html?: string;
  text?: string;
  replyTo?: string;
  senderProfile?: EmailSenderProfile;
  recipientHint?: EmailQueueRecipientHint;
  sideEffects?: EmailQueueSideEffect[];
  /** Cobrança: fatura deixou de estar PENDING antes do envio → CANCELLED. */
  revalidateInvoiceId?: string;
  /** Recibo: fatura deixou de estar PAID antes do envio → CANCELLED. */
  revalidatePaidInvoiceId?: string;
  /** Revalidação de outro domínio (ex.: ciclo de encerramento de Ticket). */
  revalidate?: EmailQueueRevalidate;
  /**
   * Token emitido no envio (ver `EmailQueueActionToken`). Exige a fila: só
   * eventos BUSINESS_HOURS_ONLY passam pelo worker que faz a troca.
   */
  actionToken?: EmailQueueActionToken;
  /** Arquivos do volume de uploads, lidos só no envio (ver `EmailQueueAttachment`). */
  attachments?: EmailQueueAttachment[];
  now?: Date;
};

async function resolveToAtSendTime(
  hint: EmailQueueRecipientHint,
  space: string,
  tenantId?: string,
): Promise<string | null> {
  if (hint.kind === "fixed") return hint.to.trim() || null;
  if (hint.kind === "ticket_requester") {
    const t = await prisma.ticket.findFirst({
      where: { id: hint.ticketId, deletedAt: null },
      select: { requesterEmail: true },
    });
    return t?.requesterEmail?.trim() || null;
  }
  if (hint.financePreferred && tenantId) {
    const primary = await resolveClientPrimaryEmail({
      tenantId,
      space,
      clientId: hint.clientId,
      purpose: "FINANCE",
    }).catch(() => null);
    if (primary?.email) return primary.email.trim();
  }
  const client = await prisma.client.findFirst({
    where: { id: hint.clientId, deletedAt: null },
    select: { email: true },
  });
  return client?.email?.trim() || null;
}

/**
 * Envia imediato se política permitir / dentro do expediente;
 * caso contrário enfileira WAITING (uma única decisão atômica por chave).
 */
export async function sendAutomaticEmail(
  input: SendAutomaticEmailInput,
): Promise<AutomaticEmailOutcome> {
  const now = input.now ?? new Date();
  const eventOccurredAt = input.eventOccurredAt ?? now;
  const hint: EmailQueueRecipientHint =
    input.recipientHint ??
    (input.clientId
      ? {
          kind: "client_email",
          clientId: input.clientId,
          financePreferred: Boolean(input.revalidateInvoiceId),
        }
      : input.ticketId
        ? { kind: "ticket_requester", ticketId: input.ticketId }
        : { kind: "fixed", to: input.to });

  const payload: EmailQueuePayload = {
    subject: input.subject,
    html: input.html,
    text: input.text,
    senderProfile: input.senderProfile,
    replyTo: input.replyTo,
    ...(input.revalidate
      ? { revalidate: input.revalidate }
      : input.revalidateInvoiceId
        ? {
            revalidate: {
              kind: "invoice_active" as const,
              invoiceId: input.revalidateInvoiceId,
            },
          }
        : input.revalidatePaidInvoiceId
          ? {
              revalidate: {
                kind: "invoice_paid" as const,
                invoiceId: input.revalidatePaidInvoiceId,
              },
            }
          : {}),
    ...(input.actionToken ? { actionToken: input.actionToken } : {}),
    ...(input.sideEffects?.length ? { sideEffects: input.sideEffects } : {}),
    ...(input.attachments?.length ? { attachments: input.attachments } : {}),
  };

  // Interno / IMMEDIATE_ALLOWED: SMTP direto (claim do chamador, se houver).
  if (!isBusinessHoursGated(input.eventKey)) {
    if (input.actionToken) {
      return { kind: "SKIPPED", reason: "action_token_requires_queue" };
    }
    return flushSend(input, hint, now);
  }

  const hours = await evaluateBusinessHours(now);
  // Gated: SEMPRE cria a linha da fila primeiro (unique) → SEND XOR QUEUE.
  const queued = await enqueueEmailDelivery({
    tenantId: input.tenantId,
    space: input.space,
    eventKey: input.eventKey,
    idempotencyKey: input.idempotencyKey,
    scheduledFor: hours.open ? now : hours.nextOpening,
    eventOccurredAt,
    clientId: input.clientId,
    ticketId: input.ticketId,
    payload,
    recipientHint: hint,
  });

  if (queued.status === "SENT") {
    return { kind: "SKIPPED", reason: "already_sent" };
  }
  if (queued.status === "CANCELLED") {
    return { kind: "SKIPPED", reason: "cancelled" };
  }

  if (!hours.open) {
    return {
      kind: "QUEUED",
      queueId: queued.id,
      scheduledFor: hours.nextOpening.toISOString(),
    };
  }

  // Dentro do expediente: claim + SMTP na mesma decisão (não deixa WAITING órfão).
  const { processEmailDeliveryById } = await import("./business-hours-sweep");
  const result = await processEmailDeliveryById(queued.id, now);
  if (result === "sent") {
    return {
      kind: "SENT",
      result: { success: true, messageId: `queue:${queued.id}` },
    };
  }
  if (result === "queued") {
    const row = await prisma.emailDeliveryQueue.findUnique({
      where: { id: queued.id },
      select: { scheduledFor: true },
    });
    return {
      kind: "QUEUED",
      queueId: queued.id,
      scheduledFor: (row?.scheduledFor ?? hours.nextOpening).toISOString(),
    };
  }
  if (result === "cancelled") {
    return { kind: "SKIPPED", reason: "cancelled" };
  }
  if (result === "failed") {
    const row = await prisma.emailDeliveryQueue.findUnique({
      where: { id: queued.id },
      select: { lastError: true },
    });
    return {
      kind: "FAILED",
      error: row?.lastError ?? "smtp_failed",
    };
  }
  // busy / not_due — outra instância processando
  return {
    kind: "QUEUED",
    queueId: queued.id,
    scheduledFor: now.toISOString(),
  };
}

async function flushSend(
  input: SendAutomaticEmailInput,
  hint: EmailQueueRecipientHint,
  now: Date,
): Promise<AutomaticEmailOutcome> {
  const to =
    hint.kind === "fixed"
      ? input.to
      : ((await resolveToAtSendTime(hint, input.space, input.tenantId)) ??
        input.to);
  if (!to?.trim()) {
    return { kind: "SKIPPED", reason: "no_recipient" };
  }

  const dispatch = isEmailEventKey(input.eventKey)
    ? await resolveEmailDispatch({
        eventKey: input.eventKey,
        tenantId: input.tenantId,
        space: input.space,
        to,
        clientId: input.clientId,
      })
    : { cc: [] as string[], senderProfile: input.senderProfile };

  let attachments: Awaited<ReturnType<typeof loadEmailAttachments>>;
  try {
    attachments = await loadEmailAttachments(input.attachments);
  } catch (error) {
    return { kind: "FAILED", error: describeEmailFailure(error) };
  }

  const result = await sendEmail({
    to,
    subject: input.subject,
    html: input.html,
    text: input.text,
    replyTo: input.replyTo,
    ...(dispatch.senderProfile || input.senderProfile
      ? {
          senderProfile:
            dispatch.senderProfile ?? input.senderProfile ?? undefined,
        }
      : {}),
    ...(dispatch.cc.length > 0 ? { cc: dispatch.cc } : {}),
    ...(attachments ? { attachments } : {}),
  });

  if (!result.success) {
    return {
      kind: "FAILED",
      error: describeEmailFailure(result.error ?? "smtp_failed"),
    };
  }
  void now;
  return { kind: "SENT", result };
}

export { resolveToAtSendTime };

/** Revalida calendário no worker antes do SMTP — mesma fonte da decisão. */
export async function shouldSendNow(now: Date = new Date()): Promise<{
  open: boolean;
  nextOpening: Date;
}> {
  const { open, nextOpening } = await evaluateBusinessHours(now);
  return { open, nextOpening };
}
