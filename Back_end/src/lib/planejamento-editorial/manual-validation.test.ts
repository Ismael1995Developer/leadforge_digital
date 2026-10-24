import { describe, expect, it } from "vitest";
import {
  manualDatasSazonaisSchema,
  manualDistribuicaoSchema,
  manualObjetivosPilaresSchema,
  manualPeriodoSchema,
  manualQuotasSchema,
  manualTemasSchema,
  manualWizardAnswersSchema,
  themeInputSchema,
} from "./manual-validation";

describe("manualPeriodoSchema", () => {
  const base = {
    year: 2026,
    month: 6,
    periodStart: "2026-06-01",
    periodEnd: "2026-06-30",
    channels: ["INSTAGRAM"],
    timezone: "America/Sao_Paulo",
  };

  it("aceita um período válido", () => {
    expect(manualPeriodoSchema.safeParse(base).success).toBe(true);
  });

  it("rejeita data final antes da inicial", () => {
    const result = manualPeriodoSchema.safeParse({
      ...base,
      periodStart: "2026-06-30",
      periodEnd: "2026-06-01",
    });
    expect(result.success).toBe(false);
  });

  it("exige ao menos um canal e um fuso horário", () => {
    expect(
      manualPeriodoSchema.safeParse({ ...base, channels: [] }).success,
    ).toBe(false);
    expect(
      manualPeriodoSchema.safeParse({ ...base, timezone: "" }).success,
    ).toBe(false);
  });
});

describe("manualQuotasSchema", () => {
  it("manuallyAdjusted tem padrão false quando omitido", () => {
    const result = manualQuotasSchema.parse({
      posts: 4,
      carousels: 2,
      reels: 1,
      stories: 6,
      storiesMode: "individual",
      source: "manual",
    });
    expect(result.manuallyAdjusted).toBe(false);
  });

  it("rejeita quantidade negativa (cenário 3 — nunca inventa quantidade inválida)", () => {
    const result = manualQuotasSchema.safeParse({
      posts: -1,
      carousels: 0,
      reels: 0,
      stories: 0,
      storiesMode: "individual",
      source: "manual",
    });
    expect(result.success).toBe(false);
  });
});

describe("manualObjetivosPilaresSchema", () => {
  const base = {
    objectives: ["Vendas"],
    primaryObjective: "Vendas",
    pillars: [{ pillar: "Comercial", percentage: 100 }],
  };

  it("aceita objetivo principal presente na lista e soma de pilares em 100%", () => {
    expect(manualObjetivosPilaresSchema.safeParse(base).success).toBe(true);
  });

  it("rejeita objetivo principal fora da lista selecionada", () => {
    const result = manualObjetivosPilaresSchema.safeParse({
      ...base,
      primaryObjective: "Outro",
    });
    expect(result.success).toBe(false);
  });

  it("rejeita pilares cuja soma não é 100% (cenário 7)", () => {
    const result = manualObjetivosPilaresSchema.safeParse({
      ...base,
      pillars: [{ pillar: "Comercial", percentage: 60 }],
    });
    expect(result.success).toBe(false);
  });
});

describe("themeInputSchema", () => {
  it("aceita um tema mínimo com defaults", () => {
    const result = themeInputSchema.parse({
      id: "t1",
      text: "Lavagem completa",
    });
    expect(result.mandatory).toBe(false);
  });

  it("rejeita texto vazio", () => {
    expect(themeInputSchema.safeParse({ id: "t1", text: "" }).success).toBe(
      false,
    );
  });

  it("aceita formato 'any' explícito ou um formato concreto", () => {
    expect(
      themeInputSchema.safeParse({ id: "t1", text: "x", format: "any" })
        .success,
    ).toBe(true);
    expect(
      themeInputSchema.safeParse({ id: "t1", text: "x", format: "REELS" })
        .success,
    ).toBe(true);
    expect(
      themeInputSchema.safeParse({ id: "t1", text: "x", format: "INVALIDO" })
        .success,
    ).toBe(false);
  });
});

describe("manualTemasSchema", () => {
  it("lista vazia é válida (cenário 13 — falta de temas não é erro de validação)", () => {
    expect(manualTemasSchema.safeParse({ themes: [] }).success).toBe(true);
    expect(manualTemasSchema.parse({}).themes).toEqual([]);
  });
});

describe("manualDatasSazonaisSchema (cenário 8)", () => {
  it("countsTowardQuota tem padrão true", () => {
    expect(
      manualDatasSazonaisSchema.parse({ selections: [] }).countsTowardQuota,
    ).toBe(true);
  });

  it("valida a ação de cada seleção", () => {
    const ok = manualDatasSazonaisSchema.safeParse({
      selections: [
        {
          id: "s1",
          date: "2026-06-05",
          nome: "Data",
          action: "sequencia_combinada",
        },
      ],
    });
    expect(ok.success).toBe(true);
  });
});

describe("manualDistribuicaoSchema", () => {
  it("aplica defaults consistentes com a configuração inicial recomendada", () => {
    const result = manualDistribuicaoSchema.parse({});
    expect(result.maxPerDay).toBe(1);
    expect(result.evenDistribution).toBe(true);
    expect(result.allowStoryWithPost).toBe(true);
    expect(result.allowWeekends).toBe(false); // "priorizar dias úteis" — padrão recomendado
  });

  it("aceita datas bloqueadas e reservadas separadamente", () => {
    const result = manualDistribuicaoSchema.safeParse({
      blockedDates: ["2026-06-10"],
      reservedDates: ["2026-06-11"],
    });
    expect(result.success).toBe(true);
  });
});

describe("manualWizardAnswersSchema (payload completo)", () => {
  it("valida o composto das 6 etapas juntas", () => {
    const payload = {
      periodo: {
        year: 2026,
        month: 6,
        periodStart: "2026-06-01",
        periodEnd: "2026-06-30",
        channels: ["INSTAGRAM"],
        timezone: "America/Sao_Paulo",
      },
      quotas: {
        posts: 4,
        carousels: 2,
        reels: 1,
        stories: 6,
        storiesMode: "individual",
        source: "manual",
      },
      objetivosPilares: {
        objectives: ["Vendas"],
        primaryObjective: "Vendas",
        pillars: [{ pillar: "Comercial", percentage: 100 }],
      },
      temas: { themes: [] },
      datasSazonais: { selections: [] },
      distribuicao: {},
    };

    const result = manualWizardAnswersSchema.safeParse(payload);
    expect(result.success).toBe(true);
  });
});
