import { describe, expect, it } from "vitest";
import {
  deriveCanonicalProposal,
  getAmbiguityResolutionCandidates,
} from "./proposal-selection";
import type { ProposalStatus } from "./types";

function p(id: string, status: ProposalStatus, isCurrent = false) {
  return { id, status, isCurrent };
}

describe("deriveCanonicalProposal", () => {
  it("zero propostas: nenhuma canônica, não é ambíguo", () => {
    const result = deriveCanonicalProposal([]);
    expect(result).toEqual({ proposal: null, ambiguous: false });
  });

  it("uma única proposta DRAFT: ela é a canônica", () => {
    const draft = p("1", "DRAFT");
    const result = deriveCanonicalProposal([draft]);
    expect(result).toEqual({ proposal: draft, ambiguous: false });
  });

  it("uma única proposta SENT: ela é a canônica", () => {
    const sent = p("1", "SENT");
    expect(deriveCanonicalProposal([sent])).toEqual({
      proposal: sent,
      ambiguous: false,
    });
  });

  it("ACCEPTED sempre vence, mesmo com outras não-terminais coexistindo", () => {
    const draft = p("1", "DRAFT");
    const accepted = p("2", "ACCEPTED");
    const sent = p("3", "SENT");
    const result = deriveCanonicalProposal([draft, accepted, sent]);
    expect(result).toEqual({ proposal: accepted, ambiguous: false });
  });

  it("COMPLETED sempre vence, mesmo com outras coexistindo", () => {
    const completed = p("1", "COMPLETED");
    const draft = p("2", "DRAFT");
    expect(deriveCanonicalProposal([draft, completed])).toEqual({
      proposal: completed,
      ambiguous: false,
    });
  });

  it("2+ não-terminais SEM flag: ambíguo, nunca escolhe pela mais recente", () => {
    const a = p("1", "DRAFT");
    const b = p("2", "SENT");
    const result = deriveCanonicalProposal([a, b]);
    expect(result.proposal).toBeNull();
    expect(result.ambiguous).toBe(true);
  });

  it("proposta flagada isCurrent mas já REJECTED/EXPIRED/CANCELLED nunca vence (achado do revisor automático, PR #260 — nada limpa o flag numa transição negativa)", () => {
    const deadButFlagged = p("1", "REJECTED", true);
    const replacement = p("2", "DRAFT");
    const result = deriveCanonicalProposal([deadButFlagged, replacement]);
    // a flag morta é ignorada; cai pra regra 4 (única não-terminal restante).
    expect(result).toEqual({ proposal: replacement, ambiguous: false });
  });

  it("proposta flagada isCurrent mas EXPIRED, sem nenhuma outra não-terminal: nenhuma canônica (não 'ambígua', só nenhuma elegível)", () => {
    const deadButFlagged = p("1", "EXPIRED", true);
    const result = deriveCanonicalProposal([deadButFlagged]);
    expect(result).toEqual({ proposal: null, ambiguous: false });
  });

  it("2+ não-terminais, uma flagada isCurrent: essa vence (desempate)", () => {
    const a = p("1", "DRAFT");
    const b = p("2", "SENT", true);
    const result = deriveCanonicalProposal([a, b]);
    expect(result).toEqual({ proposal: b, ambiguous: false });
  });

  it("2+ ACCEPTED/COMPLETED legadas sem flag: ambíguo/fail-closed (decisão aprovada)", () => {
    const a = p("1", "ACCEPTED");
    const b = p("2", "COMPLETED");
    const result = deriveCanonicalProposal([a, b]);
    expect(result.proposal).toBeNull();
    expect(result.ambiguous).toBe(true);
  });

  it("2+ ACCEPTED/COMPLETED legadas, uma flagada isCurrent: desempata por flag", () => {
    const a = p("1", "ACCEPTED", true);
    const b = p("2", "COMPLETED");
    const result = deriveCanonicalProposal([a, b]);
    expect(result).toEqual({ proposal: a, ambiguous: false });
  });

  it("2+ ACCEPTED/COMPLETED legadas com 2 flagadas: ainda ambíguo (inconsistência de dado)", () => {
    const a = p("1", "ACCEPTED", true);
    const b = p("2", "COMPLETED", true);
    const result = deriveCanonicalProposal([a, b]);
    expect(result.proposal).toBeNull();
    expect(result.ambiguous).toBe(true);
  });

  it("REJECTED/EXPIRED/CANCELLED nunca contam como canônicas nem entram na ambiguidade", () => {
    const rejected = p("1", "REJECTED");
    const expired = p("2", "EXPIRED");
    const cancelled = p("3", "CANCELLED");
    const result = deriveCanonicalProposal([rejected, expired, cancelled]);
    expect(result).toEqual({ proposal: null, ambiguous: false });
  });

  it("uma não-terminal + várias terminais-negativas: a não-terminal é a canônica", () => {
    const rejected = p("1", "REJECTED");
    const draft = p("2", "DRAFT");
    const cancelled = p("3", "CANCELLED");
    const result = deriveCanonicalProposal([rejected, draft, cancelled]);
    expect(result).toEqual({ proposal: draft, ambiguous: false });
  });

  it("nunca decide por ordem de criação/posição no array — resultado é o mesmo independente da ordem", () => {
    const a = p("1", "DRAFT");
    const b = p("2", "SENT", true);
    const result1 = deriveCanonicalProposal([a, b]);
    const result2 = deriveCanonicalProposal([b, a]);
    expect(result1).toEqual(result2);
    expect(result1.proposal?.id).toBe("2");
  });
});

describe("getAmbiguityResolutionCandidates (revisão final #261, blocker 2)", () => {
  it("sem ambiguidade (canônica clara): nenhum candidato", () => {
    const only = p("1", "DRAFT");
    expect(getAmbiguityResolutionCandidates([only])).toEqual([]);
  });

  it("sem ambiguidade (ACCEPTED única): nenhum candidato, mesmo com outras coexistindo", () => {
    const accepted = p("1", "ACCEPTED");
    const draft = p("2", "DRAFT");
    expect(getAmbiguityResolutionCandidates([accepted, draft])).toEqual([]);
  });

  it("caso 2 — ambiguidade entre DRAFT/SENT/VIEWED: só essas são elegíveis", () => {
    const a = p("1", "DRAFT");
    const b = p("2", "SENT");
    const result = getAmbiguityResolutionCandidates([a, b]);
    expect(result).toEqual([a, b]);
  });

  it("caso 1 — 2+ ACCEPTED/COMPLETED legadas ambíguas: só ACCEPTED/COMPLETED são elegíveis, NUNCA uma DRAFT coexistindo", () => {
    const acceptedA = p("1", "ACCEPTED");
    const completedB = p("2", "COMPLETED");
    const draft = p("3", "DRAFT");
    const result = getAmbiguityResolutionCandidates([
      acceptedA,
      completedB,
      draft,
    ]);
    expect(result).toEqual([acceptedA, completedB]);
    expect(result.some((c) => c.id === draft.id)).toBe(false);
  });

  it("REJECTED/EXPIRED/CANCELLED nunca são elegíveis, mesmo dentro de um grupo ambíguo (caso 2)", () => {
    const a = p("1", "DRAFT");
    const b = p("2", "SENT");
    const rejected = p("3", "REJECTED");
    const expired = p("4", "EXPIRED");
    const cancelled = p("5", "CANCELLED");
    const result = getAmbiguityResolutionCandidates([
      a,
      b,
      rejected,
      expired,
      cancelled,
    ]);
    expect(result).toEqual([a, b]);
  });

  it("REJECTED/EXPIRED/CANCELLED nunca são elegíveis, mesmo dentro de um grupo ambíguo (caso 1)", () => {
    const acceptedA = p("1", "ACCEPTED");
    const completedB = p("2", "COMPLETED");
    const rejected = p("3", "REJECTED");
    const result = getAmbiguityResolutionCandidates([
      acceptedA,
      completedB,
      rejected,
    ]);
    expect(result).toEqual([acceptedA, completedB]);
  });
});
