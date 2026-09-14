import { describe, expect, it } from "vitest";
import {
  calculateExternalAddonPricing,
  externalAddonAllocatedCost,
  externalAddonEffectiveMargin,
  externalAddonPriceForCost,
  externalAddonUtilizationPercent,
} from "./pricing";

describe("calculateExternalAddonPricing", () => {
  it("calcula preco por margem, e nao por markup", () => {
    expect(
      calculateExternalAddonPricing({
        costAmount: 100,
        exchangeRateToBRL: 1,
        targetMarginPercent: 30,
      }),
    ).toEqual({
      costBRL: 100,
      unitCostBRL: 100,
      suggestedPrice: 142.86,
      salePrice: 142.86,
      grossProfit: 42.86,
      effectiveMarginPercent: 30,
    });
  });

  it("converte qualquer moeda para BRL com cambio configurado", () => {
    const result = calculateExternalAddonPricing({
      costAmount: 29,
      exchangeRateToBRL: 5.2,
      targetMarginPercent: 20,
    });
    expect(result.costBRL).toBe(150.8);
    expect(result.suggestedPrice).toBe(188.5);
  });

  it("usa preco comercial manual sem mudar o sugerido", () => {
    const result = calculateExternalAddonPricing({
      costAmount: 100,
      exchangeRateToBRL: 1,
      targetMarginPercent: 30,
      manualSalePrice: 200,
    });
    expect(result.suggestedPrice).toBe(142.86);
    expect(result.salePrice).toBe(200);
    expect(result.grossProfit).toBe(100);
    expect(result.effectiveMarginPercent).toBe(50);
  });
});

describe("externalAddonAllocatedCost", () => {
  it("aloca custo por quantidade, inclusive fracionaria", () => {
    expect(
      externalAddonAllocatedCost(
        100,
        { costBillingMode: "MONTHLY_FIXED" },
        1.5,
      ),
    ).toBe(150);
  });
});

describe("MONTHLY_FIXED_WITH_CAPACITY — assinatura compartilhada da agência", () => {
  /** Postiz Pro: US$ 49/mês, câmbio 5,50, teto de 30 canais. */
  const POSTIZ = {
    costAmount: 49,
    exchangeRateToBRL: 5.5,
    targetMarginPercent: 30,
    costBillingMode: "MONTHLY_FIXED_WITH_CAPACITY" as const,
    capacityUnits: 30,
  };

  it("converte USD -> BRL e rateia pelo teto, nao pelo numero de clientes", () => {
    const result = calculateExternalAddonPricing(POSTIZ);

    expect(result.costBRL).toBe(269.5); // 49 * 5,50
    expect(result.unitCostBRL).toBe(8.98); // 269,50 / 30
  });

  it("preco comercial parte do custo UNITARIO (vender 1 canal nao custa o plano inteiro)", () => {
    const result = calculateExternalAddonPricing(POSTIZ);

    // 8,98 / (1 - 0,30) = 12,83 — nunca 269,50 / 0,7 = 385.
    expect(result.suggestedPrice).toBe(12.83);
    expect(result.suggestedPrice).toBeLessThan(result.costBRL);
  });

  it("custo alocado cresce por canal, nao por cliente", () => {
    const { costBRL } = calculateExternalAddonPricing(POSTIZ);

    // Cliente A: Facebook + Instagram = 2 canais.
    expect(externalAddonAllocatedCost(costBRL, POSTIZ, 2)).toBe(17.96);
    // Cliente B: + LinkedIn = 3 canais.
    expect(externalAddonAllocatedCost(costBRL, POSTIZ, 3)).toBe(26.94);
    // 30 canais = o plano inteiro, nunca mais que isso.
    expect(externalAddonAllocatedCost(costBRL, POSTIZ, 30)).toBe(269.4);
  });

  it("modo sem capacidade continua alocando o custo cheio (comportamento antigo)", () => {
    const cheio = calculateExternalAddonPricing({
      ...POSTIZ,
      costBillingMode: "PER_CLIENT_MONTHLY",
    });

    expect(cheio.unitCostBRL).toBe(269.5);
    expect(
      externalAddonAllocatedCost(
        cheio.costBRL,
        { costBillingMode: "PER_CLIENT_MONTHLY" },
        2,
      ),
    ).toBe(539);
  });

  it("capacidade ausente ou zero nao divide por zero", () => {
    for (const capacityUnits of [null, 0, undefined]) {
      const input = { ...POSTIZ, capacityUnits };
      const result = calculateExternalAddonPricing(input);
      expect(result.unitCostBRL).toBe(0);
      expect(Number.isFinite(result.suggestedPrice)).toBe(true);
      expect(externalAddonAllocatedCost(result.costBRL, input, 5)).toBe(0);
    }
  });
});

describe("externalAddonUtilizationPercent", () => {
  it("calcula utilizacao da capacidade", () => {
    expect(externalAddonUtilizationPercent(14, 30)).toBe(46.67);
    expect(externalAddonUtilizationPercent(30, 30)).toBe(100);
  });

  it("capacidade zero/ausente devolve 0 em vez de Infinity ou NaN", () => {
    expect(externalAddonUtilizationPercent(14, 0)).toBe(0);
    expect(externalAddonUtilizationPercent(14, null)).toBe(0);
    expect(externalAddonUtilizationPercent(0, 30)).toBe(0);
  });
});

describe("externalAddonEffectiveMargin", () => {
  it("lucro bruto e margem efetiva sobre a receita", () => {
    expect(externalAddonEffectiveMargin(1400, 269.5)).toEqual({
      grossProfit: 1130.5,
      effectiveMarginPercent: 80.75,
    });
  });

  it("receita zero nao divide por zero e ainda mostra o prejuizo", () => {
    expect(externalAddonEffectiveMargin(0, 269.5)).toEqual({
      grossProfit: -269.5,
      effectiveMarginPercent: 0,
    });
  });
});

describe("externalAddonPriceForCost", () => {
  it("usa margem sobre a venda, nunca markup sobre o custo", () => {
    // 100 / (1 - 0,30) = 142,86. Markup daria 130.
    expect(externalAddonPriceForCost(100, 30)).toBe(142.86);
    expect(externalAddonPriceForCost(100, 30)).not.toBe(130);
  });

  it("rejeita margem invalida em vez de produzir preco negativo", () => {
    expect(() => externalAddonPriceForCost(100, 100)).toThrow();
    expect(() => externalAddonPriceForCost(100, -1)).toThrow();
  });
});
