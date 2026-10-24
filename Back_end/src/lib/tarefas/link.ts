/**
 * Vínculo POSTERIOR de uma tarefa a um chamado ou projeto.
 *
 * Tarefa sem vínculo não gera cobrança (a hora é só realizada). Este é o
 * único caminho para vinculá-la depois de criada, e é deliberadamente
 * estreito:
 *
 * - só de "sem vínculo" para um destino — nunca troca um vínculo existente
 *   (isso moveria horas entre cobranças);
 * - destino no MESMO tenant e espaço, ativo, e do mesmo cliente quando a
 *   tarefa já tem cliente;
 * - chamado já resolvido/encerrado/cancelado não recebe tarefa nova;
 * - nenhuma sessão é criada nem alterada: as horas já registradas passam a
 *   aparecer como "a faturar" pela data de cada sessão;
 * - atualização condicional (duas chamadas concorrentes: só uma vence) e
 *   trilha com antes/depois.
 *
 * Quem pode chamar é decidido na rota (administrador, nunca chave de agente).
 */

import { prisma } from "@backend/lib/prisma";
import { recordActivity } from "@backend/lib/auditoria/repository";
import {
  BadRequestError,
  ConflictError,
  NotFoundError,
} from "@backend/lib/api-errors";
import { getActiveSpaceId } from "@backend/lib/spaces/server";
import { getCurrentTenantId } from "@backend/lib/tenant/context";

export type TaskLinkTarget =
  | { ticketId: string; projectPlanId?: undefined }
  | { projectPlanId: string; ticketId?: undefined };

export interface TaskLinkResult {
  taskId: string;
  ticketId: string | null;
  projectPlanId: string | null;
}

const CLOSED_TICKET = ["RESOLVED", "CLOSED", "CANCELLED"] as const;

export async function linkTaskToWorkItem(
  taskId: string,
  target: TaskLinkTarget,
  actor: { id: string; name?: string | null },
): Promise<TaskLinkResult> {
  const tenantId = await getCurrentTenantId();
  const space = await getActiveSpaceId();
  const hasTicket = Boolean(target.ticketId);
  const hasPlan = Boolean(target.projectPlanId);
  if (hasTicket === hasPlan) {
    throw new BadRequestError(
      "Informe exatamente um destino: chamado OU projeto.",
    );
  }

  const task = await prisma.task.findFirst({
    where: { id: taskId, tenantId, space, deletedAt: null },
    select: {
      id: true,
      clientId: true,
      ticketId: true,
      projectPlanId: true,
    },
  });
  if (!task) throw new NotFoundError("Tarefa não encontrada");
  if (task.ticketId || task.projectPlanId) {
    throw new ConflictError(
      "A tarefa já está vinculada. Trocar o vínculo moveria horas entre cobranças e não é permitido aqui.",
    );
  }

  let data:
    | { ticketId: string }
    | { projectPlanId: string; projectName: string };
  let destinationClient: string | null;
  if (target.ticketId) {
    const ticket = await prisma.ticket.findFirst({
      where: { id: target.ticketId, tenantId, space, deletedAt: null },
      select: { id: true, status: true, clientId: true },
    });
    if (!ticket)
      throw new NotFoundError("Chamado não encontrado neste espaço.");
    if ((CLOSED_TICKET as readonly string[]).includes(ticket.status)) {
      throw new ConflictError(
        "Chamado já resolvido, encerrado ou cancelado não recebe tarefa nova.",
      );
    }
    data = { ticketId: ticket.id };
    destinationClient = ticket.clientId;
  } else {
    const plan = await prisma.projectPlan.findFirst({
      where: {
        id: target.projectPlanId as string,
        tenantId,
        space,
        deletedAt: null,
      },
      select: { id: true, name: true, clientId: true },
    });
    if (!plan) throw new NotFoundError("Projeto não encontrado neste espaço.");
    data = { projectPlanId: plan.id, projectName: plan.name };
    destinationClient = plan.clientId;
  }

  if (
    task.clientId &&
    destinationClient &&
    task.clientId !== destinationClient
  ) {
    throw new ConflictError(
      "A tarefa é de outro cliente que o do destino escolhido.",
    );
  }

  // Condicional: só vence quem ainda encontra a tarefa sem vínculo.
  const claim = await prisma.task.updateMany({
    where: {
      id: task.id,
      tenantId,
      space,
      deletedAt: null,
      ticketId: null,
      projectPlanId: null,
    },
    data,
  });
  if (claim.count !== 1) {
    throw new ConflictError("A tarefa mudou — atualize a tela.");
  }

  await recordActivity({
    tenantId,
    userId: actor.id,
    actorName: actor.name ?? null,
    space,
    type: "TASK_UPDATED",
    module: "tarefas",
    entity: "Task",
    entityId: task.id,
    changes: [
      { field: "ticketId", from: null, to: target.ticketId ?? null },
      { field: "projectPlanId", from: null, to: target.projectPlanId ?? null },
    ],
  });

  return {
    taskId: task.id,
    ticketId: target.ticketId ?? null,
    projectPlanId: target.projectPlanId ?? null,
  };
}
