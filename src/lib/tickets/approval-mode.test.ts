/**
 * As três modalidades de aprovação, e as transições entre elas.
 *
 * Dois casos são os fáceis de errar:
 *
 * - "preservar o comportamento anterior": quem nunca configurou nada NÃO
 *   escolheu dispensar aprovação, e tratar a ausência como `false` mudaria o
 *   comportamento de todos os espaços em silêncio.
 * - `DISABLED` dispensa a aprovação OPERACIONAL e só ela. O limite de
 *   exposição é controle sobre dinheiro e continua valendo — senão desativar
 *   a aprovação externa viraria um jeito silencioso de desligar o limite.
 */

import { describe, expect, it } from "vitest";
import {
  APPROVAL_REASON_LABELS,
  decideApprovalNeed,
  resolveApprovalMode,
  triageOutcomeFor,
} from "./approval-mode";

describe("resolveApprovalMode", () => {
  it("sem configuração: modo LEGADO, não 'desativado'", () => {
    // A distinção é o ponto: ausência de linha ≠ escolha de dispensar.
    expect(resolveApprovalMode(null)).toBe("LEGACY_EXPOSURE");
  });

  it("configurado para exigir → REQUIRED", () => {
    expect(resolveApprovalMode({ requireExternalApproval: true })).toBe(
      "REQUIRED",
    );
  });

  it("configurado para dispensar → DISABLED", () => {
    expect(resolveApprovalMode({ requireExternalApproval: false })).toBe(
      "DISABLED",
    );
  });
});

describe("modo LEGADO — comportamento anterior preservado", () => {
  it("acima do limite: vai ao aprovador, como sempre foi", () => {
    const r = decideApprovalNeed({
      mode: "LEGACY_EXPOSURE",
      billingKind: "BILLABLE",
      exceedsExposureLimit: true,
    });
    expect(r).toEqual({
      requiresApproval: true,
      kind: "FINANCIAL",
      reason: "OVER_EXPOSURE_LIMIT",
    });
  });

  it("dentro do limite: libera, como sempre foi", () => {
    const r = decideApprovalNeed({
      mode: "LEGACY_EXPOSURE",
      billingKind: "BILLABLE",
      exceedsExposureLimit: false,
    });
    expect(r.requiresApproval).toBe(false);
    expect(r.reason).toBe("WITHIN_EXPOSURE_LIMIT");
  });
});

describe("modo ATIVADO", () => {
  it("exige aprovação mesmo ABAIXO do limite de exposição", () => {
    // É a diferença em relação ao legado: o limite deixa de ser o critério.
    const r = decideApprovalNeed({
      mode: "REQUIRED",
      billingKind: "BILLABLE",
      exceedsExposureLimit: false,
    });
    expect(r.requiresApproval).toBe(true);
    expect(r.kind).toBe("OPERATIONAL");
    expect(r.reason).toBe("REQUIRED_BY_CONFIG");
  });
});

describe("modo DESATIVADO", () => {
  it("dentro do limite: libera para a fila sem acionar ninguém", () => {
    const r = decideApprovalNeed({
      mode: "DISABLED",
      billingKind: "BILLABLE",
      exceedsExposureLimit: false,
    });
    expect(r).toEqual({
      requiresApproval: false,
      kind: "NONE",
      reason: "DISABLED_BY_CONFIG",
    });
  });

  it("ACIMA do limite: NÃO libera — a autorização financeira não é dispensável", () => {
    // O caso central da correção. Desativar a aprovação externa é escolha
    // sobre o fluxo de atendimento, não permissão para estourar o limite de
    // exposição em aberto. Se este teste voltar a esperar `false`, alguém
    // transformou uma preferência de UX num jeito de desligar controle
    // financeiro.
    const r = decideApprovalNeed({
      mode: "DISABLED",
      billingKind: "BILLABLE",
      exceedsExposureLimit: true,
    });
    expect(r).toEqual({
      requiresApproval: true,
      kind: "FINANCIAL",
      reason: "OVER_EXPOSURE_LIMIT",
    });
    // E trava a execução, exatamente como no legado.
    expect(triageOutcomeFor(r)).toBe("AWAITING_CLIENT_APPROVAL");
  });
});

describe("o gate financeiro vale nas TRÊS modalidades", () => {
  it("acima do limite, a decisão é a mesma em qualquer modo", () => {
    for (const mode of ["LEGACY_EXPOSURE", "REQUIRED", "DISABLED"] as const) {
      const r = decideApprovalNeed({
        mode,
        billingKind: "BILLABLE",
        exceedsExposureLimit: true,
      });
      expect(r.requiresApproval).toBe(true);
      expect(r.kind).toBe("FINANCIAL");
      expect(r.reason).toBe("OVER_EXPOSURE_LIMIT");
    }
  });

  it("a natureza distingue o que é dispensável do que não é", () => {
    // Quem lê a decisão precisa saber se está diante de preferência do
    // espaço (OPERATIONAL, mudável na configuração) ou de regra da casa
    // sobre dinheiro (FINANCIAL, não).
    const operacional = decideApprovalNeed({
      mode: "REQUIRED",
      billingKind: "BILLABLE",
      exceedsExposureLimit: false,
    });
    const financeiro = decideApprovalNeed({
      mode: "REQUIRED",
      billingKind: "BILLABLE",
      exceedsExposureLimit: true,
    });
    expect(operacional.kind).toBe("OPERATIONAL");
    expect(financeiro.kind).toBe("FINANCIAL");
  });
});

describe("Beta e Garantia — vale nas TRÊS modalidades", () => {
  it("bug coberto por projeto ou garantia nunca vai ao aprovador", () => {
    // Pedir aval de um gasto que não existe abriria caminho para alguém
    // "aprovar" e a cobrança aparecer depois. E não há exposição a limitar
    // num serviço que não será cobrado — por isso nem o gate financeiro se
    // aplica aqui, mesmo com `exceedsExposureLimit` verdadeiro.
    for (const mode of ["LEGACY_EXPOSURE", "REQUIRED", "DISABLED"] as const) {
      for (const kind of [
        "NON_BILLABLE_PROJECT",
        "NON_BILLABLE_WARRANTY",
        "NON_BILLABLE_OTHER",
      ] as const) {
        const r = decideApprovalNeed({
          mode,
          billingKind: kind,
          exceedsExposureLimit: true,
        });
        expect(r.requiresApproval).toBe(false);
        expect(r.kind).toBe("NONE");
        expect(r.reason).toBe("NO_CHARGE");
      }
    }
  });

  it("cobrança PENDENTE não é tratada como gratuita", () => {
    // A triagem ainda não decidiu; tratar como gratuito liberaria execução
    // sem decisão nenhuma sobre dinheiro.
    const r = decideApprovalNeed({
      mode: "REQUIRED",
      billingKind: "PENDING",
      exceedsExposureLimit: false,
    });
    expect(r.reason).not.toBe("NO_CHARGE");
    expect(r.requiresApproval).toBe(true);
  });
});

describe("triageOutcomeFor", () => {
  it("precisa de aval → trava; não precisa → libera", () => {
    expect(
      triageOutcomeFor({
        requiresApproval: true,
        kind: "OPERATIONAL",
        reason: "REQUIRED_BY_CONFIG",
      }),
    ).toBe("AWAITING_CLIENT_APPROVAL");
    expect(
      triageOutcomeFor({
        requiresApproval: false,
        kind: "NONE",
        reason: "NO_CHARGE",
      }),
    ).toBe("READY");
  });
});

describe("rótulos", () => {
  it("todo motivo tem texto humano, nenhum código cru na tela", () => {
    for (const [chave, texto] of Object.entries(APPROVAL_REASON_LABELS)) {
      expect(texto.length).toBeGreaterThan(10);
      expect(texto).not.toContain(chave);
      expect(texto).not.toMatch(/[A-Z]{3,}_/);
    }
  });
});
