/**
 * Indicadores da lista de propostas (Feature-045.4). Saíram da tela
 * (`PropostasList`) para o servidor: com a lista paginada, somar no navegador
 * daria o total só da página. Mesma regra de antes (PR 6):
 *
 * "Valor total" nunca soma alternativas do mesmo Deal. Exclui
 * rejeitadas/expiradas/canceladas; das que sobram, propostas vinculadas a um
 * Deal só contam pelo total da canônica/atual desse Deal
 * (`deriveCanonicalProposal`) — propostas avulsas (sem `dealId`) contam
 * individualmente, já que não têm "irmãs" pra disputar o valor.
 */

import { deriveCanonicalProposal } from "./proposal-selection";
import type { ProposalStatus } from "./types";

export const NEGATIVE_TERMINAL_STATUSES: ReadonlySet<ProposalStatus> = new Set([
  "REJECTED",
  "EXPIRED",
  "CANCELLED",
]);

export interface ProposalStatRow {
  id: string;
  status: ProposalStatus;
  isCurrent: boolean;
  dealId: string | null;
  total: number;
}

export interface ProposalListStats {
  count: number;
  accepted: number;
  /** Valor comercial em reais (sem alternativas duplicadas). */
  total: number;
}

export function commercialTotal(rows: readonly ProposalStatRow[]): number {
  const byDeal = new Map<string, ProposalStatRow[]>();
  let avulsasTotal = 0;
  for (const p of rows) {
    if (NEGATIVE_TERMINAL_STATUSES.has(p.status)) continue;
    if (p.dealId) {
      const group = byDeal.get(p.dealId) ?? [];
      group.push(p);
      byDeal.set(p.dealId, group);
    } else {
      avulsasTotal += p.total;
    }
  }
  let dealsTotal = 0;
  for (const group of byDeal.values()) {
    const canonical = deriveCanonicalProposal(group).proposal;
    if (canonical) dealsTotal += canonical.total;
  }
  return avulsasTotal + dealsTotal;
}

export function proposalListStats(
  rows: readonly ProposalStatRow[],
): ProposalListStats {
  return {
    count: rows.length,
    accepted: rows.filter((p) => p.status === "ACCEPTED").length,
    total: commercialTotal(rows),
  };
}
