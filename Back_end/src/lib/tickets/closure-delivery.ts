/**
 * Ganchos do ciclo de encerramento (2D) na fila de e-mail de horário
 * comercial (`business-hours-sweep.ts`): revalidar antes do SMTP, emitir o
 * token no instante do envio e registrar a entrega (início real do prazo).
 */

import { prisma } from "@backend/lib/prisma";
import type {
  EmailQueueActionToken,
  EmailQueueRevalidate,
} from "@backend/lib/email/delivery-queue";
import { getTicketCalendar } from "./calendar-repository";
import {
  computeClosureDeadline,
  getClosureAutoConfig,
} from "./closure-auto-config";
import { newActionToken } from "./closure-repository";

/** O e-mail ainda faz sentido? Senão a fila cancela sem enviar. */
export async function revalidateClosureEmail(
  revalidate: Extract<
    EmailQueueRevalidate,
    { kind: "ticket_closure_awaiting" | "ticket_closure_closed" }
  >,
): Promise<{ ok: true } | { ok: false; reason: string }> {
  const cycle = await prisma.ticketClosureCycle.findUnique({
    where: { id: revalidate.cycleId },
    select: {
      status: true,
      closedAt: true,
      ticket: { select: { status: true, closedAt: true, deletedAt: true } },
    },
  });
  if (!cycle || cycle.ticket.deletedAt) {
    return { ok: false, reason: "ticket_closure_missing" };
  }
  if (revalidate.kind === "ticket_closure_awaiting") {
    if (
      cycle.status !== "AWAITING_REQUESTER" ||
      cycle.ticket.status !== "RESOLVED"
    ) {
      return { ok: false, reason: "ticket_closure_not_awaiting" };
    }
    return { ok: true };
  }
  if (
    !cycle.closedAt ||
    cycle.ticket.status !== "CLOSED" ||
    cycle.ticket.closedAt?.getTime() !== cycle.closedAt.getTime()
  ) {
    return { ok: false, reason: "ticket_closure_not_closed" };
  }
  return { ok: true };
}

/**
 * Emite o token AGORA e grava só o hash, com o estado esperado no WHERE.
 * Cada tentativa de envio troca o hash: um link de tentativa anterior (que
 * talvez nem tenha chegado) deixa de valer — nunca dois tokens ativos.
 * `null` = o ciclo não aceita mais token (já respondido/encerrado/reaberto).
 */
export async function issueTicketActionToken(
  spec: EmailQueueActionToken,
  now: Date,
): Promise<string | null> {
  const { token, hash } = newActionToken();
  if (spec.kind === "ticket_closure") {
    const updated = await prisma.ticketClosureCycle.updateMany({
      where: {
        id: spec.cycleId,
        status: "AWAITING_REQUESTER",
        ticket: { status: "RESOLVED", deletedAt: null },
      },
      data: { tokenHash: hash, tokenIssuedAt: now },
    });
    return updated.count === 1 ? token : null;
  }
  const updated = await prisma.ticketClosureCycle.updateMany({
    where: {
      id: spec.cycleId,
      closedAt: { not: null },
      feedbackAt: null,
      ticket: { status: "CLOSED", deletedAt: null },
    },
    data: { feedbackTokenHash: hash, feedbackTokenIssuedAt: now },
  });
  return updated.count === 1 ? token : null;
}

/**
 * O pedido saiu: grava a entrega e garante que o prazo conte DAQUI — só
 * estende o prazo esperado gravado na abertura, nunca o encurta. Uma entrega
 * atrasada (SMTP fora, reenvio) dá ao solicitante o prazo inteiro.
 */
export async function markClosureConfirmationDelivered(
  cycleId: string,
  now: Date,
): Promise<void> {
  const cycle = await prisma.ticketClosureCycle.findUnique({
    where: { id: cycleId },
    select: { deadlineAt: true, tenantId: true, space: true },
  });
  if (!cycle) return;
  // O prazo conta da ENTREGA, com a regra do Space (horas úteis/corridas).
  const fromDelivery = computeClosureDeadline(
    now,
    await getClosureAutoConfig(cycle.tenantId, cycle.space),
    await getTicketCalendar(),
  );
  const deadlineAt =
    fromDelivery &&
    (!cycle.deadlineAt || fromDelivery.getTime() > cycle.deadlineAt.getTime())
      ? fromDelivery
      : cycle.deadlineAt;
  await prisma.ticketClosureCycle.updateMany({
    where: { id: cycleId, status: "AWAITING_REQUESTER", deliveredAt: null },
    data: { deliveredAt: now, deadlineAt },
  });
}
