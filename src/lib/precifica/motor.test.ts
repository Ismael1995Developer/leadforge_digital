import { describe, it, expect } from "vitest";
import { computeQuote, computeTraffic, type QuoteContext } from "./motor";

/** Contexto base do exemplo do spec: custo-base R$80/h, sem SLA/taxa. */
const baseCtx: QuoteContext = {
  baseCostPerHour: 80,
  areaFactor: 1,
  complexityMultiplier: 1,
  slaPct: 0,
  financialFee: 0,
  operationalReserve: 0.1,
  defaultMargin: 0.35,
  minimumMargin: 0.2,
  taxRate: 0.06,
  commission: 0,
  roundingRule: 0, // sem arredondamento para conferir a matemática exata
};

describe("computeQuote — fórmula §17", () => {
  it("calcula custo de mão de obra, ajuste, reserva e total", () => {
    const r = computeQuote(baseCtx, { hours: 10 });
    // 10h × 80 = 800; ×1 complexidade = 800; +0 diretos; reserva 10% = 80
    expect(r.laborCost).toBe(800);
    expect(r.adjustedCost).toBe(800);
    expect(r.preliminaryCost).toBe(800);
    expect(r.reserve).toBe(80);
    expect(r.totalCost).toBe(880);
  });

  it("gera os 3 preços com as margens (mínima/padrão/premium)", () => {
    const r = computeQuote(baseCtx, { hours: 10 });
    // recomendado: 880 / (1 - .35 - .06) = 880/0.59 = 1491.53
    expect(r.prices.recomendado).toBeCloseTo(1491.53, 1);
    // mínimo: 880 / (1 - .20 - .06) = 880/0.74 = 1189.19
    expect(r.prices.minimo).toBeCloseTo(1189.19, 1);
    // premium margin = 0.35 + (0.35-0.20) = 0.50 → 880/(1-.50-.06)=880/0.44=2000
    expect(r.prices.premium).toBeCloseTo(2000, 1);
  });

  it("aplica o fator técnico da área e a complexidade", () => {
    const r = computeQuote(
      { ...baseCtx, areaFactor: 1.3, complexityMultiplier: 1.2 },
      { hours: 10 },
    );
    // hora técnica = 80 × 1.3 = 104; mão de obra = 1040; ajustado = 1248
    expect(r.hourlyCost).toBe(104);
    expect(r.laborCost).toBe(1040);
    expect(r.adjustedCost).toBe(1248);
  });

  it("aplica o adicional de SLA sobre o preço-base (§12.1)", () => {
    const r = computeQuote({ ...baseCtx, slaPct: 0.5 }, { hours: 10 });
    // recomendado base 1491.53 × 1.5 = 2237.29
    expect(r.prices.recomendado).toBeCloseTo(2237.29, 0);
  });

  it("soma custos diretos e de terceiros antes da reserva", () => {
    const r = computeQuote(baseCtx, {
      hours: 10,
      directCosts: 100,
      thirdPartyCosts: 50,
    });
    // preliminar = 800 + 100 + 50 = 950; reserva = 95; total = 1045
    expect(r.preliminaryCost).toBe(950);
    expect(r.reserve).toBe(95);
    expect(r.totalCost).toBe(1045);
  });

  it("aplica o arredondamento em múltiplos de R$10", () => {
    const r = computeQuote({ ...baseCtx, roundingRule: 10 }, { hours: 10 });
    expect(r.prices.recomendado % 10).toBe(0);
    expect(r.prices.minimo % 10).toBe(0);
  });

  it("desconto reduz o preço e recalcula a margem; abaixo da mínima exige aprovação", () => {
    // Preço recomendado ~1491.53 (margem 35%). Um desconto grande derruba a
    // margem efetiva abaixo da mínima (20%) → requiresApproval.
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

  it("margem premium alta não quebra mínimo/recomendado (clamp de viabilidade)", () => {
    // default 0.50, mínima 0.05 → premium bruto = 0.95; com imposto 6% o
    // denominador do premium fecharia 100% e quebraria TUDO sem o clamp.
    const r = computeQuote(
      { ...baseCtx, defaultMargin: 0.5, minimumMargin: 0.05 },
      { hours: 10 },
    );
    expect(r.prices.minimo).toBeGreaterThan(0);
    expect(r.prices.recomendado).toBeGreaterThan(0);
    // premium é o maior preço viável e nunca menor que o recomendado.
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

describe("computeTraffic — gestão de tráfego §13", () => {
  const quote = computeQuote(baseCtx, { hours: 10 }); // recomendado ~1491,53; mínimo ~1189,19

  it("híbrida: mensalidade = base + %mídia quando acima do mínimo (§13.2)", () => {
    const t = computeTraffic(quote, {
      modalidade: "hibrida",
      mediaInvestment: 3000,
      managementPercent: 0.1, // 10% de 3000 = 300
      performanceBonus: 160,
    });
    // base recomendado ~1491,53 + 300 = ~1791,53 (> mínimo) + bônus 160
    expect(t.managementFromMedia).toBe(300);
    expect(t.monthlyFinal).toBeCloseTo(quote.selectedPrice + 300 + 160, 1);
  });

  it("híbrida: nunca abaixo do preço mínimo viável (§13.2)", () => {
    // Base = tier mínimo e mídia zerada → a mensalidade não pode cair abaixo
    // do mínimo viável (que aqui é o próprio mínimo).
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
