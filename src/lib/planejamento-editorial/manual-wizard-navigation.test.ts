import { describe, expect, it } from "vitest";
import {
  clampManualWizardStep,
  createInteractionGate,
  getNextManualWizardStep,
  getPreviousManualWizardStep,
  MANUAL_WIZARD_STEP_COUNT,
  validateManualWizardStep,
  type ManualWizardDraft,
} from "./manual-wizard-navigation";

const validPeriodo = {
  year: 2026,
  month: 8,
  periodStart: "2026-08-01",
  periodEnd: "2026-08-31",
  channels: ["INSTAGRAM"],
  timezone: "America/Sao_Paulo",
};

const validQuotas = {
  posts: 8,
  carousels: 2,
  reels: 4,
  stories: 12,
  storiesMode: "individual" as const,
  source: "manual" as const,
  manuallyAdjusted: true,
};

const validObjetivosPilares = {
  objectives: ["Autoridade"],
  primaryObjective: "Autoridade",
  pillars: [{ pillar: "Institucional", percentage: 100 }],
};

const baseDraft: ManualWizardDraft = {
  periodo: validPeriodo,
  quotas: validQuotas,
  objetivosPilares: validObjetivosPilares,
  temas: { themes: [] },
  datasSazonais: { selections: [], countsTowardQuota: true },
  distribuicao: {
    maxPerDay: 1,
    minIntervalPostsDays: 1,
    minIntervalReelsDays: 2,
    allowStoryWithPost: true,
    allowReelWithPost: true,
    evenDistribution: true,
    allowWeekends: false,
    blockedDates: [],
    reservedDates: [],
  },
};

describe("MANUAL_WIZARD_STEP_COUNT", () => {
  it("o wizard manual tem exatamente 6 etapas", () => {
    expect(MANUAL_WIZARD_STEP_COUNT).toBe(6);
  });
});

describe("clampManualWizardStep", () => {
  it("nunca deixa a etapa cair abaixo de 1", () => {
    expect(clampManualWizardStep(0)).toBe(1);
    expect(clampManualWizardStep(-5)).toBe(1);
  });

  it("nunca deixa a etapa passar de 6", () => {
    expect(clampManualWizardStep(7)).toBe(6);
    expect(clampManualWizardStep(99)).toBe(6);
  });

  it("mantém valores dentro do intervalo intactos", () => {
    expect(clampManualWizardStep(3)).toBe(3);
  });
});

describe("getNextManualWizardStep / getPreviousManualWizardStep", () => {
  it("avança exatamente uma etapa por chamada", () => {
    expect(getNextManualWizardStep(1)).toBe(2);
    expect(getNextManualWizardStep(2)).toBe(3);
  });

  it("não avança além da etapa 6 (última etapa)", () => {
    expect(getNextManualWizardStep(6)).toBe(6);
  });

  it("volta exatamente uma etapa por chamada", () => {
    expect(getPreviousManualWizardStep(3)).toBe(2);
  });

  it("não recua abaixo da etapa 1", () => {
    expect(getPreviousManualWizardStep(1)).toBe(1);
  });
});

describe("validateManualWizardStep — Etapa 1 (Período)", () => {
  it("é válida quando todos os campos obrigatórios estão preenchidos", () => {
    const result = validateManualWizardStep(1, {
      ...baseDraft,
      periodo: validPeriodo,
    });
    expect(result.isValid).toBe(true);
    expect(result.message).toBeNull();
  });

  it("frequência semanal (opcional) vazia não bloqueia o avanço", () => {
    const result = validateManualWizardStep(1, {
      ...baseDraft,
      periodo: { ...validPeriodo, weeklyFrequency: undefined },
    });
    expect(result.isValid).toBe(true);
  });

  it("bloqueia quando nenhum canal foi selecionado", () => {
    const result = validateManualWizardStep(1, {
      ...baseDraft,
      periodo: { ...validPeriodo, channels: [] },
    });
    expect(result.isValid).toBe(false);
    expect(result.message).toMatch(/canal/i);
  });

  it("bloqueia quando a data inicial está ausente", () => {
    const result = validateManualWizardStep(1, {
      ...baseDraft,
      periodo: { ...validPeriodo, periodStart: undefined },
    });
    expect(result.isValid).toBe(false);
  });

  it("bloqueia quando a data final é anterior à inicial", () => {
    const result = validateManualWizardStep(1, {
      ...baseDraft,
      periodo: {
        ...validPeriodo,
        periodStart: "2026-08-31",
        periodEnd: "2026-08-01",
      },
    });
    expect(result.isValid).toBe(false);
    expect(result.message).toMatch(/data final/i);
  });

  it("bloqueia quando o fuso horário está ausente", () => {
    const result = validateManualWizardStep(1, {
      ...baseDraft,
      periodo: { ...validPeriodo, timezone: "" },
    });
    expect(result.isValid).toBe(false);
  });
});

describe("validateManualWizardStep — Etapa 2 (Quantidades)", () => {
  it("é válida quando as quantidades e o modo de stories estão preenchidos", () => {
    const result = validateManualWizardStep(2, {
      ...baseDraft,
      quotas: validQuotas,
    });
    expect(result.isValid).toBe(true);
  });

  it("bloqueia quando storiesMode não foi definido", () => {
    const result = validateManualWizardStep(2, {
      ...baseDraft,
      quotas: { ...validQuotas, storiesMode: undefined },
    });
    expect(result.isValid).toBe(false);
  });
});

describe("validateManualWizardStep — Etapa 3 (Objetivos e pilares)", () => {
  it("é válida quando a soma dos pilares é 100%", () => {
    const result = validateManualWizardStep(3, {
      ...baseDraft,
      objetivosPilares: validObjetivosPilares,
    });
    expect(result.isValid).toBe(true);
  });

  it("bloqueia quando a soma dos pilares não é 100%", () => {
    const result = validateManualWizardStep(3, {
      ...baseDraft,
      objetivosPilares: {
        ...validObjetivosPilares,
        pillars: [{ pillar: "Institucional", percentage: 60 }],
      },
    });
    expect(result.isValid).toBe(false);
  });
});

describe("validateManualWizardStep — Etapas 4, 5 e 6 (campos default)", () => {
  it("etapa 4 (temas) é válida mesmo sem nenhum tema preenchido", () => {
    expect(
      validateManualWizardStep(4, { ...baseDraft, temas: {} }).isValid,
    ).toBe(true);
  });

  it("etapa 5 (datas sazonais) é válida mesmo sem seleção", () => {
    expect(
      validateManualWizardStep(5, { ...baseDraft, datasSazonais: {} }).isValid,
    ).toBe(true);
  });

  it("etapa 6 (regras de distribuição) é válida com os defaults", () => {
    expect(
      validateManualWizardStep(6, { ...baseDraft, distribuicao: {} }).isValid,
    ).toBe(true);
  });
});

describe("createInteractionGate", () => {
  it("permite a primeira entrada", () => {
    const gate = createInteractionGate();
    expect(gate.tryEnter()).toBe(true);
  });

  it("bloqueia entradas repetidas antes do release (proteção contra duplo clique)", () => {
    const gate = createInteractionGate();
    expect(gate.tryEnter()).toBe(true);
    expect(gate.tryEnter()).toBe(false);
    expect(gate.tryEnter()).toBe(false);
  });

  it("libera uma nova entrada depois do release", () => {
    const gate = createInteractionGate();
    gate.tryEnter();
    gate.release();
    expect(gate.tryEnter()).toBe(true);
  });
});
