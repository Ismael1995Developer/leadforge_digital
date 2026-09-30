import { describe, expect, it } from "vitest";
import { priceTimeEntry, type TimeEntryFact } from "./pricing";
import { aggregateHours } from "./reports";
import type { CollectedTimeItem } from "./types";

const HOUR = 3600;
const labor = { costCentsPerHour: 5000, overtimeMultiplierBasisPoints: null };

function item(
  billingModel: "HOURLY" | "FIXED_PRICE",
  overrides: Partial<TimeEntryFact> = {},
): CollectedTimeItem {
  return {
    sourceType: "PROJECT_TIME",
    entryId: `e-${billingModel}-${Math.random()}`,
    taskId: "t1",
    taskTitle: "Tarefa",
    projectPlanId: billingModel,
    projectName: billingModel,
    ticketId: null,
    ticketLabel: null,
    ticketProjectPlanId: null,
    clientId: "c1",
    performedById: "u1",
    startedAt: new Date("2026-09-10T12:00:00Z"),
    priced: priceTimeEntry({
      sourceType: "PROJECT_TIME",
      seconds: 2 * HOUR,
      regularSeconds: 2 * HOUR,
      overtimeSeconds: 0,
      hasClient: true,
      ticket: null,
      projectRate: { cents: 15000, source: "CLIENT" },
      project: { billingModel, additionalAuthorized: false },
      laborRate: labor,
      ...overrides,
    }),
    claimedRunId: null,
  };
}

describe("aggregateHours — projeto de preço fechado", () => {
  it("hora FIXED_PRICE conta no realizado e no custo, não em 'revisar' nem em 'a faturar'", () => {
    const { hours, finance } = aggregateHours({
      canSeeCost: true,
      timeItems: [item("HOURLY"), item("FIXED_PRICE")],
      feeItems: [],
      lines: [],
    });
    expect(hours.totalSeconds).toBe(4 * HOUR);
    expect(hours.projectSeconds).toBe(4 * HOUR);
    expect(hours.fixedPriceSeconds).toBe(2 * HOUR);
    expect(hours.excludedSeconds).toBe(0);
    expect(hours.excluded).toEqual([]);
    expect(hours.billableSeconds).toBe(2 * HOUR);
    expect(finance.toBillAmountCents).toBe(30000);
    expect(finance.laborCostCents).toBe(20000);
    // Margem só do que é cobrado por hora: 300,00 − 100,00.
    expect(finance.marginCents).toBe(20000);
  });

  it("recorte só com preço fechado não inventa margem", () => {
    const { finance } = aggregateHours({
      canSeeCost: true,
      timeItems: [item("FIXED_PRICE")],
      feeItems: [],
      lines: [],
    });
    expect(finance.toBillAmountCents).toBe(0);
    expect(finance.laborCostCents).toBe(10000);
    expect(finance.marginCents).toBeNull();
  });
});
