import { describe, expect, it } from "vitest";
import { planProposalBilling } from "./billing-plan";
import type { ProposalItem } from "./types";

const recurring = (price: number): ProposalItem => ({
  kind: "service",
  refId: `recurring-${price}`,
  name: "Recorrente",
  price,
  billingType: "RECURRING",
});

const setup = (price: number): ProposalItem => ({
  kind: "service",
  refId: `setup-${price}`,
  name: "Setup",
  price,
  billingType: "ONE_TIME",
});

const plan = (
  items: ProposalItem[],
  overrides: Partial<{
    discountPercent: number | null;
    contractTermMonths: number;
    recurringCadenceMonths: number;
    setupInstallmentCount: number;
    setupInstallmentCadenceMonths: number;
  }> = {},
) =>
  planProposalBilling({
    items,
    discountPercent: null,
    contractTermMonths: 3,
    recurringCadenceMonths: 1,
    setupInstallmentCount: 1,
    setupInstallmentCadenceMonths: 1,
    ...overrides,
  });

describe("BillingPlan v2 — planner puro em centavos", () => {
  it("R$330 recorrente + R$900 setup em 3 meses gera M1/M2/M3 de R$630", () => {
    const result = plan([recurring(330), setup(900)], {
      setupInstallmentCount: 3,
    });

    expect(result.cycles).toEqual([
      {
        cycleIndex: 1,
        monthOffset: 0,
        recurringCents: 33_000,
        setupCents: 30_000,
        totalCents: 63_000,
      },
      {
        cycleIndex: 2,
        monthOffset: 1,
        recurringCents: 33_000,
        setupCents: 30_000,
        totalCents: 63_000,
      },
      {
        cycleIndex: 3,
        monthOffset: 2,
        recurringCents: 33_000,
        setupCents: 30_000,
        totalCents: 63_000,
      },
    ]);
    expect(result).toMatchObject({
      recurringTotalCents: 99_000,
      setupTotalCents: 90_000,
      contractTotalCents: 189_000,
    });
  });

  it("setup R$100 / 3 mantém soma exata e distribui o resto no início", () => {
    const result = plan([setup(100)], { setupInstallmentCount: 3 });
    expect(result.cycles.map((cycle) => cycle.setupCents)).toEqual([
      3_334, 3_333, 3_333,
    ]);
    expect(result.setupTotalCents).toBe(10_000);
    expect(
      result.cycles.reduce((sum, cycle) => sum + cycle.setupCents, 0),
    ).toBe(10_000);
  });

  it("recorrência trimestral em contrato de 12 meses cobra M1/M4/M7/M10", () => {
    const result = plan([recurring(330)], {
      contractTermMonths: 12,
      recurringCadenceMonths: 3,
    });
    expect(result.cycles.map((cycle) => cycle.monthOffset)).toEqual([
      0, 3, 6, 9,
    ]);
    expect(result.recurringTotalCents).toBe(132_000);
  });

  it("setup à vista gera uma única parcela no primeiro ciclo", () => {
    const result = plan([setup(900)]);
    expect(result.cycles).toEqual([
      {
        cycleIndex: 1,
        monthOffset: 0,
        recurringCents: 0,
        setupCents: 90_000,
        totalCents: 90_000,
      },
    ]);
  });

  it("proposta somente recorrente não cria setup artificial", () => {
    const result = plan([recurring(200)]);
    expect(result.setupTotalCents).toBe(0);
    expect(result.cycles).toHaveLength(3);
    expect(result.cycles.every((cycle) => cycle.setupCents === 0)).toBe(true);
  });

  it("proposta somente avulsa continua sem recorrência", () => {
    const result = plan([setup(600)], { setupInstallmentCount: 2 });
    expect(result.recurringTotalCents).toBe(0);
    expect(result.cycles.map((cycle) => cycle.setupCents)).toEqual([
      30_000, 30_000,
    ]);
  });

  it("proposta híbrida combina recorrência e setup no mesmo mês", () => {
    const result = plan([recurring(150), setup(50)]);
    expect(result.cycles[0]).toMatchObject({
      recurringCents: 15_000,
      setupCents: 5_000,
      totalCents: 20_000,
    });
    expect(
      result.cycles.slice(1).every((cycle) => cycle.setupCents === 0),
    ).toBe(true);
  });

  it("rejeita parcelamento de setup que ultrapassa o fim do contrato", () => {
    expect(() =>
      plan([setup(900)], {
        contractTermMonths: 3,
        setupInstallmentCount: 3,
        setupInstallmentCadenceMonths: 2,
      }),
    ).toThrow("ultrapassa o prazo do contrato");
  });

  it("rejeita setupInstallmentCount menor que 1", () => {
    expect(() => plan([setup(900)], { setupInstallmentCount: 0 })).toThrow();
  });
});
