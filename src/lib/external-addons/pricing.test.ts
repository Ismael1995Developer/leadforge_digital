import { describe, expect, it } from "vitest";
import {
  calculateExternalAddonPricing,
  externalAddonCostForQuantity,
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

describe("externalAddonCostForQuantity", () => {
  it("aloca custo por quantidade, inclusive fracionaria", () => {
    expect(externalAddonCostForQuantity(100, 1.5)).toBe(150);
  });
});
