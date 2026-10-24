/**
 * Vínculo do chamado com o Client — leitura do seletor e gravação.
 *
 * Duas portas de entrada, uma regra só (`applyTicketClientTx`):
 * - a TRIAGEM, que grava o Client na mesma transação da decisão — assim o
 *   e-mail da triagem já sai com o Client certo (CC e remetente do espaço);
 * - o card do chamado, para o que já foi triado sem Client
 *   (`setTicketClient`).
 *
 * O navegador só manda o id escolhido. O servidor revalida: mesmo tenant dos
 * Tickets, espaço ativo, Client ATIVO e não removido — a mesma régua da
 * abertura por e-mail cadastrado e do espaço dedicado.
 */

import type { Prisma } from "@prisma/client";
import { prisma } from "@backend/lib/prisma";
import {
  BadRequestError,
  ConflictError,
  NotFoundError,
} from "@backend/lib/api";
import { getActiveSpaceId } from "@backend/lib/spaces/server";
import { getSpace, isSpaceId } from "@backend/lib/spaces/config";
import { lockClient } from "@backend/lib/faturamento-horas/repository";
import { TICKETS_TENANT_ID as TENANT_ID } from "./scope";
import {
  CLIENT_LINK_LOCKED_MESSAGE,
  suggestTicketClientId,
  type TicketClientLinkDTO,
  type TicketClientOption,
} from "./client-link";

type Db = typeof prisma | Prisma.TransactionClient;

export interface TicketClientChange {
  fromClientId: string | null;
  toClientId: string | null;
}

function spaceHasClients(space: string): boolean {
  return isSpaceId(space) && getSpace(space).showClients;
}

/**
 * Motivo da trava, ou `null`. Linha de fechamento ainda não liberada
 * (`releasedAt` nulo: rascunho, finalizado ou faturado) significa que as
 * horas do chamado já foram apuradas para o Client atual.
 */
async function clientLinkLockReason(
  db: Db,
  space: string,
  ticketId: string,
): Promise<string | null> {
  const line = await db.billingLine.findFirst({
    where: { tenantId: TENANT_ID, space, ticketId, releasedAt: null },
    select: { id: true },
  });
  return line ? CLIENT_LINK_LOCKED_MESSAGE : null;
}

/** O que o seletor mostra para este chamado. */
export async function getTicketClientLink(
  ticketId: string,
): Promise<TicketClientLinkDTO> {
  const space = await getActiveSpaceId();
  const ticket = await prisma.ticket.findFirst({
    where: { id: ticketId, tenantId: TENANT_ID, space, deletedAt: null },
    select: { id: true, clientId: true },
  });
  if (!ticket) throw new NotFoundError("Chamado não encontrado");

  if (!spaceHasClients(space)) {
    return {
      enabled: false,
      currentClientId: ticket.clientId,
      suggestedClientId: null,
      options: [],
      lockedReason: null,
    };
  }

  const active = await prisma.client.findMany({
    where: { tenantId: TENANT_ID, space, status: "ACTIVE", deletedAt: null },
    select: { id: true, companyName: true },
    orderBy: { companyName: "asc" },
  });
  const options: TicketClientOption[] = active.map((c) => ({
    ...c,
    active: true,
  }));

  // O Client já vinculado continua visível mesmo que tenha deixado de estar
  // ATIVO — senão o seletor mostraria "sem cliente" para um chamado que tem.
  if (ticket.clientId && !active.some((c) => c.id === ticket.clientId)) {
    const current = await prisma.client.findFirst({
      where: { id: ticket.clientId, tenantId: TENANT_ID, space },
      select: { id: true, companyName: true },
    });
    if (current) options.unshift({ ...current, active: false });
  }

  return {
    enabled: true,
    currentClientId: ticket.clientId,
    suggestedClientId: suggestTicketClientId(
      ticket.clientId,
      active.map((c) => c.id),
    ),
    options,
    lockedReason: ticket.clientId
      ? await clientLinkLockReason(prisma, space, ticket.id)
      : null,
  };
}

/**
 * Grava o Client do chamado e das Tasks dele, DENTRO da transação de quem
 * chama. Devolve a mudança, ou `null` quando nada mudou (idempotente: repetir
 * a mesma escolha não grava nem gera trilha).
 *
 * - Client novo: mesmo tenant e espaço do chamado, ATIVO, não removido.
 * - Trocar ou tirar um Client existente é recusado se as horas já entraram
 *   num fechamento ativo. A checagem roda sob o MESMO advisory lock que o
 *   fechamento usa para aquele Client, então um fechamento gerado em
 *   paralelo nunca passa entre a checagem e a troca.
 * - Tasks: só as que estavam sem Client ou com o Client antigo do chamado.
 *   Uma Task que alguém apontou para outro Client à mão fica como está.
 *
 * O Client atual é relido sob um lock do próprio chamado: duas trocas
 * simultâneas leriam o mesmo "antigo", e a segunda atualizaria o chamado sem
 * alcançar as Tasks que a primeira já tinha mudado.
 */
export async function applyTicketClientTx(
  tx: Prisma.TransactionClient,
  target: { id: string; space: string },
  clientId: string | null,
): Promise<TicketClientChange | null> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`ticket-client:${TENANT_ID}:${target.id}`})::bigint)`;
  const current = await tx.ticket.findUniqueOrThrow({
    where: { id: target.id },
    select: { clientId: true },
  });
  const ticket = { ...target, clientId: current.clientId };

  if (ticket.clientId === clientId) return null;
  if (!spaceHasClients(ticket.space)) {
    throw new BadRequestError("Este espaço não tem carteira de clientes.");
  }

  if (clientId) {
    const client = await tx.client.findFirst({
      where: {
        id: clientId,
        tenantId: TENANT_ID,
        space: ticket.space,
        status: "ACTIVE",
        deletedAt: null,
      },
      select: { id: true },
    });
    if (!client) {
      throw new BadRequestError(
        "Cliente não encontrado entre os clientes ativos deste espaço.",
      );
    }
  }

  if (ticket.clientId) {
    await lockClient(
      tx,
      { tenantId: TENANT_ID, space: ticket.space },
      ticket.clientId,
    );
    const locked = await clientLinkLockReason(tx, ticket.space, ticket.id);
    if (locked) throw new ConflictError(locked);
  }

  await tx.ticket.update({ where: { id: ticket.id }, data: { clientId } });
  await tx.task.updateMany({
    where: {
      tenantId: TENANT_ID,
      space: ticket.space,
      ticketId: ticket.id,
      deletedAt: null,
      OR: [
        { clientId: null },
        ...(ticket.clientId ? [{ clientId: ticket.clientId }] : []),
      ],
    },
    data: { clientId },
  });

  return { fromClientId: ticket.clientId, toClientId: clientId };
}

/** Vínculo pelo card do chamado (fora da triagem). */
export async function setTicketClient(
  ticketId: string,
  clientId: string | null,
): Promise<{ code: string; change: TicketClientChange | null }> {
  const space = await getActiveSpaceId();
  return prisma.$transaction(async (tx) => {
    const ticket = await tx.ticket.findFirst({
      where: { id: ticketId, tenantId: TENANT_ID, space, deletedAt: null },
      select: { id: true, code: true, space: true },
    });
    if (!ticket) throw new NotFoundError("Chamado não encontrado");
    const change = await applyTicketClientTx(tx, ticket, clientId);
    return { code: ticket.code, change };
  });
}
