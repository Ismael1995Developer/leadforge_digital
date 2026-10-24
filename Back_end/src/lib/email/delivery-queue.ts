/**
 * Fila persistente de e-mails automáticos externos (horário comercial).
 * Claim por CAS em `claimedAt` — mesmo espírito de TicketEmailDelivery.
 */

import type { Prisma } from "@prisma/client";
import { prisma } from "@backend/lib/prisma";
import type { EmailSenderProfile } from "./sender-profile";

export const EMAIL_QUEUE_CLAIM_LEASE_MS = 2 * 60_000;
export const EMAIL_QUEUE_MAX_ATTEMPTS = 5;

export type EmailQueueRecipientHint =
  | { kind: "client_email"; clientId: string; financePreferred?: boolean }
  | { kind: "ticket_requester"; ticketId: string }
  | { kind: "fixed"; to: string };

export type EmailQueueSideEffect =
  | { kind: "mark_invoice_charge_sent"; invoiceId: string }
  | {
      kind: "finalize_ticket_email";
      ticketId: string;
      emailKind: "QUEUE_ENTERED" | "EXECUTION_STARTED" | "OPENING";
      attemptId: string;
    }
  /** 2D: o pedido de confirmação saiu — o prazo de manifestação conta daqui. */
  | { kind: "mark_ticket_closure_delivered"; cycleId: string };

/**
 * Token de ação emitido NO ENVIO, nunca antes: o HTML guardado na fila leva
 * só `ACTION_TOKEN_PLACEHOLDER`, e o worker troca pelo token recém-emitido
 * (cujo hash é o único registro persistido). Um dump da fila não contém link
 * que aceite, conteste ou avalie nada.
 */
export type EmailQueueActionToken = {
  kind: "ticket_closure" | "ticket_feedback";
  cycleId: string;
};

export const ACTION_TOKEN_PLACEHOLDER = "__LF_ACTION_TOKEN__";

export type EmailQueueRevalidate =
  | { kind: "invoice_active" | "invoice_paid"; invoiceId: string }
  /** Pedido de confirmação: só enquanto o ciclo ainda aguarda resposta. */
  | { kind: "ticket_closure_awaiting"; cycleId: string }
  /** Aviso de encerramento: só enquanto o chamado segue fechado por ESTE ciclo. */
  | { kind: "ticket_closure_closed"; cycleId: string }
  /** Relatório mensal: só enquanto o fechamento segue finalizado ou cobrado. */
  | { kind: "billing_run_sendable"; billingRunId: string }
  /**
   * Ciclo de vida: só enquanto o Deal segue na etapa da transição avisada e,
   * se o aviso cobra uma fatura, enquanto ela segue PENDING (pagou → não sai).
   */
  | {
      kind: "deal_lifecycle_stage";
      dealId: string;
      stageId: string;
      invoiceId?: string;
    };

export type EmailQueuePayload = {
  subject: string;
  html?: string;
  text?: string;
  senderProfile?: EmailSenderProfile;
  replyTo?: string;
  /**
   * Revalidação antes do SMTP: `invoice_active` (cobrança só com a fatura
   * ainda PENDING), `invoice_paid` (recibo só com a fatura ainda PAID) e os
   * do ciclo de encerramento dos Tickets (2D).
   */
  revalidate?: EmailQueueRevalidate;
  actionToken?: EmailQueueActionToken;
  /** Efeitos após SMTP OK (chargeSentAt, TicketEmailDelivery, etc.). */
  sideEffects?: EmailQueueSideEffect[];
  attachments?: EmailQueueAttachment[];
};

/**
 * Anexo por REFERÊNCIA a um arquivo do volume de uploads (`saveUpload`): o
 * JSON da fila nunca carrega os bytes; o arquivo é lido na hora do SMTP
 * (`loadEmailAttachments`, em `attachments.ts`).
 */
export type EmailQueueAttachment = {
  filename: string;
  uploadPath: string;
  contentType: string;
};

export type EnqueueEmailInput = {
  tenantId: string;
  space: string;
  eventKey: string;
  idempotencyKey: string;
  scheduledFor: Date;
  eventOccurredAt: Date;
  clientId?: string | null;
  ticketId?: string | null;
  payload: EmailQueuePayload;
  recipientHint: EmailQueueRecipientHint;
};

/**
 * Cria WAITING ou devolve a linha existente (idempotente).
 * Nunca cria segunda fila para a mesma chave.
 *
 * `client`: passe o `tx` de quem chama para a linha nascer na MESMA
 * transação do fato que a motivou (ex.: transição do ciclo de vida) — ou as
 * duas coisas existem, ou nenhuma. Sem `tx`, o comportamento de sempre.
 */
export async function enqueueEmailDelivery(
  input: EnqueueEmailInput,
  client: Prisma.TransactionClient = prisma,
): Promise<{ id: string; created: boolean; status: string }> {
  const existing = await client.emailDeliveryQueue.findUnique({
    where: {
      tenantId_space_idempotencyKey: {
        tenantId: input.tenantId,
        space: input.space,
        idempotencyKey: input.idempotencyKey,
      },
    },
    select: { id: true, status: true },
  });
  if (existing) {
    return {
      id: existing.id,
      created: false,
      status: existing.status,
    };
  }

  try {
    const row = await client.emailDeliveryQueue.create({
      data: {
        tenantId: input.tenantId,
        space: input.space,
        eventKey: input.eventKey,
        clientId: input.clientId ?? null,
        ticketId: input.ticketId ?? null,
        status: "WAITING",
        scheduledFor: input.scheduledFor,
        eventOccurredAt: input.eventOccurredAt,
        idempotencyKey: input.idempotencyKey,
        payload: input.payload as Prisma.InputJsonValue,
        recipientHint: input.recipientHint as Prisma.InputJsonValue,
      },
      select: { id: true, status: true },
    });
    return { id: row.id, created: true, status: row.status };
  } catch (error) {
    // Corrida: unique violada — outra instância já enfileirou.
    if (
      error instanceof Error &&
      "code" in error &&
      (error as { code?: string }).code === "P2002"
    ) {
      const again = await client.emailDeliveryQueue.findUniqueOrThrow({
        where: {
          tenantId_space_idempotencyKey: {
            tenantId: input.tenantId,
            space: input.space,
            idempotencyKey: input.idempotencyKey,
          },
        },
        select: { id: true, status: true },
      });
      return { id: again.id, created: false, status: again.status };
    }
    throw error;
  }
}

export type EmailQueueClaim =
  | { kind: "CLAIMED"; id: string }
  | { kind: "SKIP"; reason: "not_due" | "busy" | "terminal" | "missing" };

/**
 * Reserva uma linha WAITING (ou PROCESSING com lease expirado) para envio.
 */
export async function claimEmailDelivery(
  id: string,
  now: Date = new Date(),
  leaseMs: number = EMAIL_QUEUE_CLAIM_LEASE_MS,
): Promise<EmailQueueClaim> {
  const leaseExpiredBefore = new Date(now.getTime() - leaseMs);
  const updated = await prisma.emailDeliveryQueue.updateMany({
    where: {
      id,
      OR: [
        {
          status: "WAITING",
          scheduledFor: { lte: now },
          OR: [{ claimedAt: null }, { claimedAt: { lt: leaseExpiredBefore } }],
        },
        {
          status: "PROCESSING",
          claimedAt: { lt: leaseExpiredBefore },
        },
      ],
    },
    data: {
      status: "PROCESSING",
      claimedAt: now,
      updatedAt: now,
    },
  });
  if (updated.count === 1) return { kind: "CLAIMED", id };

  const row = await prisma.emailDeliveryQueue.findUnique({
    where: { id },
    select: { status: true, scheduledFor: true, claimedAt: true },
  });
  if (!row) return { kind: "SKIP", reason: "missing" };
  if (row.status === "SENT" || row.status === "CANCELLED") {
    return { kind: "SKIP", reason: "terminal" };
  }
  if (row.status === "WAITING" && row.scheduledFor > now) {
    return { kind: "SKIP", reason: "not_due" };
  }
  return { kind: "SKIP", reason: "busy" };
}

export async function listDueEmailDeliveries(
  now: Date = new Date(),
  limit = 50,
): Promise<{ id: string }[]> {
  return prisma.emailDeliveryQueue.findMany({
    where: {
      status: { in: ["WAITING", "FAILED"] },
      scheduledFor: { lte: now },
      attempts: { lt: EMAIL_QUEUE_MAX_ATTEMPTS },
    },
    orderBy: { scheduledFor: "asc" },
    take: limit,
    select: { id: true },
  });
}

export async function markEmailDeliverySent(
  id: string,
  now: Date = new Date(),
): Promise<void> {
  await prisma.emailDeliveryQueue.update({
    where: { id },
    data: {
      status: "SENT",
      sentAt: now,
      claimedAt: null,
      lastError: null,
      updatedAt: now,
    },
  });
}

export async function markEmailDeliveryFailed(
  id: string,
  errorCategory: string,
  nextScheduledFor: Date | null,
  now: Date = new Date(),
): Promise<void> {
  const row = await prisma.emailDeliveryQueue.findUniqueOrThrow({
    where: { id },
    select: { attempts: true },
  });
  const attempts = row.attempts + 1;
  const terminal = attempts >= EMAIL_QUEUE_MAX_ATTEMPTS;
  await prisma.emailDeliveryQueue.update({
    where: { id },
    data: {
      attempts,
      lastError: errorCategory.slice(0, 500),
      claimedAt: null,
      status: terminal ? "FAILED" : "WAITING",
      scheduledFor: terminal
        ? undefined
        : (nextScheduledFor ?? new Date(now.getTime() + 15 * 60_000)),
      updatedAt: now,
    },
  });
}

export async function rescheduleEmailDelivery(
  id: string,
  scheduledFor: Date,
  now: Date = new Date(),
): Promise<void> {
  await prisma.emailDeliveryQueue.update({
    where: { id },
    data: {
      status: "WAITING",
      scheduledFor,
      claimedAt: null,
      updatedAt: now,
    },
  });
}

export async function cancelEmailDelivery(
  id: string,
  reason: string,
  now: Date = new Date(),
): Promise<void> {
  await prisma.emailDeliveryQueue.update({
    where: { id },
    data: {
      status: "CANCELLED",
      lastError: reason.slice(0, 500),
      claimedAt: null,
      updatedAt: now,
    },
  });
}

export async function listEmailDeliveryQueue(input: {
  tenantId: string;
  space: string;
  limit?: number;
}): Promise<
  {
    id: string;
    eventKey: string;
    status: string;
    scheduledFor: string;
    eventOccurredAt: string;
    sentAt: string | null;
    attempts: number;
    lastError: string | null;
    clientId: string | null;
  }[]
> {
  const rows = await prisma.emailDeliveryQueue.findMany({
    where: { tenantId: input.tenantId, space: input.space },
    orderBy: [{ status: "asc" }, { scheduledFor: "desc" }],
    take: input.limit ?? 50,
    select: {
      id: true,
      eventKey: true,
      status: true,
      scheduledFor: true,
      eventOccurredAt: true,
      sentAt: true,
      attempts: true,
      lastError: true,
      clientId: true,
    },
  });
  return rows.map((r) => ({
    id: r.id,
    eventKey: r.eventKey,
    status: r.status,
    scheduledFor: r.scheduledFor.toISOString(),
    eventOccurredAt: r.eventOccurredAt.toISOString(),
    sentAt: r.sentAt ? r.sentAt.toISOString() : null,
    attempts: r.attempts,
    lastError: r.lastError,
    clientId: r.clientId,
  }));
}
