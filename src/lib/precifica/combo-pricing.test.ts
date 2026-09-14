import { describe, it, expect } from "vitest";
import {
  computeComboPricing,
  detectConsolidatableComponents,
  type ComboPricingItem,
} from "./combo-pricing";

describe("computeComboPricing — soma automática §11", () => {
  it("soma min/ideal/premium de todos os itens ×quantidade", () => {
    const items: ComboPricingItem[] = [
      {
        serviceId: "a",
        minPrice: 100,
        idealPrice: 150,
        premiumPrice: 200,
        nature: "RECORRENTE",
        quantity: 1,
      },
      {
        serviceId: "b",
        minPrice: 50,
        idealPrice: 80,
        premiumPrice: 100,
        nature: "RECORRENTE",
        quantity: 2,
      },
    ];
    const r = computeComboPricing(items);
    expect(r.minPrice).toBe(200); // 100 + 50*2
    expect(r.idealPrice).toBe(310); // 150 + 80*2
    expect(r.premiumPrice).toBe(400); // 200 + 100*2
  });

  it("setupPrice soma só os itens de natureza AVULSO", () => {
    const items: ComboPricingItem[] = [
      {
        serviceId: "a",
        minPrice: 100,
        idealPrice: 150,
        premiumPrice: 200,
        nature: "AVULSO",
        quantity: 1,
      },
      {
        serviceId: "b",
        minPrice: 50,
        idealPrice: 80,
        premiumPrice: 100,
        nature: "RECORRENTE",
        quantity: 1,
      },
    ];
    const r = computeComboPricing(items);
    expect(r.setupPrice).toBe(150);
  });

  it("sem desconto, preço final é o ideal e não exige aprovação", () => {
    const items: ComboPricingItem[] = [
      {
        serviceId: "a",
        minPrice: 100,
        idealPrice: 200,
        premiumPrice: 300,
        nature: "RECORRENTE",
        quantity: 1,
      },
    ];
    const r = computeComboPricing(items);
    expect(r.finalPrice).toBe(200);
    expect(r.requiresApproval).toBe(false);
  });

  it("desconto percentual reduz o preço final proporcionalmente", () => {
    const items: ComboPricingItem[] = [
      {
        serviceId: "a",
        minPrice: 100,
        idealPrice: 200,
        premiumPrice: 300,
        nature: "RECORRENTE",
        quantity: 1,
      },
    ];
    const r = computeComboPricing(items, { type: "PERCENT", value: 0.1 });
    expect(r.discountAmount).toBe(20);
    expect(r.finalPrice).toBe(180);
    expect(r.requiresApproval).toBe(false);
  });

  it("desconto fixo que fura o piso protegido exige aprovação (não é bloqueado)", () => {
    const items: ComboPricingItem[] = [
      {
        serviceId: "a",
        minPrice: 150,
        idealPrice: 200,
        premiumPrice: 300,
        nature: "RECORRENTE",
        quantity: 1,
      },
    ];
    const r = computeComboPricing(items, { type: "FIXED", value: 80 });
    expect(r.finalPrice).toBe(120); // 200 - 80
    expect(r.floorPrice).toBe(150);
    expect(r.requiresApproval).toBe(true); // 120 < 150
  });

  it("preço final nunca fica negativo mesmo com desconto maior que o ideal", () => {
    const items: ComboPricingItem[] = [
      {
        serviceId: "a",
        minPrice: 50,
        idealPrice: 100,
        premiumPrice: 150,
        nature: "RECORRENTE",
        quantity: 1,
      },
    ];
    const r = computeComboPricing(items, { type: "FIXED", value: 500 });
    expect(r.finalPrice).toBe(0);
    expect(r.requiresApproval).toBe(true);
  });

  it("sem itens, tudo zerado e sem exigir aprovação", () => {
    const r = computeComboPricing([]);
    expect(r.minPrice).toBe(0);
    expect(r.idealPrice).toBe(0);
    expect(r.finalPrice).toBe(0);
    expect(r.requiresApproval).toBe(false);
  });

  it("recurso externo incluído agrega custo e preço ao combo", () => {
    const r = computeComboPricing([], undefined, [
      {
        costBRL: 100,
        salePrice: 142.86,
        saleBillingPeriod: "MONTHLY",
        quantity: 1,
      },
    ]);
    expect(r.externalAddonCost).toBe(100);
    expect(r.minPrice).toBe(100);
    expect(r.idealPrice).toBe(142.86);
    expect(r.finalPrice).toBe(142.86);
  });

  it("recurso externo de pagamento único entra no setup do combo", () => {
    const r = computeComboPricing([], undefined, [
      {
        costBRL: 80,
        salePrice: 120,
        saleBillingPeriod: "ONE_TIME",
        quantity: 2,
      },
    ]);
    expect(r.externalAddonCost).toBe(160);
    expect(r.setupPrice).toBe(240);
    expect(r.idealPrice).toBe(0);
  });
});

describe("detectConsolidatableComponents — §11", () => {
  it("detecta componente consolidável repetido em mais de um serviço", () => {
    const groups = detectConsolidatableComponents([
      { serviceId: "a", name: "Reunião de diagnóstico", consolidatable: true },
      { serviceId: "b", name: "reunião de diagnóstico", consolidatable: true }, // case-insensitive
      { serviceId: "c", name: "Setup de domínio", consolidatable: false },
    ]);
    expect(groups).toHaveLength(1);
    expect(groups[0].occurrences).toBe(2);
    expect(groups[0].serviceIds.sort()).toEqual(["a", "b"]);
  });

  it("não detecta quando aparece em só um serviço", () => {
    const groups = detectConsolidatableComponents([
      { serviceId: "a", name: "Reunião", consolidatable: true },
    ]);
    expect(groups).toHaveLength(0);
  });

  it("ignora componentes não marcados como consolidável", () => {
    const groups = detectConsolidatableComponents([
      { serviceId: "a", name: "Relatório", consolidatable: false },
      { serviceId: "b", name: "Relatório", consolidatable: false },
    ]);
    expect(groups).toHaveLength(0);
  });

  it("repetição dentro do MESMO serviço não conta como duplicação entre serviços", () => {
    const groups = detectConsolidatableComponents([
      { serviceId: "a", name: "Reunião", consolidatable: true },
      { serviceId: "a", name: "Reunião", consolidatable: true },
    ]);
    expect(groups).toHaveLength(0);
  });
});
