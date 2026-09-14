import { describe, expect, it } from "vitest";
import { createExternalAddonSchema } from "./validation";

const validInput = {
  internalName: "Provider",
  commercialName: "Recurso comercial",
  slug: "recurso-comercial",
  provider: "PROVIDER",
  featureKey: "feature.test",
  costAmount: 0,
  costCurrency: "USD",
  exchangeRateToBRL: 1,
  costBillingMode: "PER_CLIENT_MONTHLY" as const,
  targetMarginPercent: 30,
  manualSalePrice: null,
  saleBillingPeriod: "MONTHLY" as const,
};

describe("validacao de recurso externo", () => {
  it("preserva decimal com ponto recebido por cliente de API", () => {
    const parsed = createExternalAddonSchema.parse({
      ...validInput,
      costAmount: "29.90",
      exchangeRateToBRL: "5.25",
    });

    expect(parsed.costAmount).toBe(29.9);
    expect(parsed.exchangeRateToBRL).toBe(5.25);
  });

  it("aceita decimal brasileiro sem interpretar o ponto como casa decimal", () => {
    const parsed = createExternalAddonSchema.parse({
      ...validInput,
      costAmount: "1.234,56",
      exchangeRateToBRL: "5,25",
    });

    expect(parsed.costAmount).toBe(1234.56);
    expect(parsed.exchangeRateToBRL).toBe(5.25);
  });
});
