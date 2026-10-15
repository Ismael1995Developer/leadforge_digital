import { describe, expect, it } from "vitest";
import {
  buildMarginRows,
  groupMarginByPlan,
  marginPercent,
  planFromContractedServices,
  planFromProposalItems,
  resolveClientPlan,
  summarizeMargin,
  PLAN_MIXED_KEY,
  PLAN_UNKNOWN_KEY,
} from "./bolten-margin";

const names = new Map([
  ["a", "Alfa"],
  ["b", "Beta"],
]);
const growth = { key: "service:s1", name: "Growth" };

describe("marginPercent", () => {
  it("receita zero ou negativa não divide", () => {
    expect(marginPercent(500, 0)).toBeNull();
    expect(marginPercent(-100, -5)).toBeNull();
  });
  it("uma casa decimal", () => {
    expect(marginPercent(33333, 100000)).toBe(33.3);
    expect(marginPercent(-2500, 10000)).toBe(-25);
  });
});

describe("buildMarginRows", () => {
  it("estimada com custo previsto; realizada nula enquanto não conciliado", () => {
    const [row] = buildMarginRows({
      status: "FECHADO",
      clientNames: names,
      invoices: [
        { clientId: "a", amount: 400, paidValue: 100, plan: growth },
        { clientId: "a", amount: 100, paidValue: 100, plan: growth },
      ],
      bolten: [{ clientId: "a", forecastAmount: 60, realAmount: null }],
      otherCosts: [{ clientId: "a", amount: 40, paidValue: 0 }],
    });
    expect(row.revenueExpected).toBe(500);
    expect(row.revenueRealized).toBe(200);
    expect(row.marginEstimated).toBe(400);
    expect(row.marginEstimatedPct).toBe(80);
    expect(row.boltenReal).toBeNull();
    expect(row.marginRealized).toBeNull();
    expect(row.planKey).toBe("service:s1");
  });

  it("realizada só com conciliado: recebido − Bolten real − outros pagos", () => {
    const [row] = buildMarginRows({
      status: "CONCILIADO",
      clientNames: names,
      invoices: [{ clientId: "a", amount: 500, paidValue: 300, plan: growth }],
      bolten: [{ clientId: "a", forecastAmount: 60, realAmount: 80 }],
      otherCosts: [{ clientId: "a", amount: 40, paidValue: 25 }],
    });
    expect(row.marginRealized).toBe(195);
    expect(row.marginRealizedPct).toBe(65);
    expect(row.marginEstimated).toBe(400);
  });

  it("receita ausente é 'não apurada'; zero não é", () => {
    const rows = buildMarginRows({
      status: "FECHADO",
      clientNames: names,
      invoices: [{ clientId: "b", amount: 0, paidValue: 0, plan: null }],
      bolten: [{ clientId: "a", forecastAmount: 60, realAmount: null }],
      otherCosts: [],
    });
    const a = rows.find((r) => r.clientId === "a")!;
    const b = rows.find((r) => r.clientId === "b")!;
    expect(a.revenueApurada).toBe(false);
    expect(a.marginEstimated).toBeNull();
    expect(b.revenueApurada).toBe(true);
    expect(b.revenueExpected).toBe(0);
    expect(b.marginEstimatedPct).toBeNull();
  });

  it("centavos exatos (sem erro de ponto flutuante)", () => {
    const [row] = buildMarginRows({
      status: "FECHADO",
      clientNames: names,
      invoices: [{ clientId: "a", amount: 0.3, paidValue: 0, plan: null }],
      bolten: [{ clientId: "a", forecastAmount: 0.1, realAmount: null }],
      otherCosts: [{ clientId: "a", amount: 0.1, paidValue: 0 }],
    });
    expect(row.marginEstimated).toBe(0.1);
  });
});

describe("plano", () => {
  it("resolveClientPlan", () => {
    expect(resolveClientPlan([growth, growth])).toEqual(growth);
    expect(resolveClientPlan([]).key).toBe(PLAN_UNKNOWN_KEY);
    expect(resolveClientPlan([null]).key).toBe(PLAN_UNKNOWN_KEY);
    expect(resolveClientPlan([growth, null]).key).toBe(PLAN_UNKNOWN_KEY);
    expect(
      resolveClientPlan([growth, { key: "combo:c1", name: "Combo" }]).key,
    ).toBe(PLAN_MIXED_KEY);
  });

  it("planFromProposalItems ignora add-on e item sem nome", () => {
    expect(
      planFromProposalItems([
        { kind: "service", refId: "s1", name: "Growth", price: 1 },
        { kind: "addon", refId: "x", name: "CRM", price: 1 },
      ]),
    ).toEqual({ key: "service:s1", name: "Growth" });
    expect(
      planFromProposalItems([{ kind: "addon", refId: "x", name: "A" }]),
    ).toBeNull();
    expect(planFromProposalItems(null)).toBeNull();
    expect(
      planFromProposalItems([
        { kind: "service", refId: "s1", name: "A" },
        { kind: "combo", refId: "c1", name: "B" },
      ])?.key,
    ).toBe(PLAN_MIXED_KEY);
  });

  it("planFromContractedServices usa o nome congelado", () => {
    expect(
      planFromContractedServices([
        { serviceId: "p1", serviceName: "Pacote Site", sitePackageId: "p1" },
      ]),
    ).toEqual({ key: "package:p1", name: "Pacote Site" });
    expect(planFromContractedServices([])).toBeNull();
  });

  it("agrupa por plano e deixa 'não identificado' por último", () => {
    const rows = buildMarginRows({
      status: "FECHADO",
      clientNames: names,
      invoices: [
        { clientId: "a", amount: 100, paidValue: 0, plan: growth },
        { clientId: "b", amount: 50, paidValue: 0, plan: null },
      ],
      bolten: [],
      otherCosts: [],
    });
    const groups = groupMarginByPlan(rows);
    expect(groups.map((g) => g.planKey)).toEqual(["service:s1", "unknown"]);
    expect(groups[0].revenueExpected).toBe(100);
  });
});

describe("summarizeMargin", () => {
  it("totais; realizado só se todas as linhas têm Bolten real", () => {
    const base = {
      clientNames: names,
      invoices: [
        { clientId: "a", amount: 200, paidValue: 200, plan: null },
        { clientId: "b", amount: 100, paidValue: 0, plan: null },
      ],
      bolten: [
        { clientId: "a", forecastAmount: 50, realAmount: 70 },
        { clientId: "b", forecastAmount: 10, realAmount: 10 },
      ],
      otherCosts: [],
    };
    const conciliado = summarizeMargin(
      buildMarginRows({ ...base, status: "CONCILIADO" }),
    );
    expect(conciliado.marginRealized).toBe(120);
    expect(conciliado.marginEstimated).toBe(240);
    const fechado = summarizeMargin(
      buildMarginRows({ ...base, status: "FECHADO" }),
    );
    expect(fechado.marginRealized).toBeNull();
    expect(summarizeMargin([]).marginEstimatedPct).toBeNull();
  });
});
