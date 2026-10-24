/**
 * Motor GENÉRICO de entrega única de e-mail de chamado — extraído de
 * `opening-email.ts` (2C, etapa 7, `docs/tickets-2c-fila-sla.md`) para
 * `QUEUE_ENTERED` reusar a MESMA reserva por CAS, sem copiar a lógica.
 *
 * Extrai só a parte que é IGUAL para qualquer tipo de aviso — garantir a
 * linha, reservar (compare-and-swap em `claimedAt`) e gravar o desfecho.
 * **Não extrai o limite de reenvio** (`RESEND_LIMITS`/`avaliarLimitesDeReenvio`
 * em `opening-email.ts`): aquilo é especificamente sobre o botão "Reenviar
 * aviso" de `OPENING`, que `QUEUE_ENTERED` não tem nesta fase (o reenvio dele
 * é só o cron, etapa 8, com sua própria regra de até 3 tentativas). Puxar o
 * limite de reenvio pra cá seria arquitetura paralela — o contrário do que a
 * extração deveria fazer.
 *
 * Como a unicidade é garantida — RESERVA, não transação aberta (mesma
 * explicação de `opening-email.ts`, não repetida aqui):
 *
 *   ensure linha → reserva (CAS em `claimedAt`) → SMTP fora da transação →
 *   grava o desfecho
 *
 * `claimTicketEmailAttempt` recebe o `tx` de FORA: quem chama decide se
 * precisa de mais alguma coisa na MESMA transação (`opening-email.ts` toma
 * um advisory lock antes, só para `RESEND` — ver ali). Quem só dispara uma
 * vez, automático, sem lock nenhum, abre uma transação enxuta só para isto.
 *
 * Só a CATEGORIA acionável da falha (`describeEmailFailure`) é gravada —
 * nunca o erro cru do SMTP, em lugar nenhum.
 */

import { prisma } from "@backend/lib/prisma";
import type {
  Prisma,
  TicketEmailKind,
  TicketEmailTrigger,
} from "@prisma/client";

/** Mesmo valor de `opening-email.ts` — quanto tempo uma reserva vale antes
 *  de ser considerada abandonada (processo caiu no meio do envio). */
export const CLAIM_LEASE_MS = 2 * 60_000;

export async function ensureTicketEmailDelivery(
  ticketId: string,
  kind: TicketEmailKind,
): Promise<void> {
  // `skipDuplicates` = ON CONFLICT DO NOTHING: duas chamadas concorrentes
  // (ex.: triagem e o cron do mesmo instante) não brigam nem estouram
  // violação de unicidade.
  await prisma.ticketEmailDelivery.createMany({
    data: [{ ticketId, kind }],
    skipDuplicates: true,
  });
}

export type TicketEmailClaim =
  | { kind: "CLAIMED"; deliveryId: string; attemptId: string }
  /** Já tinha saído. Nada foi enviado agora — é o que impede a duplicidade. */
  | { kind: "ALREADY_SENT" }
  /** Outro envio está em curso (reserva válida). Nada foi enviado agora. */
  | { kind: "IN_PROGRESS" }
  | { kind: "NOT_FOUND" };

/**
 * Reserva (`claimedAt`) e grava a tentativa, DENTRO de uma transação já
 * aberta pelo chamador. A reserva e a linha da tentativa entram JUNTAS: uma
 * reserva sem tentativa seria um envio que a trilha não conhece.
 */
export async function claimTicketEmailAttempt(
  tx: Prisma.TransactionClient,
  ticket: { id: string; tenantId: string },
  kind: TicketEmailKind,
  trigger: TicketEmailTrigger,
  requestedById: string | null,
  now: Date,
  leaseMs: number = CLAIM_LEASE_MS,
): Promise<TicketEmailClaim> {
  const entrega = await tx.ticketEmailDelivery.findUnique({
    where: { ticketId_kind: { ticketId: ticket.id, kind } },
    select: { id: true, status: true, claimedAt: true },
  });
  if (!entrega) return { kind: "NOT_FOUND" };
  if (entrega.status === "SENT") return { kind: "ALREADY_SENT" };

  const validade = new Date(now.getTime() - leaseMs);
  if (entrega.claimedAt && entrega.claimedAt >= validade) {
    return { kind: "IN_PROGRESS" };
  }

  // A reserva de verdade. Só UM `updateMany` concorrente enxerga `claimedAt`
  // livre (ou vencido) e vence; `SENT` nunca é reservável.
  const reservado = await tx.ticketEmailDelivery.updateMany({
    where: {
      id: entrega.id,
      status: { in: ["PENDING", "FAILED", "SKIPPED"] },
      OR: [{ claimedAt: null }, { claimedAt: { lt: validade } }],
    },
    data: { claimedAt: now },
  });
  if (reservado.count === 0) {
    const atual = await tx.ticketEmailDelivery.findUnique({
      where: { id: entrega.id },
      select: { status: true },
    });
    return atual?.status === "SENT"
      ? { kind: "ALREADY_SENT" }
      : { kind: "IN_PROGRESS" };
  }

  const tentativa = await tx.ticketEmailAttempt.create({
    data: {
      deliveryId: entrega.id,
      tenantId: ticket.tenantId,
      trigger,
      requestedById,
      startedAt: now,
    },
    select: { id: true },
  });
  return { kind: "CLAIMED", deliveryId: entrega.id, attemptId: tentativa.id };
}

/**
 * Grava o desfecho (SENT/FAILED/SKIPPED) — entrega e tentativa JUNTAS, numa
 * transação PRÓPRIA (nunca a mesma de `claimTicketEmailAttempt`): o SMTP já
 * rodou fora de qualquer transação, e o registro do resultado não pode
 * depender de uma transação que ficou aberta durante o envio.
 */
export async function finalizeTicketEmailDelivery(
  ticketId: string,
  kind: TicketEmailKind,
  attemptId: string,
  deliveryData: Prisma.TicketEmailDeliveryUpdateInput,
  attemptData: Prisma.TicketEmailAttemptUpdateInput,
): Promise<{ attempts: number }> {
  const [gravado] = await prisma.$transaction([
    prisma.ticketEmailDelivery.update({
      where: { ticketId_kind: { ticketId, kind } },
      data: deliveryData,
      select: { attempts: true },
    }),
    prisma.ticketEmailAttempt.update({
      where: { id: attemptId },
      data: attemptData,
    }),
  ]);
  return gravado;
}
