import { describe, expect, it } from "vitest";
import { summarizePlanningFinance } from "./planning-finance";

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
