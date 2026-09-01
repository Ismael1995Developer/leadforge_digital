/**
 * PR 6 (Proposal ↔ Deal) — derivação pura de qual Proposal é a comercial
 * ATUAL/canônica de um Deal, quando ele tem várias (alternativas, revisões
 * e renegociações nunca são somadas — regra de negócio aprovada).
 *
 * Nunca decide por "criada mais recente" (regra explícita aprovada) — só
 * por status (ACCEPTED/COMPLETED sempre vence) e pelo flag `isCurrent`
 * (setado no repositório, nunca aqui). Estado ambíguo (2+ candidatas sem
 * uma vencedora inequívoca) devolve `proposal: null, ambiguous: true` —
 * nunca escolhe arbitrariamente.
 *
 * Função pura (sem I/O, sem import server-only) — importável tanto no
 * servidor (gate de avanço de stage, DealDTO.commercialValue) quanto em
 * componentes client (ex.: `PropostasList.tsx` computando o KPI "Valor
 * total" sem somar alternativas).
 */

import type { ProposalStatus } from "./types";

const NON_TERMINAL_STATUSES: ProposalStatus[] = ["DRAFT", "SENT", "VIEWED"];

function isNonTerminal(status: ProposalStatus): boolean {
  return NON_TERMINAL_STATUSES.includes(status);
}

function isCanonicalStatus(status: ProposalStatus): boolean {
  return status === "ACCEPTED" || status === "COMPLETED";
}

export interface CanonicalProposalCandidate {
  id: string;
  status: ProposalStatus;
  isCurrent: boolean;
}

export interface CanonicalProposalResult<T> {
  /** A Proposal canônica/atual, ou `null` se nenhuma ou ambígua. */
  proposal: T | null;
  /** true quando existiam candidatas mas nenhuma pôde ser escolhida sem
   *  adivinhar (nunca decide por data de criação). */
  ambiguous: boolean;
}

/**
 * Deriva a Proposal canônica/atual entre as do MESMO Deal.
 *
 * Ordem de decisão (nunca por data):
 * 1. ACCEPTED/COMPLETED — havendo exatamente uma, ela vence sempre.
 * 2. Múltiplas ACCEPTED/COMPLETED (dado legado — não deve mais acontecer
 *    daqui pra frente): só desempata se exatamente uma estiver
 *    `isCurrent`; senão, ambíguo/fail-closed.
 * 3. Sem nenhuma ACCEPTED/COMPLETED: a que estiver `isCurrent` E ainda for
 *    NÃO-TERMINAL (no máximo uma, garantido no repositório) — 2+ flagadas
 *    por inconsistência de dado também cai em ambíguo/fail-closed. Uma
 *    proposta flagada que virou REJECTED/EXPIRED/CANCELLED nunca conta
 *    aqui (achado do revisor automático, PR #260): nada no repositório
 *    limpa `isCurrent` numa transição negativa, então sem este filtro uma
 *    proposta morta continuaria "vencendo" pra sempre.
 * 4. Nenhuma flagada elegível: havendo exatamente UMA proposta não-terminal
 *    (DRAFT/SENT/VIEWED), ela é a atual — cobre de graça todo Deal com
 *    proposta única, sem exigir backfill de migration.
 * 5. Zero proposals, ou 2+ não-terminais sem flag — sem canônica; só é
 *    "ambíguo" no caso de 2+ (zero propostas é "nenhuma", não "ambíguo").
 */
export function deriveCanonicalProposal<T extends CanonicalProposalCandidate>(
  proposals: readonly T[],
): CanonicalProposalResult<T> {
  const canonicalStatused = proposals.filter((p) =>
    isCanonicalStatus(p.status),
  );
  if (canonicalStatused.length === 1) {
    return { proposal: canonicalStatused[0], ambiguous: false };
  }
  if (canonicalStatused.length > 1) {
    const flagged = canonicalStatused.filter((p) => p.isCurrent);
    if (flagged.length === 1) {
      return { proposal: flagged[0], ambiguous: false };
    }
    return { proposal: null, ambiguous: true };
  }

  const flaggedCurrent = proposals.filter(
    (p) => p.isCurrent && isNonTerminal(p.status),
  );
  if (flaggedCurrent.length === 1) {
    return { proposal: flaggedCurrent[0], ambiguous: false };
  }
  if (flaggedCurrent.length > 1) {
    return { proposal: null, ambiguous: true };
  }

  const nonTerminal = proposals.filter((p) => isNonTerminal(p.status));
  if (nonTerminal.length === 1) {
    return { proposal: nonTerminal[0], ambiguous: false };
  }
  return { proposal: null, ambiguous: nonTerminal.length > 1 };
}
