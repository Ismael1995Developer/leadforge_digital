/**
 * Promove o Ticket a RESOLVED quando todas as Tasks vinculadas permitem.
 * Usado por `updateTask` (após conclusão) — módulo fino para não acoplar
 * `tarefas/repository` ao repositório inteiro de tickets.
 */

import type { Prisma } from "@prisma/client";
import { getSpace } from "@/lib/spaces/config";
import {
  allTicketTasksAllowClose,
  isTicketResolvedStatus,
} from "./task-closure";

export async function maybeResolveTicketWhenAllTasksDone(
  tx: Prisma.TransactionClient,
  ticketId: string,
  tenantId: string,
  space: string,
): Promise<{ resolved: boolean; closedAt: Date | null }> {
  const doneStatuses = getSpace(space).board.doneStatuses;
  const tasks = await tx.task.findMany({
    where: { ticketId, tenantId, space, deletedAt: null },
    select: { status: true },
  });
  if (tasks.length === 0) return { resolved: false, closedAt: null };
  if (!allTicketTasksAllowClose(tasks, doneStatuses)) {
    return { resolved: false, closedAt: null };
  }

  const ticket = await tx.ticket.findFirst({
    where: { id: ticketId, tenantId, space, deletedAt: null },
    select: { id: true, status: true },
  });
  if (!ticket) return { resolved: false, closedAt: null };
  if (isTicketResolvedStatus(ticket.status) || ticket.status === "CANCELLED") {
    return { resolved: false, closedAt: null };
  }

  const closedAt = new Date();
  await tx.ticket.update({
    where: { id: ticketId },
    data: { status: "RESOLVED", updatedAt: closedAt },
  });
  return { resolved: true, closedAt };
}
