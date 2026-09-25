/**
 * Regras de fechamento Ticket ↔ Tasks vinculadas.
 *
 * - Várias Tasks por chamado (Task.ticketId N:1).
 * - Ticket só fecha (RESOLVED/CLOSED) quando nenhuma Task vinculada bloqueia.
 * - Task CANCELLED não bloqueia; DONE (doneStatuses do Space) também não.
 * - E-mail do parecer ao solicitante: só no fechamento do Ticket, uma vez
 *   por transição para resolvido (não a cada Task).
 */

import type { TaskStatus } from "@prisma/client";

export const TICKET_CLOSE_REQUIRES_TASKS_DONE =
  "Não é possível fechar o chamado enquanto houver tarefa vinculada em aberto. Conclua ou cancele todas as tarefas primeiro.";

/** Status de Ticket que “fecham” o chamado (fora da fila / exposição). */
export const TICKET_RESOLVED_STATUSES = ["RESOLVED", "CLOSED"] as const;

export type TicketResolvedStatus = (typeof TICKET_RESOLVED_STATUSES)[number];

export function isTicketResolvedStatus(
  status: string,
): status is TicketResolvedStatus {
  return (TICKET_RESOLVED_STATUSES as readonly string[]).includes(status);
}

/**
 * Task ainda “em aberto” para o chamado: impede RESOLVED/CLOSED e impede
 * a resolução automática após conclusão de outra Task.
 */
export function taskBlocksTicketClose(
  status: TaskStatus,
  doneStatuses: readonly TaskStatus[],
): boolean {
  if (status === "CANCELLED") return false;
  return !doneStatuses.includes(status);
}

/** Todas as Tasks vinculadas permitem fechar o chamado (lista vazia = ok). */
export function allTicketTasksAllowClose(
  tasks: ReadonlyArray<{ status: TaskStatus }>,
  doneStatuses: readonly TaskStatus[],
): boolean {
  return tasks.every((t) => !taskBlocksTicketClose(t.status, doneStatuses));
}
