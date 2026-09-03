/**
 * PR9C — Reconciliação comercial: repara os dois pontos onde um efeito
 * pós-commit pode ficar pendente sem que nada trave (crash, exceção
 * engolida, replay perdido) e sem depender de o operador perceber:
 *
 * 1. `reconcileAcceptedProposals` — Proposal já ACCEPTED sem o artefato
 *    obrigatório (Invoice avulsa one-time, ou Contract recorrente).
 * 2. `reconcilePaidInitialCharges` — Invoice de cobrança inicial já PAID
 *    cujo Deal ainda não avançou pra WON.
 *
 * Os dois só chamam os MESMOS caminhos idempotentes já usados no fluxo
 * normal (`ensureAcceptedProposalArtifacts`,
 * `advanceDealAfterInitialChargeSettled`) — nunca escrevem Contract/
 * Invoice/Deal.stage diretamente, nunca decidem regra de negócio nova.
 * Não confiam em nenhum sinal externo (n8n só pode CHAMAR o cron que usa
 * isto, nunca decide o que reparar).
 */

import { prisma } from "@/lib/prisma";
import type { SpaceId } from "@/lib/spaces/config";
import {
  getProposal,
  ensureAcceptedProposalArtifacts,
} from "@/lib/propostas/repository";
import { advanceDealAfterInitialChargeSettled } from "@/lib/crm/repository";
import { logError } from "@/lib/observability/logger";

const TENANT_ID = "leadforge";

export interface ReconciliationSummary {
  scanned: number;
  repaired: number;
  noop: number;
  failed: number;
}

export interface ReconciliationParams {
  tenantId?: string;
  space: SpaceId;
  limit: number;
}

/** Repara Proposal ACCEPTED sem Invoice/Contract — ver item 6 do PR9C. */
export async function reconcileAcceptedProposals(
  params: ReconciliationParams,
): Promise<ReconciliationSummary> {
  const tenantId = params.tenantId ?? TENANT_ID;
  const { space, limit } = params;

  const candidates = await prisma.proposal.findMany({
    where: { tenantId, space, status: "ACCEPTED", deletedAt: null },
    select: { id: true },
    orderBy: [{ updatedAt: "asc" }, { id: "asc" }],
    take: limit,
  });

  let repaired = 0;
  let noop = 0;
  let failed = 0;

  for (const row of candidates) {
    try {
      const proposal = await getProposal(row.id, space);
      if (!proposal) {
        noop++;
        continue;
      }
      const result = await ensureAcceptedProposalArtifacts(proposal, space);
      if (result.repaired) repaired++;
      else noop++;
    } catch (err) {
      failed++;
      try {
        await logError({
          scope: "comercial",
          action: "accepted-proposal-reconciliation",
          error: err,
          message: `Falha ao reconciliar a proposta ${row.id}.`,
          tenantId,
          space,
          metadata: { proposalId: row.id },
        });
      } catch {
        // logError não pode propagar por cima do erro original.
      }
    }
  }

  return { scanned: candidates.length, repaired, noop, failed };
}

/**
 * Repara Invoice de cobrança inicial já PAID cujo Deal ficou preso antes de
 * WON — ver item 7 do PR9C. Só chama `advanceDealAfterInitialChargeSettled`
 * quando já confirmou (fora dela) que existe um Deal no MESMO tenant/space
 * ainda não WON; nos demais casos (sem Deal, ou já WON) é sempre no-op —
 * nunca escreve `Deal.stage` diretamente.
 */
export async function reconcilePaidInitialCharges(
  params: ReconciliationParams,
): Promise<ReconciliationSummary> {
  const tenantId = params.tenantId ?? TENANT_ID;
  const { space, limit } = params;

  const candidates = await prisma.invoice.findMany({
    where: {
      tenantId,
      space,
      type: "RECEIVABLE",
      isInitialCharge: true,
      status: "PAID",
      deletedAt: null,
      proposalId: { not: null },
    },
    select: { id: true, proposalId: true },
    orderBy: [{ updatedAt: "asc" }, { id: "asc" }],
    take: limit,
  });

  let repaired = 0;
  let noop = 0;
  let failed = 0;

  for (const invoice of candidates) {
    const proposalId = invoice.proposalId;
    if (!proposalId) continue;
    try {
      const proposal = await prisma.proposal.findFirst({
        where: { id: proposalId, tenantId, space, deletedAt: null },
        select: { dealId: true },
      });
      if (!proposal?.dealId) {
        noop++;
        continue;
      }
      const deal = await prisma.deal.findFirst({
        where: { id: proposal.dealId, tenantId, space, deletedAt: null },
        select: { stage: true },
      });
      if (!deal || deal.stage === "WON") {
        noop++;
        continue;
      }
      await advanceDealAfterInitialChargeSettled({
        proposalId,
        tenantId,
        space,
      });
      repaired++;
    } catch (err) {
      failed++;
      try {
        await logError({
          scope: "comercial",
          action: "paid-initial-charge-reconciliation",
          error: err,
          message: `Falha ao reconciliar a cobrança inicial da Invoice ${invoice.id}.`,
          tenantId,
          space,
          metadata: { invoiceId: invoice.id, proposalId },
        });
      } catch {
        // logError não pode propagar por cima do erro original.
      }
    }
  }

  return { scanned: candidates.length, repaired, noop, failed };
}
