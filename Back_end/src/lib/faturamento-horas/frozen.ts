/**
 * Sessão (TaskTimeEntry) congelada por fechamento.
 *
 * Enquanto a linha está num fechamento DRAFT, a sessão ainda pode ser
 * corrigida (o "Recalcular"/a finalização detectam a mudança). Em
 * FINALIZED/INVOICED o valor já é snapshot: mexer na sessão faria o fato e o
 * que foi cobrado divergirem em silêncio — a correção é cancelar/estornar o
 * fechamento (devolve as fontes) e gerar outro.
 */

import type { Prisma } from "@prisma/client";
import { ConflictError } from "@backend/lib/api-errors";

/** Chave da trava por tenant + espaço + cliente (gerar, recalcular, finalizar,
 *  cancelar, cobrar e agora corrigir sessão faturada). */
export function billingClientLockKey(
  tenantId: string,
  space: string,
  clientId: string,
): string {
  return `billing-run:${tenantId}:${space}:${clientId}`;
}

export const FROZEN_ENTRY_MESSAGE =
  "Esta sessão já faz parte de um fechamento por horas finalizado ou cobrado e não pode ser alterada. Para corrigir, cancele ou estorne o fechamento em Financeiro › Faturamento por horas e gere outro.";

export async function assertTimeEntryNotFrozen(
  tx: Prisma.TransactionClient,
  input: { tenantId: string; entryId: string },
): Promise<void> {
  // Cliente da sessão pela MESMA regra da coleta (chamado → cliente do
  // chamado; senão projeto → cliente do projeto). Sem cliente não há
  // cobrança possível e a trava é dispensável.
  const entry = await tx.taskTimeEntry.findFirst({
    where: { id: input.entryId, tenantId: input.tenantId },
    select: {
      space: true,
      task: { select: { ticketId: true, projectPlanId: true } },
    },
  });
  if (!entry) return;
  let clientId: string | null = null;
  if (entry.task.ticketId) {
    const ticket = await tx.ticket.findUnique({
      where: { id: entry.task.ticketId },
      select: { clientId: true },
    });
    clientId = ticket?.clientId ?? null;
  } else if (entry.task.projectPlanId) {
    const plan = await tx.projectPlan.findUnique({
      where: { id: entry.task.projectPlanId },
      select: { clientId: true },
    });
    clientId = plan?.clientId ?? null;
  }
  if (!clientId) return;

  // A trava vem ANTES da consulta: uma finalização concorrente (inclusive a
  // do cron, que cria e finaliza em seguida) termina antes de lermos, ou
  // espera esta edição. Sem isso, uma edição que ainda não via linha podia
  // commitar depois de a sessão ser congelada.
  const key = billingClientLockKey(input.tenantId, entry.space, clientId);
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${key})::bigint)`;

  const frozen = await tx.billingLine.findFirst({
    where: {
      tenantId: input.tenantId,
      sourceType: { in: ["PROJECT_TIME", "TICKET_TIME"] },
      sourceId: input.entryId,
      releasedAt: null,
      billingRun: { status: { in: ["FINALIZED", "INVOICED"] } },
    },
    select: { id: true },
  });
  if (frozen) throw new ConflictError(FROZEN_ENTRY_MESSAGE);
}
