/**
 * As três modalidades de aprovação, e as transições entre elas.
 *
 * O caso que o briefing chama de "preservar o comportamento anterior" é o
 * mais fácil de errar: quem nunca configurou nada NÃO escolheu dispensar
 * aprovação, e tratar a ausência como `false` mudaria o comportamento de
 * todos os espaços em silêncio.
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
    expect(r.reason).toBe("REQUIRED_BY_CONFIG");
  });
});

describe("modo DESATIVADO", () => {
  it("libera para a fila mesmo ACIMA do limite", () => {
    const r = decideApprovalNeed({
      mode: "DISABLED",
      billingKind: "BILLABLE",
      exceedsExposureLimit: true,
    });
    expect(r.requiresApproval).toBe(false);
    expect(r.reason).toBe("DISABLED_BY_CONFIG");
  });
});

describe("Beta e Garantia — vale nas TRÊS modalidades", () => {
  it("bug coberto por projeto ou garantia nunca vai ao aprovador", () => {
    // Pedir aval de um gasto que não existe abriria caminho para alguém
    // "aprovar" e a cobrança aparecer depois.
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
        reason: "REQUIRED_BY_CONFIG",
      }),
    ).toBe("AWAITING_CLIENT_APPROVAL");
    expect(
      triageOutcomeFor({ requiresApproval: false, reason: "NO_CHARGE" }),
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
