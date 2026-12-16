import { describe, expect, it } from "vitest";
import {
  parseOfferPricing,
  parseOfferSnapshot,
  SaasCatalogError,
} from "../saas-catalog/publication";
import {
  assertAddonOnSale,
  assertChargeConsistent,
  priceAddonLine,
  priceCharge,
} from "./pricing";
import { addonActivatesPaidProvider } from "../saas-catalog/addon-check";
import { subscribeInputSchema } from "./validation";
import { SaasBillingError } from "./types";

const crm = {
  key: "flow.crm",
  features: ["deal"],
  write: true,
  limits: { openDeals: 10 },
};

const baseSnapshot = {
  packages: { free: [crm], plus: [crm], premium: [crm] },
  promotion: null,
};

const pricing = {
  stage: "internal_test",
  currency: "BRL",
  packages: {
    plus: { monthlyCents: 1000, yearlyCents: 10000 },
    premium: { monthlyCents: 3000 },
  },
};

describe("preço na versão da oferta", () => {
  it("snapshot antigo, sem preço, continua válido e não ganha preço por omissão", () => {
    const parsed = parseOfferSnapshot(baseSnapshot);
    expect(parsed.pricing).toBeUndefined();
    expect("pricing" in parsed).toBe(false);
    expect(parsed.promotion).toBeNull();
  });

  it("lê o preço em centavos inteiros e em BRL", () => {
    const parsed = parseOfferSnapshot({ ...baseSnapshot, pricing });
    expect(parsed.pricing).toEqual({
      stage: "internal_test",
      currency: "BRL",
      packages: {
        plus: { monthlyCents: 1000, yearlyCents: 10000 },
        premium: { monthlyCents: 3000 },
      },
    });
  });

  it.each([
    [
      "pacote desconhecido",
      { ...pricing, packages: { gold: { monthlyCents: 1 } } },
    ],
    ["moeda diferente de BRL", { ...pricing, currency: "USD" }],
    ["etapa desconhecida", { ...pricing, stage: "promo" }],
    ["sem pacote", { ...pricing, packages: {} }],
    [
      "preço negativo",
      { ...pricing, packages: { plus: { monthlyCents: -1 } } },
    ],
    ["preço zero", { ...pricing, packages: { plus: { monthlyCents: 0 } } }],
    [
      "preço fracionado (reais em float)",
      { ...pricing, packages: { plus: { monthlyCents: 9.9 } } },
    ],
    [
      "preço em texto",
      { ...pricing, packages: { plus: { monthlyCents: "1000" } } },
    ],
    [
      "acima do teto (erro de unidade)",
      { ...pricing, packages: { plus: { monthlyCents: 10_000_001 } } },
    ],
    [
      "campo de preço desconhecido",
      { ...pricing, packages: { plus: { monthlyCents: 1, discount: 10 } } },
    ],
    [
      "anual inválido",
      { ...pricing, packages: { plus: { monthlyCents: 1, yearlyCents: -5 } } },
    ],
  ])("recusa %s", (_label, bad) => {
    expect(() => parseOfferPricing(bad)).toThrowError(SaasCatalogError);
    expect(() =>
      parseOfferSnapshot({ ...baseSnapshot, pricing: bad }),
    ).toThrowError(/preço|moeda|etapa|pacote|centavos|campo/);
  });
});

describe("priceCharge", () => {
  const snapshot = parseOfferSnapshot({ ...baseSnapshot, pricing });

  it("calcula no servidor a partir do snapshot, em centavos", () => {
    const charge = priceCharge(snapshot, "plus", "monthly");
    expect(charge).toEqual({
      currency: "BRL",
      amountCents: 1000,
      lines: [
        { code: "plus.monthly", description: "Plus mensal", amountCents: 1000 },
      ],
    });
    expect(priceCharge(snapshot, "plus", "yearly").amountCents).toBe(10000);
    assertChargeConsistent(charge);
  });

  it("recusa ciclo ou pacote sem preço, sem valor padrão", () => {
    expect(() => priceCharge(snapshot, "premium", "yearly")).toThrowError(
      expect.objectContaining({ code: "PRICE_NOT_AVAILABLE" }),
    );
  });

  it("recusa versão sem preço", () => {
    const old = parseOfferSnapshot(baseSnapshot);
    expect(() => priceCharge(old, "plus", "monthly")).toThrowError(
      expect.objectContaining({ code: "PRICING_ABSENT" }),
    );
  });

  it("detecta linhas que não fecham o total", () => {
    const charge = priceCharge(snapshot, "plus", "monthly");
    expect(() =>
      assertChargeConsistent({
        ...charge,
        amountCents: charge.amountCents + 1,
      }),
    ).toThrowError(SaasBillingError);
    expect(() => assertChargeConsistent({ ...charge, lines: [] })).toThrowError(
      SaasBillingError,
    );
    expect(() =>
      assertChargeConsistent({ currency: "BRL", amountCents: 0, lines: [] }),
    ).toThrowError(SaasBillingError);
  });
});

describe("corpo aceito para assinar", () => {
  const ok = {
    productKey: "leadforge_flow",
    packageCode: "plus",
    billingCycle: "monthly",
  };

  it("aceita pacote e ciclo", () => {
    expect(subscribeInputSchema.parse(ok)).toEqual(ok);
  });

  it.each([
    ["valor enviado pelo cliente", { ...ok, amountCents: 1 }],
    ["preço enviado pelo cliente", { ...ok, price: 0 }],
    ["moeda enviada pelo cliente", { ...ok, currency: "BRL" }],
    ["desconto enviado pelo cliente", { ...ok, discount: 100 }],
    ["organização enviada pelo cliente", { ...ok, organizationId: "x" }],
    ["ciclo desconhecido", { ...ok, billingCycle: "weekly" }],
  ])("recusa %s", (_label, body) => {
    expect(subscribeInputSchema.safeParse(body).success).toBe(false);
  });
});

describe("Basic pago (028.2)", () => {
  const paidBasic = {
    ...pricing,
    packages: { ...pricing.packages, free: { monthlyCents: 2900 } },
  };

  it("a versão aceita preço para o Basic e o servidor cobra esse valor", () => {
    const snapshot = parseOfferSnapshot({
      ...baseSnapshot,
      pricing: paidBasic,
    });
    const charge = priceCharge(snapshot, "free", "monthly");
    expect(charge.amountCents).toBe(2900);
    expect(charge.lines[0]).toMatchObject({ code: "free.monthly" });
    assertChargeConsistent(charge);
  });

  it("sem preço do Basic na versão, assinar o Basic é recusado (continua gratuito)", () => {
    const snapshot = parseOfferSnapshot({ ...baseSnapshot, pricing });
    expect(() => priceCharge(snapshot, "free", "monthly")).toThrowError(
      expect.objectContaining({ code: "PRICE_NOT_AVAILABLE" }),
    );
  });

  it("Basic com ciclo anual não publicado é recusado", () => {
    const snapshot = parseOfferSnapshot({
      ...baseSnapshot,
      pricing: paidBasic,
    });
    expect(() => priceCharge(snapshot, "free", "yearly")).toThrowError(
      expect.objectContaining({ code: "PRICE_NOT_AVAILABLE" }),
    );
  });

  it("preço zero ou negativo do Basic é recusado na publicação", () => {
    for (const monthlyCents of [0, -1]) {
      expect(() =>
        parseOfferPricing({
          ...pricing,
          packages: { free: { monthlyCents } },
        }),
      ).toThrow(SaasCatalogError);
    }
  });

  it("o corpo de assinatura aceita free; quem valida o preço é o servidor", () => {
    expect(
      subscribeInputSchema.safeParse({
        productKey: "erp_juridico",
        packageCode: "free",
        billingCycle: "monthly",
      }).success,
    ).toBe(true);
  });
});

describe("Feature-074.9: extra do fornecedor pago fora de venda", () => {
  const pricing = {
    pricing: {
      stage: "approved",
      currency: "BRL",
      packages: { plus: { monthlyCents: 100 }, premium: { monthlyCents: 200 } },
      addons: {
        oab_monitoramento: {
          stack: "add",
          moduleKey: "jur.sij",
          metric: "sijOabs",
          amount: 1,
          packages: ["plus", "premium"],
          monthlyCents: 4900,
        },
        processos_extra_monitoramento: {
          stack: "add",
          moduleKey: "jur.processos",
          metric: "activeProcesses",
          label: "Processos adicionais",
          amount: 50,
          packages: ["plus", "premium"],
          monthlyCents: 1900,
        },
      },
    },
  } as never;

  it("reconhece SIJ por módulo ou por cota; capacidade de processos não", () => {
    expect(
      addonActivatesPaidProvider({ moduleKey: "jur.sij", metric: undefined }),
    ).toBe(true);
    expect(
      addonActivatesPaidProvider({
        moduleKey: "jur.processos",
        metric: "sijRetroMonths",
      }),
    ).toBe(true);
    expect(
      addonActivatesPaidProvider({
        moduleKey: "jur.processos",
        metric: "activeProcesses",
      }),
    ).toBe(false);
  });

  it("contratação nova é recusada; renovação do que já existe continua cotada", () => {
    expect(() => assertAddonOnSale(pricing, "oab_monitoramento")).toThrowError(
      expect.objectContaining({ code: "ADDON_NOT_ON_SALE" }),
    );
    expect(() =>
      assertAddonOnSale(pricing, "processos_extra_monitoramento"),
    ).not.toThrow();
    // Renovação usa só priceAddonLine: quem já contratou não perde.
    expect(
      priceAddonLine(pricing, "oab_monitoramento", "plus", "monthly")
        .amountCents,
    ).toBe(4900);
  });
});
