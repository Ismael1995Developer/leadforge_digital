import { describe, expect, it } from "vitest";
import { GOAL_METRICS } from "./catalog";
import { canViewGoalMetric, OPEN_TO_SPACE_MEMBERS } from "./visibility";

describe("quem vê cada métrica (GOALS.6)", () => {
  it("sem Financeiro: só contagem sem R$", () => {
    const visiveis = GOAL_METRICS.filter((m) =>
      canViewGoalMetric(m, { canReadFinance: false }),
    );
    expect(visiveis.sort()).toEqual(
      ["NEW_LEADS", "PROPOSALS_SENT", "SALES_COUNT"].sort(),
    );
  });

  it("com Financeiro: todas", () => {
    expect(
      GOAL_METRICS.every((m) => canViewGoalMetric(m, { canReadFinance: true })),
    ).toBe(true);
  });

  it("a lista aberta nunca inclui métrica em R$ nem horas", () => {
    expect(OPEN_TO_SPACE_MEMBERS).not.toContain("REVENUE_RECEIVED");
    expect(OPEN_TO_SPACE_MEMBERS).not.toContain("BILLABLE_VALUE");
    expect(OPEN_TO_SPACE_MEMBERS).not.toContain("HOURS_BILLABLE");
  });
});
