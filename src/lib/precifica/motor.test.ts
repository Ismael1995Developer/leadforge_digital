import { describe, it, expect } from "vitest";
import {
  computeQuote,
  computeTraffic,
  marketAlert,
  type QuoteContext,
} from "./motor";

/** Contexto base do exemplo do spec: custo-base R$80/h, sem SLA. */
const baseCtx: QuoteContext = {
  baseCostPerHour: 80,
  areaFactor: 1,
  complexityMultiplier: 1,
  slaPct: 0,
  operationalReserve: 0.1,
  defaultMargin: 0.35,
  minimumMargin: 0.2,
  taxRate: 0.06,
  commission: 0,
  roundingMode: "NONE",
};

describe("computeQuote — fórmula §17", () => {
  it("calcula custo de mão de obra, ajuste, reserva e total", () => {
    const r = computeQuote(baseCtx, { hours: 10 });
    expect(r.laborCost).toBe(800);
    expect(r.adjustedCost).toBe(800);
    expect(r.preliminaryCost).toBe(800);
    expect(r.reserve).toBe(80);
    expect(r.totalCost).toBe(880);
  });

  it("gera os 3 preços com as margens (mínima/padrão/padrão+SLA)", () => {
    const r = computeQuote(baseCtx, { hours: 10 });
    // recomendado: 880 / (1 - .35 - .06) = 880/0.59 = 1491.53
    expect(r.prices.recomendado).toBeCloseTo(1491.53, 1);
    // mínimo: 880 / (1 - .20 - .06) = 880/0.74 = 1189.19
    expect(r.prices.minimo).toBeCloseTo(1189.19, 1);
    // premium = MESMA margem padrão; sem SLA de urgência coincide com o
    // recomendado (o diferencial do premium é só o adicional de SLA).
    expect(r.prices.premium).toBeCloseTo(r.prices.recomendado, 2);
    expect(r.margins.premium).toBe(baseCtx.defaultMargin);
  });

  it("aplica o fator técnico da área e a complexidade", () => {
    const r = computeQuote(
      { ...baseCtx, areaFactor: 1.3, complexityMultiplier: 1.2 },
      { hours: 10 },
    );
    expect(r.hourlyCost).toBe(104);
    expect(r.laborCost).toBe(1040);
    expect(r.adjustedCost).toBe(1248);
  });

  it("aplica o adicional de SLA só sobre o premium (§12.1) — mínimo/recomendado ficam intactos", () => {
    const semSla = computeQuote(baseCtx, { hours: 10 });
    const comSla = computeQuote({ ...baseCtx, slaPct: 0.5 }, { hours: 10 });
    expect(comSla.prices.minimo).toBeCloseTo(semSla.prices.minimo, 2);
    expect(comSla.prices.recomendado).toBeCloseTo(semSla.prices.recomendado, 2);
    // premium = recomendado × (1 + SLA): 1491.53 × 1.5 = 2237.29
    expect(comSla.prices.premium).toBeCloseTo(2237.29, 1);
    expect(comSla.prices.premium).toBeCloseTo(
      semSla.prices.recomendado * 1.5,
      1,
    );
  });

  it("soma custos diretos e de terceiros antes da reserva", () => {
    const r = computeQuote(baseCtx, {
      hours: 10,
      directCosts: 100,
      thirdPartyCosts: 50,
    });
    expect(r.preliminaryCost).toBe(950);
    expect(r.reserve).toBe(95);
    expect(r.totalCost).toBe(1045);
  });

  it("arredondamento MULT_10: preços fecham em múltiplos de R$ 10", () => {
    const r = computeQuote(
      { ...baseCtx, roundingMode: "MULT_10" },
      { hours: 10 },
    );
    expect(r.prices.recomendado % 10).toBe(0);
    expect(r.prices.minimo % 10).toBe(0);
    expect(r.prices.premium % 10).toBe(0);
  });

  it("arredondamento MULT_5: preços fecham em final 0 ou 5", () => {
    const r = computeQuote(
      { ...baseCtx, roundingMode: "MULT_5" },
      { hours: 10 },
    );
    expect(r.prices.recomendado % 5).toBe(0);
    expect(r.prices.minimo % 5).toBe(0);
  });

  it("arredondamento EVEN/ODD: inteiro par ou ímpar mais próximo", () => {
    const par = computeQuote(
      { ...baseCtx, roundingMode: "EVEN" },
      { hours: 10 },
    );
    expect(par.prices.recomendado % 2).toBe(0);
    expect(Number.isInteger(par.prices.recomendado)).toBe(true);
    const impar = computeQuote(
      { ...baseCtx, roundingMode: "ODD" },
      { hours: 10 },
    );
    expect(Math.abs(impar.prices.recomendado % 2)).toBe(1);
    expect(Number.isInteger(impar.prices.recomendado)).toBe(true);
  });

  it("desconto reduz o preço e recalcula a margem; abaixo da mínima exige aprovação", () => {
    const r = computeQuote(baseCtx, {
      hours: 10,
      selectedTier: "recomendado",
      discount: 400,
    });
    expect(r.finalPrice).toBeCloseTo(1091.53, 1);
    expect(r.requiresApproval).toBe(true);
    expect(r.effectiveMargin).toBeLessThan(baseCtx.minimumMargin);
  });

  it("desconto pequeno mantém a margem acima da mínima (sem aprovação)", () => {
    const r = computeQuote(baseCtx, {
      hours: 10,
      selectedTier: "recomendado",
      discount: 50,
    });
    expect(r.requiresApproval).toBe(false);
    expect(r.effectiveMargin).toBeGreaterThanOrEqual(baseCtx.minimumMargin);
  });

  it("bloqueia quando a soma dos percentuais fecha 100% (§26)", () => {
    expect(() =>
      computeQuote(
        { ...baseCtx, defaultMargin: 0.6, taxRate: 0.3, commission: 0.15 },
        { hours: 10 },
      ),
    ).toThrow(/100%/);
  });

  it("premium nunca fica abaixo do recomendado (SLA só soma)", () => {
    const r = computeQuote(
      { ...baseCtx, defaultMargin: 0.5, minimumMargin: 0.05, slaPct: 0.15 },
      { hours: 10 },
    );
    expect(r.prices.minimo).toBeGreaterThan(0);
    expect(r.prices.recomendado).toBeGreaterThan(0);
    expect(r.prices.premium).toBeGreaterThanOrEqual(r.prices.recomendado);
    expect(Number.isFinite(r.prices.premium)).toBe(true);
  });

  it("bloqueia sem custo por hora e sem horas (§26)", () => {
    expect(() =>
      computeQuote({ ...baseCtx, baseCostPerHour: 0 }, { hours: 10 }),
    ).toThrow(/custo por hora/i);
    expect(() => computeQuote(baseCtx, { hours: 0 })).toThrow(/horas/i);
  });
});

describe("computeQuote — precificação por componente (§4/§6)", () => {
  it("sem componentes, usa o fator único do contexto (compatível)", () => {
    const r = computeQuote(baseCtx, { hours: 10 });
    expect(r.hours).toBe(10);
    expect(r.laborCost).toBe(800);
  });

  it("com componentes HOURS, soma o custo pela área de cada um (não a do contexto)", () => {
    // 2 componentes de 5h cada, áreas com fatores diferentes; contexto tem
    // areaFactor=1 mas isso é ignorado quando há componentes.
    const r = computeQuote(
      { ...baseCtx, areaFactor: 1 },
      {
        hours: 0, // irrelevante — componentes mandam
        components: [
          { kind: "HOURS", hours: 5, quantity: 1, areaFactor: 1.2 }, // Estratégia
          { kind: "HOURS", hours: 5, quantity: 1, areaFactor: 1.5 }, // Dev
        ],
      },
    );
    // laborCost = 5*80*1.2 + 5*80*1.5 = 480 + 600 = 1080
    expect(r.laborCost).toBe(1080);
    expect(r.hours).toBe(10); // soma das horas dos componentes
  });

  it("componente HOURS respeita a quantidade (qty × horas)", () => {
    const r = computeQuote(baseCtx, {
      hours: 0,
      components: [{ kind: "HOURS", hours: 2, quantity: 4, areaFactor: 1 }],
    });
    // 2h × 4 × 80 × 1 = 640
    expect(r.laborCost).toBe(640);
    expect(r.hours).toBe(8);
  });

  it("componente UNIT/RECURRING/YEARLY soma como custo direto, não como hora", () => {
    const r = computeQuote(baseCtx, {
      hours: 0,
      components: [
        { kind: "HOURS", hours: 5, quantity: 1, areaFactor: 1 },
        { kind: "UNIT", unitPrice: 50, quantity: 3, areaFactor: 1 }, // 150
      ],
    });
    expect(r.laborCost).toBe(400); // só a parte HOURS (5×80)
    expect(r.hours).toBe(5); // horas não contam o componente UNIT
    // preliminaryCost = adjustedCost(400) + directCosts(150) = 550
    expect(r.preliminaryCost).toBe(550);
  });

  it("serviço só com componentes UNIT (sem hora nenhuma) não bloqueia por 'sem horas'", () => {
    expect(() =>
      computeQuote(baseCtx, {
        hours: 0,
        components: [
          { kind: "UNIT", unitPrice: 100, quantity: 1, areaFactor: 1 },
        ],
      }),
    ).not.toThrow();
  });
});

describe("computeTraffic — gestão de tráfego §13", () => {
  const quote = computeQuote(baseCtx, { hours: 10 });

  it("híbrida: mensalidade = base + %mídia quando acima do mínimo (§13.2)", () => {
    const t = computeTraffic(quote, {
      modalidade: "hibrida",
      mediaInvestment: 3000,
      managementPercent: 0.1,
      performanceBonus: 160,
    });
    expect(t.managementFromMedia).toBe(300);
    expect(t.monthlyFinal).toBeCloseTo(quote.selectedPrice + 300 + 160, 1);
  });

  it("híbrida: nunca abaixo do preço mínimo viável (§13.2)", () => {
    const minQuote = computeQuote(baseCtx, {
      hours: 10,
      selectedTier: "minimo",
    });
    const t = computeTraffic(minQuote, {
      modalidade: "hibrida",
      mediaInvestment: 0,
      managementPercent: 0.1,
    });
    expect(t.monthlyFinal).toBeGreaterThanOrEqual(t.minViable);
    expect(t.monthlyFinal).toBe(t.minViable);
  });

  it("fixa: sinaliza quando a mídia passa da faixa máxima (§13.1)", () => {
    const t = computeTraffic(quote, {
      modalidade: "fixa",
      mediaInvestment: 5000,
      mediaCeiling: 3000,
    });
    expect(t.exceedsCeiling).toBe(true);
    expect(t.managementFromMedia).toBe(0);
    expect(t.monthlyFinal).toBe(quote.selectedPrice);
  });
});

describe("marketAlert — faixa de mercado §10", () => {
  it("sem faixa configurada, não alerta", () => {
    expect(marketAlert(1000, null, null)).toBeNull();
  });

  it("abaixo do mínimo de mercado", () => {
    expect(marketAlert(800, 1000, 2000)).toBe("below");
  });

  it("acima do máximo de mercado", () => {
    expect(marketAlert(2500, 1000, 2000)).toBe("above");
  });

  it("dentro da faixa", () => {
    expect(marketAlert(1500, 1000, 2000)).toBe("ok");
  });

  it("só com mínimo informado, ainda compara", () => {
    expect(marketAlert(500, 1000, null)).toBe("below");
    expect(marketAlert(1500, 1000, null)).toBe("ok");
  });
});
