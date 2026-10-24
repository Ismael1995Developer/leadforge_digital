import { describe, expect, it } from "vitest";
import {
  contentQuotasSchema,
  contractContentQuotasSchema,
  datasSazonaisSchema,
  estrategiaSchema,
  pilaresSchema,
  planItemInputSchema,
  wizardAnswersSchema,
} from "./validation";

const validQuotas = {
  posts: 8,
  carousels: 2,
  reels: 4,
  stories: 12,
  storiesMode: "individual" as const,
  source: "manual" as const,
};

describe("contentQuotasSchema", () => {
  it("aceita quantidades válidas", () => {
    expect(contentQuotasSchema.safeParse(validQuotas).success).toBe(true);
  });

  it("rejeita quantidade negativa", () => {
    expect(
      contentQuotasSchema.safeParse({ ...validQuotas, posts: -1 }).success,
    ).toBe(false);
  });
});

describe("contractContentQuotasSchema (parse defensivo do Json de ContractedService)", () => {
  it("aceita objeto parcial (nenhum campo é obrigatório)", () => {
    expect(contractContentQuotasSchema.safeParse({}).success).toBe(true);
    expect(contractContentQuotasSchema.safeParse({ posts: 5 }).success).toBe(
      true,
    );
  });

  it("rejeita forma malformada (nunca produz quantidade errada em silêncio)", () => {
    expect(
      contractContentQuotasSchema.safeParse({ posts: "oito" }).success,
    ).toBe(false);
  });
});

describe("estrategiaSchema", () => {
  const base = {
    objectives: ["Reconhecimento", "Vendas"],
    primaryObjective: "Vendas",
    targetAudience: "Mulheres 25-40 anos",
    targetNetworks: ["INSTAGRAM"],
  };

  it("exige que o objetivo principal esteja entre os objetivos selecionados", () => {
    expect(estrategiaSchema.safeParse(base).success).toBe(true);
    expect(
      estrategiaSchema.safeParse({ ...base, primaryObjective: "Não listado" })
        .success,
    ).toBe(false);
  });

  it("exige ao menos um objetivo e uma rede-alvo", () => {
    expect(
      estrategiaSchema.safeParse({ ...base, objectives: [] }).success,
    ).toBe(false);
    expect(
      estrategiaSchema.safeParse({ ...base, targetNetworks: [] }).success,
    ).toBe(false);
  });
});

describe("pilaresSchema", () => {
  it("aceita distribuição que soma exatamente 100%", () => {
    const result = pilaresSchema.safeParse({
      distribution: [
        { pillar: "Educativo", percentage: 30 },
        { pillar: "Comercial", percentage: 25 },
        { pillar: "Relacionamento", percentage: 20 },
        { pillar: "Autoridade", percentage: 15 },
        { pillar: "Datas sazonais", percentage: 10 },
      ],
    });
    expect(result.success).toBe(true);
  });

  it("rejeita quando a soma não é 100%", () => {
    const result = pilaresSchema.safeParse({
      distribution: [
        { pillar: "Educativo", percentage: 30 },
        { pillar: "Comercial", percentage: 25 },
      ],
    });
    expect(result.success).toBe(false);
  });

  it("tolera arredondamento de ponto flutuante próximo de 100%", () => {
    const result = pilaresSchema.safeParse({
      distribution: [
        { pillar: "A", percentage: 33.33 },
        { pillar: "B", percentage: 33.33 },
        { pillar: "C", percentage: 33.34 },
      ],
    });
    expect(result.success).toBe(true);
  });
});

describe("datasSazonaisSchema", () => {
  it("padrão countsTowardQuota é true quando omitido", () => {
    const result = datasSazonaisSchema.parse({ selections: [] });
    expect(result.countsTowardQuota).toBe(true);
  });

  it("valida a ação de cada seleção", () => {
    const result = datasSazonaisSchema.safeParse({
      selections: [
        {
          id: "2026-05-10:dia-das-maes",
          date: "2026-05-10",
          nome: "Dia das Mães",
          action: "post",
        },
      ],
      countsTowardQuota: true,
    });
    expect(result.success).toBe(true);
  });

  it("rejeita ação desconhecida", () => {
    const result = datasSazonaisSchema.safeParse({
      selections: [
        {
          id: "x",
          date: "2026-05-10",
          nome: "Dia das Mães",
          action: "usar_tudo",
        },
      ],
    });
    expect(result.success).toBe(false);
  });
});

describe("planItemInputSchema", () => {
  const base = {
    date: "2026-05-10",
    format: "POST_FEED" as const,
    channel: "INSTAGRAM",
    pillar: "Educativo",
    title: "5 dicas de skincare",
  };

  it("aceita o mínimo obrigatório e aplica defaults", () => {
    const result = planItemInputSchema.parse(base);
    expect(result.isContracted).toBe(true);
    expect(result.status).toBe("RASCUNHO");
    expect(result.hashtags).toEqual([]);
  });

  it("rejeita data em formato inválido", () => {
    expect(
      planItemInputSchema.safeParse({ ...base, date: "10/05/2026" }).success,
    ).toBe(false);
  });

  it("rejeita título vazio", () => {
    expect(planItemInputSchema.safeParse({ ...base, title: "" }).success).toBe(
      false,
    );
  });
});

describe("wizardAnswersSchema (payload completo)", () => {
  it("valida o composto das 5 etapas juntas", () => {
    const payload = {
      periodo: {
        year: 2026,
        month: 5,
        channels: ["INSTAGRAM"],
        quotas: validQuotas,
      },
      estrategia: {
        objectives: ["Vendas"],
        primaryObjective: "Vendas",
        targetAudience: "Mulheres 25-40",
        targetNetworks: ["INSTAGRAM"],
      },
      pilares: {
        distribution: [{ pillar: "Comercial", percentage: 100 }],
      },
      datasSazonais: { selections: [], countsTowardQuota: true },
      preferencias: {},
    };

    const result = wizardAnswersSchema.safeParse(payload);
    expect(result.success).toBe(true);
  });
});
