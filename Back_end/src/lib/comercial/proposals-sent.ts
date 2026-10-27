/**
 * "Propostas enviadas" num intervalo — fonte oficial: o PRIMEIRO
 * `CommercialFlowEvent` `proposal.sent` de cada proposta (não `Deal.stage`,
 * que só diz onde o negócio está agora). Cada proposta conta uma única vez,
 * pela data do primeiro envio: reenvio administrativo (`updateProposal`
 * genérico não passa por `canTransition`, ver lib/propostas/status.ts) não
 * faz a mesma proposta contar de novo num período posterior.
 *
 * Neutra de tela: tenant e espaço explícitos. O Dashboard
 * (`computeProposalsSentInRange`) e as Metas (`lib/goals`) leem daqui — uma
 * regra só. A contagem é POR PROPOSTA; o funil por negócio (GOALS.8) é outra
 * pergunta.
 */

import type { Prisma } from "@prisma/client";
import { prisma } from "@backend/lib/prisma";

export async function countProposalsFirstSentInRange(params: {
  tenantId: string;
  space: string;
  /** Início inclusivo. */
  start: Date;
  /** Fim exclusivo. */
  end: Date;
  /**
   * Filtro de CRM (vendedor, origem, pipeline): só conta proposta cujo Deal
   * ATUAL bate nele. Sem filtro, conta toda proposta enviada.
   */
  dealWhere?: Prisma.DealWhereInput;
}): Promise<number> {
  const { tenantId, space, start, end, dealWhere } = params;

  // Primeiro envio de cada proposta, sem filtro de período ainda — o filtro
  // é sobre a data do PRIMEIRO evento, nunca sobre "algum evento no período".
  const firstSent = await prisma.commercialFlowEvent.groupBy({
    by: ["proposalId"],
    where: {
      tenantId,
      space,
      type: "proposal.sent",
      proposalId: { not: null },
    },
    _min: { createdAt: true },
  });

  const proposalIds = firstSent
    .filter((row) => {
      const first = row._min.createdAt;
      return first != null && first >= start && first < end;
    })
    .map((row) => row.proposalId)
    .filter((id): id is string => Boolean(id));

  if (proposalIds.length === 0) return 0;

  // Soft delete da proposta sempre respeitado. O dealId usado pro filtro de
  // CRM é o ATUAL (lido da Proposal agora), não o que estava no evento — o
  // vínculo com o CRM pode ter sido feito depois do primeiro envio.
  const proposals = await prisma.proposal.findMany({
    where: {
      id: { in: proposalIds },
      tenantId,
      space,
      deletedAt: null,
    },
    select: { id: true, dealId: true },
  });

  if (!dealWhere) return proposals.length;

  // Filtro de CRM ativo: sem deal vinculado, não há como atribuir a proposta
  // ao vendedor/origem/pipeline pedido, então ela não entra (não ignora o
  // filtro em silêncio).
  const dealIds = proposals
    .map((p) => p.dealId)
    .filter((id): id is string => Boolean(id));
  const matchingDeals = dealIds.length
    ? await prisma.deal.findMany({
        where: { id: { in: dealIds }, ...dealWhere },
        select: { id: true },
      })
    : [];
  const matchingDealIds = new Set(matchingDeals.map((d) => d.id));
  return proposals.filter((p) => p.dealId && matchingDealIds.has(p.dealId))
    .length;
}
