import { describe, expect, it } from "vitest";
import {
  buildPlanningEstimate,
  estimateExecutionValueCents,
  planningEstimateRows,
  planningInvestmentRows,
  requiresProjectRate,
  summarizePlanningFinance,
} from "./planning-finance";

const norm = (s: string) => s.replace(/\s+/g, " ");

const base = {
  plannedMinutes: 24 * 60,
  projectRate: { cents: 3000, source: "PROJECT_DEFAULT" as const },
  betaActive: false,
  betaDays: null,
  betaMonitoringFeeCents: null,
  warrantyDays: 30,
  extendedWarrantyFeeCents: null,
};

describe("buildPlanningEstimate — horas × Hora de Projeto + fees", () => {
  it("24 h × R$ 30,00 = R$ 720,00 de execução", () => {
    expect(estimateExecutionValueCents(24 * 60, 3000)).toBe(72000);
    const e = buildPlanningEstimate(base);
    expect(e.estimatedExecutionValueCents).toBe(72000);
    expect(e.estimatedTotalCents).toBe(72000);
    expect(e.projectHourlyRateCents).toBe(3000);
    expect(e.rateSource).toBe("PROJECT_DEFAULT");
  });

  it("+ Beta R$ 100,00 + estendida R$ 0,00 = R$ 820,00", () => {
    const e = buildPlanningEstimate({
      ...base,
      betaActive: true,
      betaDays: 10,
      betaMonitoringFeeCents: 10000,
    });
    expect(e.estimatedExecutionValueCents).toBe(72000);
    expect(e.betaMonitoringFeeCents).toBe(10000);
    expect(e.extendedWarrantyFeeCents).toBe(0);
    expect(e.estimatedTotalCents).toBe(82000);
  });

  it("garantia estendida soma ao total quando passa do padrão", () => {
    const e = buildPlanningEstimate({
      ...base,
      betaActive: true,
      betaDays: 10,
      betaMonitoringFeeCents: 10000,
      warrantyDays: 90,
      extendedWarrantyFeeCents: 25000,
    });
    expect(e.extendedWarrantyFeeCents).toBe(25000);
    expect(e.estimatedTotalCents).toBe(72000 + 10000 + 25000);
  });

  it("betaDays não adiciona horas nem execução", () => {
    const sem = buildPlanningEstimate(base);
    const com = buildPlanningEstimate({
      ...base,
      betaActive: true,
      betaDays: 45,
      betaMonitoringFeeCents: 0,
    });
    expect(com.plannedMinutes).toBe(sem.plannedMinutes);
    expect(com.estimatedExecutionValueCents).toBe(
      sem.estimatedExecutionValueCents,
    );
    expect(com.estimatedTotalCents).toBe(sem.estimatedTotalCents);
  });

  it("warrantyDays não adiciona horas nem execução", () => {
    const sem = buildPlanningEstimate(base);
    const com = buildPlanningEstimate({ ...base, warrantyDays: 365 });
    expect(com.plannedMinutes).toBe(sem.plannedMinutes);
    expect(com.estimatedExecutionValueCents).toBe(
      sem.estimatedExecutionValueCents,
    );
    expect(com.warrantyDays).toBe(365);
  });

  it("usa exatamente a taxa recebida como Hora de Projeto", () => {
    const e = buildPlanningEstimate({
      ...base,
      projectRate: { cents: 12000, source: "PROJECT_DEFAULT" },
    });
    expect(e.estimatedExecutionValueCents).toBe(24 * 12000);
  });

  it("fallback legado identifica a origem SPACE", () => {
    const e = buildPlanningEstimate({
      ...base,
      projectRate: { cents: 5000, source: "SPACE" },
    });
    expect(e.rateSource).toBe("SPACE");
    expect(e.estimatedExecutionValueCents).toBe(24 * 5000);
  });

  it("sem Hora de Projeto: execução e total ficam indefinidos, fees seguem", () => {
    const e = buildPlanningEstimate({
      ...base,
      projectRate: null,
      betaActive: true,
      betaDays: 10,
      betaMonitoringFeeCents: 10000,
    });
    expect(e.estimatedExecutionValueCents).toBeNull();
    expect(e.estimatedTotalCents).toBeNull();
    expect(e.betaMonitoringFeeCents).toBe(10000);
  });

  it("sem horas e sem taxa: execução R$ 0 e total = só as fees", () => {
    const e = buildPlanningEstimate({
      ...base,
      plannedMinutes: 0,
      projectRate: null,
      betaActive: true,
      betaDays: 10,
      betaMonitoringFeeCents: 10000,
    });
    expect(e.estimatedExecutionValueCents).toBe(0);
    expect(e.estimatedTotalCents).toBe(10000);
    expect(requiresProjectRate(e)).toBe(false);
  });

  it("horas > 0 exigem Hora de Projeto (padrão ou legado)", () => {
    expect(requiresProjectRate(buildPlanningEstimate(base))).toBe(false);
    expect(
      requiresProjectRate(
        buildPlanningEstimate({ ...base, projectRate: null }),
      ),
    ).toBe(true);
    expect(
      requiresProjectRate(
        buildPlanningEstimate({
          ...base,
          projectRate: { cents: 5000, source: "SPACE" },
        }),
      ),
    ).toBe(false);
  });

  it("bloco de investimento (Client): R$ 30,00/h, 24 h → R$ 720, total R$ 820", () => {
    const rows = planningInvestmentRows(
      buildPlanningEstimate({
        ...base,
        betaActive: true,
        betaDays: 10,
        betaMonitoringFeeCents: 10000,
      }),
    );
    expect(rows.map((r) => [r.label, norm(r.value), r.detail])).toEqual([
      ["Hora de Projeto", "R$ 30,00/h", undefined],
      ["Execução estimada", "R$ 720,00", "24 h"],
      ["Monitoramento Beta", "R$ 100,00", undefined],
      ["Garantia estendida", "R$ 0,00", undefined],
      ["Valor total estimado", "R$ 820,00", undefined],
    ]);
  });

  it("linhas exibidas: 24 h / R$ 30 / R$ 720 / R$ 100 / R$ 0 / R$ 820", () => {
    const rows = planningEstimateRows(
      buildPlanningEstimate({
        ...base,
        betaActive: true,
        betaDays: 10,
        betaMonitoringFeeCents: 10000,
      }),
    );
    const byLabel = Object.fromEntries(
      rows.map((r) => [r.label, norm(r.value)]),
    );
    expect(byLabel["Horas estimadas"]).toBe("24 h");
    expect(byLabel["Valor/hora de Projeto"]).toBe("R$ 30,00");
    expect(byLabel["Execução estimada"]).toBe("R$ 720,00");
    expect(byLabel["Monitoramento Beta"]).toBe("R$ 100,00");
    expect(byLabel["Garantia estendida"]).toBe("R$ 0,00");
    expect(byLabel["Valor total estimado"]).toBe("R$ 820,00");
    expect(rows.find((r) => r.total)?.label).toBe("Valor total estimado");
  });
});

describe("summarizePlanningFinance", () => {
  it("10 dias de Beta + fee R$100: +0 min de execução e +R$100 faturável", () => {
    const semBeta = summarizePlanningFinance({
      executionValueCents: 0,
      plannedTaskMinutes: 480,
      betaActive: false,
      betaDays: null,
      betaMonitoringFeeCents: null,
      warrantyDays: 30,
      extendedWarrantyFeeCents: null,
    });
    const comBeta = summarizePlanningFinance({
      executionValueCents: 0,
      plannedTaskMinutes: 480,
      betaActive: true,
      betaDays: 10,
      betaMonitoringFeeCents: 10000,
      warrantyDays: 30,
      extendedWarrantyFeeCents: null,
    });

    expect(comBeta.executionMinutes).toBe(semBeta.executionMinutes);
    expect(comBeta.executionMinutes).toBe(480);
    expect(
      comBeta.estimatedBillableCents - semBeta.estimatedBillableCents,
    ).toBe(10000);
    expect(comBeta.betaMonitoringFeeCents).toBe(10000);
  });

  it("dias de garantia não viram horas; fee estendida só acima do padrão", () => {
    const padrao = summarizePlanningFinance({
      executionValueCents: 0,
      plannedTaskMinutes: 60,
      betaActive: false,
      betaMonitoringFeeCents: null,
      warrantyDays: 30,
      extendedWarrantyFeeCents: 5000,
    });
    const estendida = summarizePlanningFinance({
      executionValueCents: 0,
      plannedTaskMinutes: 60,
      betaActive: false,
      betaMonitoringFeeCents: null,
      warrantyDays: 90,
      extendedWarrantyFeeCents: 5000,
    });

    expect(padrao.extendedWarrantyFeeCents).toBe(0);
    expect(estendida.extendedWarrantyFeeCents).toBe(5000);
    expect(estendida.executionMinutes).toBe(60);
  });

  it("Beta inativo ignora a fee configurada", () => {
    const r = summarizePlanningFinance({
      executionValueCents: 0,
      betaActive: false,
      betaDays: 10,
      betaMonitoringFeeCents: 10000,
      warrantyDays: null,
      extendedWarrantyFeeCents: null,
    });
    expect(r.betaMonitoringFeeCents).toBe(0);
    expect(r.estimatedBillableCents).toBe(0);
    expect(r.executionMinutes).toBe(0);
  });
});
