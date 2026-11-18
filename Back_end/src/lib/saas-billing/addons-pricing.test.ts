import { describe, expect, it } from "vitest";
import {
  parseOfferPricing,
  parseOfferSnapshot,
  SaasCatalogError,
} from "../saas-catalog/publication";
import {
  addonKeyOfLine,
  assertChargeConsistent,
  priceAddonLine,
  priceChargeWithAddons,
} from "./pricing";
import { SaasBillingError } from "./types";

const crm = {
  key: "flow.crm",
  features: ["deal"],
  write: true,
  limits: { openDeals: 10 },
};
const extra = { ...crm, key: "flow.extra", limits: { items: 3 } };

const pricing = (addons: unknown) => ({
  stage: "internal_test",
  currency: "BRL",
  packages: {
    plus: { monthlyCents: 1000, yearlyCents: 10000 },
    premium: { monthlyCents: 3000 },
  },
  addons,
});

const goodAddons = {
  more_deals: {
    stack: "add",
    moduleKey: "flow.crm",
    metric: "openDeals",
    amount: 50,
    monthlyCents: 500,
    yearlyCents: 5000,
    packages: ["plus", "premium"],
  },
  extra_module: {
    stack: "grant",
    moduleKey: "flow.extra",
    monthlyCents: 700,
    packages: ["premium"],
    module: extra,
  },
};

const snapshot = (addons: unknown = goodAddons) => ({
  packages: { free: [crm], plus: [crm], premium: [crm] },
  promotion: null,
  pricing: pricing(addons),
});

describe("complementos precificados na versão (D26)", () => {
  it("lê os complementos e mantém versões sem complemento válidas", () => {
    const parsed = parseOfferSnapshot(snapshot());
    expect(Object.keys(parsed.pricing?.addons ?? {})).toEqual([
      "more_deals",
      "extra_module",
    ]);
    expect(parsed.pricing?.addons?.extra_module.module?.key).toBe("flow.extra");
    expect(parseOfferSnapshot(snapshot(null)).pricing?.addons).toBe(undefined);
    expect(parseOfferPricing(pricing(undefined)).addons).toBeUndefined();
  });

  it.each([
    ["chave inválida", { Mais: goodAddons.more_deals }],
    ["campo desconhecido", { a_b: { ...goodAddons.more_deals, desconto: 1 } }],
    ["sem preço", { a_b: { ...goodAddons.more_deals, monthlyCents: 0 } }],
    [
      "preço fracionário",
      { a_b: { ...goodAddons.more_deals, monthlyCents: 1.5 } },
    ],
    [
      "sem pacote compatível",
      { a_b: { ...goodAddons.more_deals, packages: [] } },
    ],
    ["pacote free", { a_b: { ...goodAddons.more_deals, packages: ["free"] } }],
    [
      "cota sem métrica",
      { a_b: { ...goodAddons.more_deals, metric: undefined } },
    ],
    [
      "módulo avulso com métrica",
      { a_b: { ...goodAddons.extra_module, metric: "x" } },
    ],
    [
      "módulo diferente de moduleKey",
      { a_b: { ...goodAddons.extra_module, moduleKey: "outro" } },
    ],
  ])("recusa complemento com %s", (_label, addons) => {
    expect(() => parseOfferSnapshot(snapshot(addons))).toThrow(
      SaasCatalogError,
    );
  });
});

describe("preço de complemento só do servidor", () => {
  const parsed = parseOfferSnapshot(snapshot());

  it("linha do complemento e total com o pacote", () => {
    expect(priceAddonLine(parsed, "more_deals", "plus", "monthly")).toEqual({
      code: "addon.more_deals.monthly",
      description: "Complemento more_deals mensal",
      amountCents: 500,
    });
    // 042.3a: cada ocorrência da chave é uma unidade contratada; a linha da
    // chave leva a quantidade (antes, a repetição era descartada).
    const charge = priceChargeWithAddons(parsed, "plus", "monthly", [
      "more_deals",
      "more_deals",
    ]);
    expect(charge.amountCents).toBe(2000);
    expect(charge.lines.map((l) => l.code)).toEqual([
      "plus.monthly",
      "addon.more_deals.monthly",
    ]);
    expect(charge.lines[1]).toMatchObject({ amountCents: 1000, quantity: 2 });
    // Uma unidade só continua sem o campo, igual ao que já foi gravado.
    expect(
      priceChargeWithAddons(parsed, "plus", "monthly", ["more_deals"]).lines[1],
    ).not.toHaveProperty("quantity");
    assertChargeConsistent(charge);
    expect(
      priceChargeWithAddons(parsed, "plus", "monthly", []).lines,
    ).toHaveLength(1);
  });

  it("recusa complemento desconhecido, incompatível ou sem preço no ciclo", () => {
    for (const [key, pkg, cycle, code] of [
      ["nao_existe", "plus", "monthly", "ADDON_UNKNOWN"],
      ["extra_module", "plus", "monthly", "ADDON_INCOMPATIBLE"],
      ["extra_module", "premium", "yearly", "PRICE_NOT_AVAILABLE"],
    ] as const) {
      expect(() => priceAddonLine(parsed, key, pkg, cycle)).toThrowError(
        expect.objectContaining({ code }),
      );
    }
    expect(() =>
      priceChargeWithAddons(parsed, "plus", "monthly", ["extra_module"]),
    ).toThrow(SaasBillingError);
  });

  it("o código da linha se divide de volta na chave", () => {
    expect(addonKeyOfLine("addon.more_deals.yearly")).toBe("more_deals");
    for (const bad of [
      "plus.monthly",
      "addon..monthly",
      "addon.A.monthly",
      "addon.x.weekly",
    ]) {
      expect(addonKeyOfLine(bad)).toBeNull();
    }
  });
});
