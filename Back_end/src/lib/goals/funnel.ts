/**
 * Funil reverso com dados reais (GOALS.8) — por NEGÓCIO, não por proposta.
 *
 * Taxas históricas: lead → negócio com proposta → venda (Deal WON que teve
 * proposta). Self-service sem proposta fica fora da taxa proposta→venda, para
 * não estourar 100% nem distorcer o necessário. Ticket médio em R$ ainda sem
 * fonte confiável (D3): receita restante não vira vendas.
 */

import { prisma } from "@backend/lib/prisma";
import { shiftDateKey } from "@backend/lib/tickets/business-calendar";
import { dayKeyInZone } from "@backend/lib/usuarios/classify-hours";
import {
  isSampleSufficient,
  reverseFunnel,
  type RateSample,
  type ReverseFunnelResult,
} from "./engine";
import { startOfLocalDay } from "./periods";
import type { GoalScope } from "./types";

export interface FunnelWindow {
  from: Date;
  to: Date;
  /** Dias corridos da janela usada (90 ou 180). */
  days: 90 | 180;
}

export interface DealFunnelSamples {
  window: FunnelWindow;
  leads: number;
  /** Negócios cujo primeiro `proposal.sent` caiu na janela. */
  dealsWithProposal: number;
  /** WON na janela que tiveram ao menos uma proposta (coorte da taxa). */
  salesWithProposal: number;
  /** Todo WON na janela (inclui self-service sem proposta). */
  salesTotal: number;
  leadToProposal: RateSample;
  proposalToSale: RateSample;
}

async function countDealsCreated(
  scope: GoalScope,
  from: Date,
  to: Date,
): Promise<number> {
  return prisma.deal.count({
    where: {
      tenantId: scope.tenantId,
      space: scope.space,
      deletedAt: null,
      createdAt: { gte: from, lt: to },
    },
  });
}

/** Negócios com primeiro envio de proposta na janela. */
async function countDealsFirstProposalInRange(
  scope: GoalScope,
  from: Date,
  to: Date,
): Promise<number> {
  const firstSent = await prisma.commercialFlowEvent.groupBy({
    by: ["proposalId"],
    where: {
      tenantId: scope.tenantId,
      space: scope.space,
      type: "proposal.sent",
      proposalId: { not: null },
    },
    _min: { createdAt: true },
  });
  const proposalIds = firstSent
    .filter((row) => {
      const at = row._min.createdAt;
      return row.proposalId != null && at != null && at >= from && at < to;
    })
    .map((row) => row.proposalId as string);
  if (proposalIds.length === 0) return 0;

  const proposals = await prisma.proposal.findMany({
    where: {
      id: { in: proposalIds },
      tenantId: scope.tenantId,
      space: scope.space,
      deletedAt: null,
      dealId: { not: null },
    },
    select: { dealId: true },
  });
  return new Set(
    proposals.map((p) => p.dealId).filter((id): id is string => Boolean(id)),
  ).size;
}

async function countWonInRange(
  scope: GoalScope,
  from: Date,
  to: Date,
  opts: { requireProposal: boolean },
): Promise<number> {
  const won = await prisma.deal.findMany({
    where: {
      tenantId: scope.tenantId,
      space: scope.space,
      deletedAt: null,
      stage: "WON",
      wonAt: { gte: from, lt: to },
    },
    select: { id: true },
  });
  if (won.length === 0) return 0;
  if (!opts.requireProposal) return won.length;

  const dealIds = won.map((d) => d.id);
  const proposals = await prisma.proposal.findMany({
    where: {
      tenantId: scope.tenantId,
      space: scope.space,
      deletedAt: null,
      dealId: { in: dealIds },
    },
    select: { dealId: true, id: true },
  });
  if (proposals.length === 0) return 0;
  const proposalIds = proposals.map((p) => p.id);
  const withSent = await prisma.commercialFlowEvent.findMany({
    where: {
      tenantId: scope.tenantId,
      space: scope.space,
      type: "proposal.sent",
      proposalId: { in: proposalIds },
    },
    select: { proposalId: true },
  });
  const sentProposalIds = new Set(
    withSent.map((e) => e.proposalId).filter((id): id is string => Boolean(id)),
  );
  const dealsWithSent = new Set(
    proposals
      .filter((p) => p.dealId && sentProposalIds.has(p.id))
      .map((p) => p.dealId as string),
  );
  return dealsWithSent.size;
}

async function samplesInWindow(
  scope: GoalScope,
  from: Date,
  to: Date,
  days: 90 | 180,
): Promise<DealFunnelSamples> {
  const [leads, dealsWithProposal, salesWithProposal, salesTotal] =
    await Promise.all([
      countDealsCreated(scope, from, to),
      countDealsFirstProposalInRange(scope, from, to),
      countWonInRange(scope, from, to, { requireProposal: true }),
      countWonInRange(scope, from, to, { requireProposal: false }),
    ]);
  return {
    window: { from, to, days },
    leads,
    dealsWithProposal,
    salesWithProposal,
    salesTotal,
    leadToProposal: {
      numerator: dealsWithProposal,
      denominator: leads,
    },
    proposalToSale: {
      numerator: salesWithProposal,
      denominator: dealsWithProposal,
    },
  };
}

/**
 * Taxas históricas por negócio: tenta 90 dias; se a amostra de QUALQUER etapa
 * for insuficiente, amplia para 180. Nunca inventa percentual.
 */
export async function loadDealFunnelSamples(
  scope: GoalScope,
  opts: { now?: Date; timeZone: string },
): Promise<DealFunnelSamples> {
  const now = opts.now ?? new Date();
  const todayKey = dayKeyInZone(now, opts.timeZone);
  const tomorrowKey = shiftDateKey(todayKey, 1);
  const toExclusive = startOfLocalDay(tomorrowKey, opts.timeZone);

  const from90Key = shiftDateKey(tomorrowKey, -90);
  const samples90 = await samplesInWindow(
    scope,
    startOfLocalDay(from90Key, opts.timeZone),
    toExclusive,
    90,
  );
  if (
    isSampleSufficient(samples90.leadToProposal) &&
    isSampleSufficient(samples90.proposalToSale)
  ) {
    return samples90;
  }

  const from180Key = shiftDateKey(tomorrowKey, -180);
  return samplesInWindow(
    scope,
    startOfLocalDay(from180Key, opts.timeZone),
    toExclusive,
    180,
  );
}

export interface FunnelRecommendation {
  remainingSales: number;
  result: ReverseFunnelResult;
  samples: DealFunnelSamples;
  /** Ticket médio ainda sem fonte (D3) — só relevante para meta em R$. */
  averageTicketReliable: false;
}

/**
 * Recomendação a partir da falta em VENDAS. Meta em R$ não converte (ticket
 * sem fonte): a UI deve mostrar a mensagem, não chamar isto com receita.
 */
export function recommendFromSalesRemaining(
  remainingSales: number,
  samples: DealFunnelSamples,
): FunnelRecommendation {
  return {
    remainingSales,
    result: reverseFunnel({
      remainingSales,
      proposalToSale: samples.proposalToSale,
      leadToProposal: samples.leadToProposal,
    }),
    samples,
    averageTicketReliable: false,
  };
}
