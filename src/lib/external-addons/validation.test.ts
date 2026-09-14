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

describe("assinatura com capacidade", () => {
  const base = {
    internalName: "Postiz",
    commercialName: "Publicação Automatizada em Redes Sociais",
    slug: "postiz-social-publishing",
    provider: "Postiz",
    featureKey: "social.publishing",
    costAmount: 49,
    costCurrency: "USD",
    exchangeRateToBRL: 5.5,
    targetMarginPercent: 30,
    saleBillingPeriod: "MONTHLY" as const,
  };

  it("aceita plano, capacidade e unidade", () => {
    const parsed = createExternalAddonSchema.safeParse({
      ...base,
      costBillingMode: "MONTHLY_FIXED_WITH_CAPACITY",
      planName: "Pro",
      capacityUnits: 30,
      capacityUnit: "CHANNEL",
    });

    expect(parsed.success).toBe(true);
  });

  it("exige capacidade no modo com capacidade — senão o rateio dividiria por zero", () => {
    const parsed = createExternalAddonSchema.safeParse({
      ...base,
      costBillingMode: "MONTHLY_FIXED_WITH_CAPACITY",
      planName: "Pro",
    });

    expect(parsed.success).toBe(false);
    const paths = parsed.success
      ? []
      : parsed.error.issues.map((issue) => issue.path.join("."));
    expect(paths).toContain("capacityUnits");
    expect(paths).toContain("capacityUnit");
  });

  it("capacidade nao e exigida nos demais modos de cobranca", () => {
    const parsed = createExternalAddonSchema.safeParse({
      ...base,
      costBillingMode: "PER_CLIENT_MONTHLY",
    });

    expect(parsed.success).toBe(true);
  });

  it("rejeita capacidade zero ou negativa", () => {
    for (const capacityUnits of [0, -5]) {
      const parsed = createExternalAddonSchema.safeParse({
        ...base,
        costBillingMode: "MONTHLY_FIXED_WITH_CAPACITY",
        capacityUnits,
        capacityUnit: "CHANNEL",
      });
      expect(parsed.success).toBe(false);
    }
  });
});
