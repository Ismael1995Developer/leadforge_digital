import { describe, expect, it } from "vitest";
import { buildManualPlan } from "./manual-engine";
import type { ManualWizardAnswers } from "./manual-types";

function baseAnswers(
  overrides: Partial<ManualWizardAnswers> = {},
): ManualWizardAnswers {
  return {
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
      carousels: 3,
      reels: 2,
      stories: 8,
      storiesMode: "individual",
      source: "manual",
      manuallyAdjusted: false,
    },
    objetivosPilares: {
      objectives: ["Engajamento"],
      primaryObjective: "Engajamento",
      pillars: [
        { pillar: "Educativo", percentage: 60 },
        { pillar: "Comercial", percentage: 40 },
      ],
    },
    temas: {
      themes: [
        { id: "t1", text: "Lavagem completa", mandatory: false },
        { id: "t2", text: "Conservação do veículo", mandatory: false },
        {
          id: "t3",
          text: "Promoção do mês",
          pillar: "Comercial",
          mandatory: true,
        },
      ],
    },
    datasSazonais: { selections: [], countsTowardQuota: true },
    distribuicao: {
      preferredWeekdays: [],
      avoidedWeekdays: [],
      preferredTimes: ["09:00"],
      maxPerDay: 2,
      minIntervalPostsDays: 0,
      minIntervalReelsDays: 0,
      allowStoryWithPost: true,
      allowReelWithPost: true,
      evenDistribution: true,
      allowWeekends: true,
      blockedDates: [],
      reservedDates: [],
    },
    ...overrides,
  };
}

describe("buildManualPlan — quantidades exatas (cenários 4/5/6)", () => {
  it("gera exatamente a quantidade contratada de cada formato", () => {
    const result = buildManualPlan(baseAnswers());
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    const counts = {
      POST_FEED: result.items.filter((i) => i.format === "POST_FEED").length,
      CARROSSEL: result.items.filter((i) => i.format === "CARROSSEL").length,
      REELS: result.items.filter((i) => i.format === "REELS").length,
      STORY: result.items.filter((i) => i.format === "STORY").length,
    };
    expect(counts).toEqual({ POST_FEED: 4, CARROSSEL: 3, REELS: 2, STORY: 8 });
  });

  it("é determinístico — mesma entrada sempre produz o mesmo resultado", () => {
    const answers = baseAnswers();
    const first = buildManualPlan(answers);
    const second = buildManualPlan(answers);
    expect(first).toEqual(second);
  });
});

describe("buildManualPlan — datas sazonais (cenário 8)", () => {
  it("cria o item na data exata da seleção sazonal, com o formato escolhido", () => {
    const result = buildManualPlan(
      baseAnswers({
        datasSazonais: {
          selections: [
            {
              id: "2026-06-12:dia-do-orgulho-nerd",
              date: "2026-06-12",
              nome: "Dia do Orgulho Nerd",
              action: "post",
            },
          ],
          countsTowardQuota: true,
        },
      }),
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const seasonal = result.items.find(
      (i) => i.seasonalDateId === "2026-06-12:dia-do-orgulho-nerd",
    );
    expect(seasonal).toBeDefined();
    expect(seasonal!.date).toBe("2026-06-12");
    expect(seasonal!.format).toBe("POST_FEED");
  });

  it("data sazonal fora do período selecionado não entra no plano", () => {
    const result = buildManualPlan(
      baseAnswers({
        datasSazonais: {
          selections: [
            {
              id: "2026-07-04:fora-do-periodo",
              date: "2026-07-04",
              nome: "Fora do período",
              action: "post",
            },
          ],
          countsTowardQuota: true,
        },
      }),
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(
      result.items.some(
        (i) => i.seasonalDateId === "2026-07-04:fora-do-periodo",
      ),
    ).toBe(false);
  });

  it("conta dentro da quota por padrão (isContracted true) e reduz o total gerado nos outros itens do formato", () => {
    const result = buildManualPlan(
      baseAnswers({
        datasSazonais: {
          selections: [
            {
              id: "s1",
              date: "2026-06-05",
              nome: "Data sazonal",
              action: "post",
            },
          ],
          countsTowardQuota: true,
        },
      }),
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const postItems = result.items.filter((i) => i.format === "POST_FEED");
    expect(postItems).toHaveLength(4); // continua batendo exatamente a quota (1 sazonal + 3 normais)
    const seasonal = postItems.find((i) => i.seasonalDateId === "s1")!;
    expect(seasonal.isContracted).toBe(true);
  });

  it("marca como extra (isContracted false) quando configurado para não contar na quota", () => {
    const result = buildManualPlan(
      baseAnswers({
        datasSazonais: {
          selections: [
            {
              id: "s1",
              date: "2026-06-05",
              nome: "Data sazonal",
              action: "post",
            },
          ],
          countsTowardQuota: false,
        },
      }),
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const seasonal = result.items.find((i) => i.seasonalDateId === "s1")!;
    expect(seasonal.isContracted).toBe(false);
    // A quota normal de posts continua intacta (4) + o sazonal extra = 5 no total.
    expect(result.items.filter((i) => i.format === "POST_FEED")).toHaveLength(
      5,
    );
  });
});

describe("buildManualPlan — datas bloqueadas (cenário 9)", () => {
  it("nunca agenda um item numa data bloqueada", () => {
    const result = buildManualPlan(
      baseAnswers({
        distribuicao: {
          ...baseAnswers().distribuicao,
          blockedDates: ["2026-06-02", "2026-06-03", "2026-06-04"],
        },
      }),
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const blocked = new Set(["2026-06-02", "2026-06-03", "2026-06-04"]);
    expect(result.items.some((i) => blocked.has(i.date))).toBe(false);
  });
});

describe("buildManualPlan — falta de temas (cenários 13/14)", () => {
  it("cria placeholders 'Pendente de conteúdo' quando os temas se esgotam", () => {
    const result = buildManualPlan(baseAnswers({ temas: { themes: [] } }));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const pending = result.items.filter(
      (i) => i.status === "PENDENTE_CONTEUDO",
    );
    expect(pending.length).toBeGreaterThan(0);
    expect(
      pending.every(
        (i) =>
          i.title.includes("preencher tema") || i.title.includes("definir"),
      ),
    ).toBe(true);
  });

  it("itens com tema completo recebem status Rascunho, não Pendente", () => {
    const result = buildManualPlan(baseAnswers());
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const withTheme = result.items.filter(
      (i) =>
        !i.title.includes("preencher tema") && !i.title.includes("definir"),
    );
    expect(withTheme.some((i) => i.status === "RASCUNHO")).toBe(true);
  });
});

describe("buildManualPlan — conflito por falta de datas disponíveis (cenário 12)", () => {
  it("devolve ok:false com o motivo e sugestões, em vez de salvar parcialmente", () => {
    const result = buildManualPlan(
      baseAnswers({
        periodo: {
          year: 2026,
          month: 6,
          periodStart: "2026-06-01",
          periodEnd: "2026-06-03", // período curto demais pra 17 itens
          channels: ["INSTAGRAM"],
          timezone: "America/Sao_Paulo",
        },
        distribuicao: {
          ...baseAnswers().distribuicao,
          maxPerDay: 1,
          minIntervalPostsDays: 0,
          minIntervalReelsDays: 0,
        },
      }),
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.conflict.message.length).toBeGreaterThan(0);
    expect(result.conflict.suggestions).toContain("extend_period");
    expect(result.conflict.suggestions).toContain("cancelar");
    expect(result.conflict.shortfalls.length).toBeGreaterThan(0);
  });
});

describe("buildManualPlan — resumo e objetivo", () => {
  it("propaga o objetivo principal pra cada item gerado", () => {
    const result = buildManualPlan(baseAnswers());
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.items.every((i) => i.objective === "Engajamento")).toBe(true);
  });

  it("resumo interno nunca menciona prompt ou token (só pode citar 'sem IA' como contexto pro time — o que fica de fora do cliente é o PDF exportado, coberto em pdf.test.ts)", () => {
    const result = buildManualPlan(baseAnswers());
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const summaryLower = result.strategicSummary.toLowerCase();
    expect(summaryLower).not.toContain("prompt");
    expect(summaryLower).not.toContain("token");
  });
});
