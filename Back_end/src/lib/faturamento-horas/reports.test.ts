import { describe, expect, it } from "vitest";
import { priceTimeEntry, type TimeEntryFact } from "./pricing";
import { aggregateHours, groupExcludedItems } from "./reports";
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

describe("aggregateHours — previsto, a faturar, faturado, a receber e recebido", () => {
  const line = (
    amountCents: number,
    runStatus: string,
    invoiceStatus: string | null,
  ) => ({
    sourceType: "PROJECT_TIME",
    sourceId: `s-${Math.random()}`,
    clientId: "c1",
    amountCents,
    billable: true,
    runStatus,
    invoiceStatus,
  });
  const stagesOf = (lines: ReturnType<typeof line>[]) =>
    aggregateHours({ canSeeCost: false, timeItems: [], feeItems: [], lines })
      .finance;

  it("cada fechamento cai em uma etapa; a receber e recebido subdividem o faturado", () => {
    const finance = stagesOf([
      line(1000, "DRAFT", null),
      line(2000, "FINALIZED", null),
      line(3000, "INVOICED", "PENDING"),
      line(4000, "INVOICED", "PAID"),
      line(5000, "INVOICED", "CANCELLED"),
      line(6000, "CANCELLED", null),
      { ...line(9999, "INVOICED", "PAID"), billable: false },
    ]);
    expect(finance.draftAmountCents).toBe(1000);
    expect(finance.finalizedAmountCents).toBe(2000);
    expect(finance.billedAmountCents).toBe(7000);
    expect(finance.receivableAmountCents).toBe(3000);
    expect(finance.receivedAmountCents).toBe(4000);
  });

  it("FINALIZED não entra em faturado, mesmo com fatura criada na reconciliação", () => {
    const finance = stagesOf([line(2000, "FINALIZED", "PENDING")]);
    expect(finance.finalizedAmountCents).toBe(2000);
    expect(finance.billedAmountCents).toBe(0);
    expect(finance.receivableAmountCents).toBe(0);
  });

  it("Invoice CANCELLED é ignorada em faturado, a receber e recebido", () => {
    const finance = stagesOf([line(5000, "INVOICED", "CANCELLED")]);
    expect(finance).toMatchObject({
      draftAmountCents: 0,
      finalizedAmountCents: 0,
      billedAmountCents: 0,
      receivableAmountCents: 0,
      receivedAmountCents: 0,
    });
  });

  it("nenhuma etapa duplica receita", () => {
    const lines = [
      line(1000, "DRAFT", null),
      line(2000, "FINALIZED", null),
      line(3000, "INVOICED", "PENDING"),
      line(4000, "INVOICED", "PAID"),
    ];
    const f = stagesOf(lines);
    expect(
      f.draftAmountCents + f.finalizedAmountCents + f.billedAmountCents,
    ).toBe(10000);
    expect(f.receivableAmountCents + f.receivedAmountCents).toBe(
      f.billedAmountCents,
    );
  });
});

describe("groupExcludedItems — o que compõe o 'Fora da cobrança (revisar)'", () => {
  function excluded(
    over: Partial<CollectedTimeItem>,
    reason: string,
    seconds: number,
    unclassified = 0,
  ): CollectedTimeItem {
    const base = item("HOURLY");
    return {
      ...base,
      entryId: `e-${Math.random()}`,
      ...over,
      priced: {
        ...base.priced,
        status: "EXCLUDED",
        exclusionReason: reason as never,
        workedSeconds: seconds,
        unclassifiedSeconds: unclassified,
        amountCents: null,
      },
    };
  }
  const ticket = (id: string, label: string) => ({
    sourceType: "TICKET_TIME" as const,
    ticketId: id,
    ticketLabel: label,
    projectPlanId: null,
    projectName: null,
  });
  const project = (id: string, name: string) => ({
    sourceType: "PROJECT_TIME" as const,
    projectPlanId: id,
    projectName: name,
    ticketId: null,
    ticketLabel: null,
  });

  const items: CollectedTimeItem[] = [
    excluded(ticket("tk1", "#101 Impressora"), "TICKET_NOT_CLOSED", HOUR),
    excluded(ticket("tk1", "#101 Impressora"), "TICKET_NOT_CLOSED", HOUR / 2),
    excluded(ticket("tk1", "#101 Impressora"), "TICKET_UNDECIDED", 600),
    excluded(
      { ...project("pp1", "Site novo"), clientId: "c2" },
      "BILLING_MODEL_UNSET",
      2 * HOUR,
      HOUR,
    ),
    // Preço fechado e hora faturável nunca entram no "revisar".
    item("FIXED_PRICE"),
    item("HOURLY"),
  ];
  const names = new Map([
    ["c1", "Cliente Um"],
    ["c2", "Cliente Dois"],
  ]);

  it("agrupa por chamado ou projeto e motivo, com cliente, do maior para o menor", () => {
    expect(groupExcludedItems(items, names)).toEqual([
      {
        kind: "PROJECT",
        id: "pp1",
        label: "Site novo",
        clientName: "Cliente Dois",
        reason: "BILLING_MODEL_UNSET",
        seconds: 3 * HOUR,
        count: 1,
      },
      {
        kind: "TICKET",
        id: "tk1",
        label: "#101 Impressora",
        clientName: "Cliente Um",
        reason: "TICKET_NOT_CLOSED",
        seconds: HOUR + HOUR / 2,
        count: 2,
      },
      {
        kind: "TICKET",
        id: "tk1",
        label: "#101 Impressora",
        clientName: "Cliente Um",
        reason: "TICKET_UNDECIDED",
        seconds: 600,
        count: 1,
      },
    ]);
  });

  it("a soma das linhas é exatamente o excludedSeconds do card", () => {
    const { hours } = aggregateHours({
      canSeeCost: false,
      timeItems: items,
      feeItems: [],
      lines: [],
    });
    const total = groupExcludedItems(items, names).reduce(
      (acc, r) => acc + r.seconds,
      0,
    );
    expect(total).toBe(hours.excludedSeconds);
    expect(total).toBeGreaterThan(0);
  });
});
