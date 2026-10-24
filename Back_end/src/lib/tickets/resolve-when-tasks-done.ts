/**
 * Promove o Ticket a RESOLVED quando todas as Tasks vinculadas permitem e
 * abre o pedido de confirmação ao solicitante (2D) na MESMA transação.
 * Usado por `updateTask` (após conclusão) — módulo fino para não acoplar
 * `tarefas/repository` ao repositório inteiro de tickets.
 *
 * RESOLVED aqui é "execução concluída, aguardando confirmação do
 * solicitante" — nunca encerrado: quem fecha é o aceite, o prazo vencido ou
 * a decisão do gestor (`closure-repository.ts`).
 */

import type { Prisma } from "@prisma/client";
import { getSpace } from "@backend/lib/spaces/config";
import {
  allTicketTasksAllowClose,
  isTicketResolvedStatus,
} from "./task-closure";
import {
  lockTicketClosure,
  openClosureCycle,
  type OpenedClosureCycle,
} from "./closure-repository";

export async function maybeResolveTicketWhenAllTasksDone(
  tx: Prisma.TransactionClient,
  ticketId: string,
  tenantId: string,
  space: string,
  opts: { actorId?: string | null; now?: Date } = {},
): Promise<{
  resolved: boolean;
  closedAt: Date | null;
  closure: OpenedClosureCycle | null;
}> {
  const nothing = { resolved: false, closedAt: null, closure: null };
  const doneStatuses = getSpace(space).board.doneStatuses;
  const tasks = await tx.task.findMany({
    where: { ticketId, tenantId, space, deletedAt: null },
    select: { status: true },
  });
  if (tasks.length === 0) return nothing;
  if (!allTicketTasksAllowClose(tasks, doneStatuses)) return nothing;

  await lockTicketClosure(tx, ticketId);
  const ticket = await tx.ticket.findFirst({
    where: { id: ticketId, tenantId, space, deletedAt: null },
    select: {
      id: true,
      tenantId: true,
      space: true,
      code: true,
      protocol: true,
      status: true,
    },
  });
  if (!ticket) return nothing;
  if (isTicketResolvedStatus(ticket.status) || ticket.status === "CANCELLED") {
    return nothing;
  }

  const closedAt = opts.now ?? new Date();
  await tx.ticket.update({
    where: { id: ticketId },
    data: { status: "RESOLVED", updatedAt: closedAt },
  });
  const closure = await openClosureCycle(tx, ticket, {
    requestedById: opts.actorId ?? null,
    now: closedAt,
  });
  return { resolved: true, closedAt, closure };
}
