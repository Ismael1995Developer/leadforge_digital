import { describe, expect, it } from "vitest";
import {
  inactiveMonths,
  planActiveFromRedistribution,
  weightsBpsForActiveFrom,
} from "./active-from";
import {
  buildInitialMonths,
  engineWeights,
  TOTAL_WEIGHT_BPS,
  uniformWeightBps,
} from "./plan";
import { requiredMonthTarget } from "./engine";

const sum = (values: readonly number[]) => values.reduce((a, b) => a + b, 0);

describe("activeFromMonth", () => {
  it("inactiveMonths de outubro = jan–set", () => {
    expect(inactiveMonths(10)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9]);
  });

  it("pesos com início em outubro: 0 antes, Σ = 10000 nos ativos", () => {
    const weights = weightsBpsForActiveFrom(10);
    expect(weights.slice(0, 9)).toEqual(Array(9).fill(0));
    expect(sum(weights)).toBe(TOTAL_WEIGHT_BPS);
    expect(weights.slice(9).every((w) => w > 0)).toBe(true);
  });

  it("criação com activeFromMonth=10: metas só em out–dez", () => {
    const plan = buildInitialMonths(90_000, "UNIFORM", 10);
    expect(plan.slice(0, 9).map((m) => m.target)).toEqual(Array(9).fill(0));
    expect(sum(plan.map((m) => m.target))).toBe(90_000);
    expect(sum(plan.map((m) => m.weightBps))).toBe(TOTAL_WEIGHT_BPS);
    expect(plan.slice(9).map((m) => m.target)).toEqual([
      30_000, 30_000, 30_000,
    ]);
  });

  it("requiredMonthTarget não herda déficit de jan–set quando pesos inativos são 0", () => {
    const months = buildInitialMonths(120_000, "UNIFORM", 10);
    const weights = engineWeights("UNIFORM", months);
    // Outubro com realizado anterior 0 (jan–set fora / zerados).
    expect(
      requiredMonthTarget({
        annualTarget: 120_000,
        month: 10,
        realizedPreviousMonths: 0,
        weights,
      }),
    ).toBe(40_000);
    // Novembro após outubro zerado ainda rateia o restante em 2 meses.
    expect(
      requiredMonthTarget({
        annualTarget: 120_000,
        month: 11,
        realizedPreviousMonths: 0,
        weights,
      }),
    ).toBe(60_000);
  });

  it("início em janeiro mantém o uniforme clássico", () => {
    expect(weightsBpsForActiveFrom(1)).toEqual(uniformWeightBps());
    expect(
      buildInitialMonths(12_000, "UNIFORM", 1).map((m) => m.target),
    ).toEqual(Array(12).fill(1_000));
  });

  it("redistribui metas existentes ao mudar o início", () => {
    const months = buildInitialMonths(120_000, "UNIFORM", 1).map((m) => ({
      ...m,
      closedAt: null as Date | null,
    }));
    const plan = planActiveFromRedistribution({
      annualTarget: 120_000,
      distribution: "UNIFORM",
      months,
      activeFromMonth: 10,
      lockedActive: [],
    });
    expect(plan.ok).toBe(true);
    if (!plan.ok) return;
    expect(plan.targets.slice(0, 9)).toEqual(Array(9).fill(0));
    expect(sum(plan.targets)).toBe(120_000);
    expect(plan.inactiveMonths).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9]);
  });
});
