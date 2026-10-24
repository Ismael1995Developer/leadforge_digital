import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createExternalAddonSchema } from "@backend/lib/external-addons/validation";
import { providerMappingIssue } from "./mapping";
import { setProviderRegistryForTest } from "./registry";
import { makeFixtureProviders } from "./testing/fakes";

const f = makeFixtureProviders();

beforeEach(() => setProviderRegistryForTest(f.registry));
afterEach(() => setProviderRegistryForTest(undefined));

const addon = (over: Record<string, unknown> = {}) => ({
  internalName: "Add-on de teste",
  commercialName: "Recurso de teste",
  slug: "addon-de-teste",
  provider: "GOOGLE_BUSINESS",
  featureKey: "crm.usuarios",
  costAmount: 20,
  costCurrency: "BRL",
  exchangeRateToBRL: 1,
  costBillingMode: "PER_UNIT_MONTHLY",
  targetMarginPercent: 30,
  saleBillingPeriod: "MONTHLY",
  ...over,
});

describe("providerMappingIssue", () => {
  it("provider NÃO registrado é válido como catálogo só de custo", () => {
    expect(
      providerMappingIssue({
        provider: "Fornecedor Qualquer",
        featureKey: "fornecedor.tudo",
      }),
    ).toBeNull();
    expect(
      providerMappingIssue({
        provider: "POSTIZ",
        featureKey: "postiz.publicacao",
      }),
    ).toBeNull();
  });

  it("provider registrado com lista fechada só aceita as chaves dela", () => {
    expect(
      providerMappingIssue({
        provider: "GOOGLE_BUSINESS",
        featureKey: "crm.usuarios",
      }),
    ).toBeNull();
    expect(
      providerMappingIssue({
        provider: "google_business",
        featureKey: "CRM.Contatos",
      }),
    ).toBeNull();
    const issue = providerMappingIssue({
      provider: "GOOGLE_BUSINESS",
      featureKey: "crm.outro",
    });
    expect(issue).toMatchObject({ path: "featureKey" });
    expect(issue?.message).toContain("crm.usuarios");
  });

  it("provider registrado sem lista exige chave NEUTRA (sem o nome do fornecedor)", () => {
    expect(
      providerMappingIssue({ provider: "GOOGLE_ADS", featureKey: "ia.agente" }),
    ).toBeNull();
    for (const featureKey of [
      "google_ads.agente",
      "google-ads.agente",
      "googleads.ia",
    ]) {
      expect(
        providerMappingIssue({ provider: "GOOGLE_ADS", featureKey }),
      ).toMatchObject({
        path: "featureKey",
      });
    }
  });

  it("Bolten (fila legada) fica com as regras do próprio catálogo — chaves bolten.* não são tocadas", () => {
    setProviderRegistryForTest(undefined);
    expect(
      providerMappingIssue({ provider: "BOLTEN", featureKey: "bolten.crm" }),
    ).toBeNull();
    expect(
      providerMappingIssue({
        provider: "bolten",
        featureKey: "bolten.ai_agent",
      }),
    ).toBeNull();
  });
});

describe("cadastro de recurso externo", () => {
  it("aceita provider registrado com chave da lista", () => {
    expect(createExternalAddonSchema.safeParse(addon()).success).toBe(true);
  });

  it("recusa chave fora da lista do provider registrado", () => {
    const res = createExternalAddonSchema.safeParse(
      addon({ featureKey: "crm.outro" }),
    );
    expect(res.success).toBe(false);
    expect(res.error?.issues[0].path).toEqual(["featureKey"]);
  });

  it("recusa chave que carrega o nome do fornecedor registrado", () => {
    const res = createExternalAddonSchema.safeParse(
      addon({
        provider: "GOOGLE_ADS",
        featureKey: "google_ads.agente",
        costBillingMode: "PER_CLIENT_MONTHLY",
      }),
    );
    expect(res.success).toBe(false);
  });

  it("provider desconhecido continua válido (custo)", () => {
    expect(
      createExternalAddonSchema.safeParse(
        addon({
          provider: "Fornecedor Novo",
          featureKey: "fornecedor.recurso",
        }),
      ).success,
    ).toBe(true);
  });

  it("o catálogo Bolten segue intacto: bolten.* válido, fora do catálogo recusado", () => {
    setProviderRegistryForTest(undefined);
    expect(
      createExternalAddonSchema.safeParse(
        addon({
          provider: "BOLTEN",
          featureKey: "bolten.crm",
          costBillingMode: "PER_UNIT_MONTHLY",
        }),
      ).success,
    ).toBe(true);
    expect(
      createExternalAddonSchema.safeParse(
        addon({
          provider: "BOLTEN",
          featureKey: "bolten.nova",
          costBillingMode: "PER_UNIT_MONTHLY",
        }),
      ).success,
    ).toBe(false);
  });
});
