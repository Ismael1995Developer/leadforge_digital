/**
 * O custo operacional não pode virar a porta dos fundos da folha.
 *
 * `computeCostPerHour` soma TODA despesa recorrente da empresa — folha
 * inclusive, e isso é correto: a folha É custo. O problema é a exposição.
 * `monthlyOperationalCost` entregue a quem não pode ver remuneração permite
 * inferir salário pela diferença entre dois períodos (uma contratação move o
 * número), e `baseCostPerHour` é o mesmo dado a uma divisão de distância.
 *
 * A fórmula não muda aqui. O que se prova é quem recebe o resultado.
 *
 * Como rodar localmente:
 *   npm run test -- precifica/custo-confidencial
 */

import { describe, expect, it } from "vitest";
import { redactCostContext } from "./cost-redaction";
import type { SimulationResult } from "./simulacao";

const BASE = {
  hours: 10,
  breakdown: {},
  prices: { minPrice: 100, idealPrice: 150, premiumPrice: 200 },
  flags: { tooShort: false, slaRequiresApproval: false },
  context: {
    areaName: "Desenvolvimento",
    complexityName: "Média",
    slaName: null,
    baseCostPerHour: 87.65,
  },
} as unknown as SimulationResult;

describe("redactCostContext", () => {
  it("sem permissão, o custo sai NULO — nunca zero", () => {
    const r = redactCostContext(BASE, false);
    expect(r.context.baseCostPerHour).toBeNull();
    // Zero seria renderizável como "R$ 0,00/h" e mentiria sobre o cálculo.
    expect(r.context.baseCostPerHour).not.toBe(0);
  });

  it("sem permissão, o PREÇO continua inteiro — ele não é confidencial", () => {
    const r = redactCostContext(BASE, false);
    expect(r.prices).toEqual(BASE.prices);
    expect(r.hours).toBe(BASE.hours);
    expect(r.context.areaName).toBe("Desenvolvimento");
  });

  it("com permissão, nada é alterado", () => {
    expect(redactCostContext(BASE, true)).toBe(BASE);
  });

  it("não muta o objeto original — o histórico de preço lê o mesmo result", () => {
    // `recordPriceVersion` grava `context.baseCostPerHour` como snapshot do
    // cálculo. Se a redação mutasse a origem, o histórico perderia o custo.
    redactCostContext(BASE, false);
    expect(BASE.context.baseCostPerHour).toBe(87.65);
  });

  it("o valor do custo não sobra em nenhum canto da resposta redigida", () => {
    const texto = JSON.stringify(redactCostContext(BASE, false));
    expect(texto).not.toContain("87.65");
  });
});
