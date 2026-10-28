import { describe, expect, it } from "vitest";
import { aggregateGoalPeriod, periodWindow } from "./period";
import type { GoalYearViewDTO } from "./year";

function stubYearView(): GoalYearViewDTO {
  let cumO = 0;
  let cumR = 0;
  const months = Array.from({ length: 12 }, (_, i) => {
    const month = i + 1;
    const inactive = month < 10;
    const originalTarget = inactive ? 0 : 40_000;
    const realized = inactive ? 0 : month === 10 ? 10_000 : 0;
    const source = inactive
      ? ("INACTIVE" as const)
      : month > 10
        ? ("FUTURE" as const)
        : ("LIVE" as const);
    cumO += originalTarget;
    cumR += realized;
    return {
      month,
      originalTarget,
      requiredTarget: inactive ? 0 : originalTarget,
      realized,
      source,
      closedAt: null,
      liveRealized: null,
      cumulativeOriginal: cumO,
      cumulativeRealized: cumR,
    };
  });
  return {
    goalId: "g1",
    year: 2026,
    metric: "SALES_COUNT",
    label: "Vendas",
    unit: "COUNT",
    annual: {
      annualTarget: 120_000,
      originalByMonth: months.map((m) => m.originalTarget),
      realizedYearToDate: 10_000,
      realizedPreviousMonths: 0,
      remaining: 110_000,
      percentBps: 833,
      remainingMonths: 3,
      requiredCurrentMonth: 40_000,
      yearEnded: false,
      requiredAverageRemaining: 36_667,
    },
    months,
    asOf: { todayKey: "2026-10-15", timeZone: "America/Sao_Paulo" },
  };
}

describe("periodWindow", () => {
  it("Q4 = out–dez", () => {
    expect(periodWindow("quarter", 4, 2026).months).toEqual([10, 11, 12]);
  });

  it("3º quadrimestre = set–dez", () => {
    expect(periodWindow("quadrimester", 3, 2026).months).toEqual([
      9, 10, 11, 12,
    ]);
  });
});

describe("aggregateGoalPeriod", () => {
  it("agrega Q4 ignorando INACTIVE no status de meta perdida", () => {
    const view = stubYearView();
    const q4 = aggregateGoalPeriod(view, "quarter", 4);
    expect(q4.originalTarget).toBe(120_000);
    expect(q4.realized).toBe(10_000);
    expect(q4.inactiveMonths).toEqual([]);
    expect(q4.months).toHaveLength(3);
  });

  it("3º quadrimestre inclui setembro INACTIVE sem somar como meta", () => {
    const view = stubYearView();
    const q = aggregateGoalPeriod(view, "quadrimester", 3);
    expect(q.inactiveMonths).toEqual([9]);
    expect(q.originalTarget).toBe(120_000);
    expect(q.months[0].source).toBe("INACTIVE");
  });
});
