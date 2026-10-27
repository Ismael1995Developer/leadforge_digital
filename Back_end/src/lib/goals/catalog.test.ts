/**
 * Catálogo (GOALS.2 + GOALS.3): cobre exatamente o enum do banco, cada
 * métrica com unidade, projeção, dias, permissão, módulos e ADAPTADOR; as
 * metas não valem no espaço Particular.
 */

import { GoalMetric } from "@prisma/client";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/auth", () => ({ auth: vi.fn() }));

import { getSpace } from "@backend/lib/spaces/config";
import {
  formatGoalValue,
  GOAL_METRIC_CATALOG,
  GOAL_METRICS,
  isGoalMetricAvailableIn,
  isGoalsAvailableIn,
} from "./catalog";

describe("catálogo de métricas", () => {
  it("só a primeira onda, igual ao enum do banco", () => {
    expect([...GOAL_METRICS].sort()).toEqual(Object.values(GoalMetric).sort());
    expect(GOAL_METRICS).toHaveLength(6);
  });

  it("toda métrica tem adaptador; a de carteira, também o de carteira", () => {
    for (const metric of GOAL_METRICS) {
      const definition = GOAL_METRIC_CATALOG[metric];
      expect(typeof definition.adapter.getRealized).toBe("function");
      if (definition.projectionType === "PORTFOLIO") {
        expect(typeof definition.portfolio.getPortfolio).toBe("function");
      }
    }
  });

  it("unidade, projeção, dias e permissão (D8: R$ exige o Financeiro)", () => {
    expect(GOAL_METRIC_CATALOG.REVENUE_RECEIVED).toMatchObject({
      unit: "CENTS",
      projectionType: "PORTFOLIO",
      requiresFinancePermission: true,
      requiredModules: ["showFinance"],
    });
    expect(GOAL_METRIC_CATALOG.BILLABLE_VALUE).toMatchObject({
      unit: "CENTS",
      projectionType: "LINEAR",
      requiresFinancePermission: true,
    });
    expect(GOAL_METRIC_CATALOG.HOURS_BILLABLE).toMatchObject({
      unit: "MINUTES",
      requiresFinancePermission: false,
      requiredModules: ["showFinance", "showClients"],
    });
    expect(GOAL_METRIC_CATALOG.NEW_LEADS.dayType).toBe("CALENDAR");
    for (const metric of [
      "SALES_COUNT",
      "NEW_LEADS",
      "PROPOSALS_SENT",
    ] as const) {
      expect(GOAL_METRIC_CATALOG[metric]).toMatchObject({
        unit: "COUNT",
        projectionType: "LINEAR",
        requiresFinancePermission: false,
        requiredModules: ["showCrm"],
      });
    }
  });

  it("espaços operacionais têm todas as métricas; Particular não tem metas", () => {
    for (const id of ["marketing", "solar", "myfamily"] as const) {
      const space = getSpace(id);
      expect(isGoalsAvailableIn(space)).toBe(true);
      for (const metric of GOAL_METRICS) {
        expect(isGoalMetricAvailableIn(metric, space)).toBe(true);
      }
    }
    const particular = getSpace("particular");
    expect(isGoalsAvailableIn(particular)).toBe(false);
    expect(isGoalMetricAvailableIn("REVENUE_RECEIVED", particular)).toBe(false);
  });

  it("formata na unidade da métrica", () => {
    // O Intl separa "R$" do valor com espaço não separável.
    expect(formatGoalValue("CENTS", 189_335)).toMatch(/^R\$\s1\.893,35$/);
    expect(formatGoalValue("MINUTES", 4_037)).toBe("67h17");
    expect(formatGoalValue("COUNT", 1_200)).toBe("1.200");
  });
});
