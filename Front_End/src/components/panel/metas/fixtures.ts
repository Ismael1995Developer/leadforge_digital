import type { GoalOverviewItem } from "@backend/lib/goals/overview";

/** Meta de vendas no meio do mês, no formato real da API de lote. */
export function overviewItem(
  over: Partial<GoalOverviewItem> = {},
): GoalOverviewItem {
  return {
    goalId: "g-1",
    metric: "SALES_COUNT",
    label: "Vendas",
    unit: "COUNT",
    year: 2030,
    month: 3,
    originalTarget: 10,
    requiredTarget: 15,
    realized: 6,
    remaining: 9,
    percentBps: 4000,
    forecast: {
      kind: "LINEAR",
      available: true,
      value: 12,
      pacePerDay: 1,
      pacePerDayTenths: 5,
      exact: { numerator: 12, denominator: 1 },
    },
    gap: -3,
    status: "ATTENTION",
    requiredPerDay: { state: "OPEN", perDay: 2, perDayTenths: 20, days: 5 },
    today: {
      state: "OPEN",
      target: 2,
      targetTenths: 20,
      done: 0,
      remaining: 2,
    },
    week: {
      state: "OPEN",
      target: 5,
      targetTenths: 50,
      realized: 1,
      remaining: 4,
      forecast: {
        kind: "LINEAR",
        available: false,
        reason: "TOO_EARLY",
        minElapsedDays: 3,
      },
      status: "START",
    },
    expectedBps: 5000,
    dayType: "BUSINESS",
    ...over,
  };
}

export const revenueItem = (over: Partial<GoalOverviewItem> = {}) =>
  overviewItem({
    goalId: "g-rev",
    metric: "REVENUE_RECEIVED",
    label: "Receita recebida",
    unit: "CENTS",
    originalTarget: 1_000_000,
    requiredTarget: 1_500_000,
    realized: 980_000,
    remaining: 520_000,
    percentBps: 6533,
    forecast: {
      kind: "PORTFOLIO",
      available: true,
      value: 1_390_000,
      received: 980_000,
      openDueUntilPeriodEnd: 410_000,
      overdue: 0,
      exact: { numerator: 1_390_000, denominator: 1 },
    },
    gap: -110_000,
    requiredPerDay: {
      state: "OPEN",
      perDay: 74_200,
      perDayTenths: 742_000,
      days: 7,
    },
    today: {
      state: "OPEN",
      target: 74_200,
      targetTenths: 742_000,
      done: 0,
      remaining: 74_200,
    },
    ...over,
  });

export const hoursItem = (over: Partial<GoalOverviewItem> = {}) =>
  overviewItem({
    goalId: "g-h",
    metric: "HOURS_BILLABLE",
    label: "Horas faturáveis",
    unit: "MINUTES",
    requiredTarget: 9600,
    originalTarget: 9600,
    realized: 4800,
    remaining: 4800,
    percentBps: 5000,
    requiredPerDay: {
      state: "OPEN",
      perDay: 400,
      perDayTenths: 4000,
      days: 12,
    },
    today: {
      state: "OPEN",
      target: 400,
      targetTenths: 4000,
      done: 0,
      remaining: 400,
    },
    ...over,
  });
