import { describe, expect, it } from "vitest";
import {
  revenueStageOf,
  summarizeRunFinance,
  type RunFinanceLineInput,
  type RunInvoiceFacts,
} from "./run-finance";

const lines: RunFinanceLineInput[] = [
  {
    sourceType: "PROJECT_TIME",
    billable: true,
    amountCents: 150000,
    workedSeconds: 36000,
    laborCostCents: 60000,
  },
  {
    sourceType: "TICKET_TIME",
    billable: true,
    amountCents: 36000,
    workedSeconds: 7200,
    laborCostCents: 12000,
  },
  {
    sourceType: "TICKET_TIME",
    billable: false,
    amountCents: 0,
    workedSeconds: 1800,
    laborCostCents: 3000,
  },
  {
    sourceType: "BETA_MONITORING_FEE",
    billable: true,
    amountCents: 20000,
    workedSeconds: null,
    laborCostCents: null,
  },
];

const invoice = (status: RunInvoiceFacts["status"]): RunInvoiceFacts => ({
  id: "inv1",
  status,
  amountCents: 206000,
  dueDate: "2026-10-10T00:00:00.000Z",
  paidAt: status === "PAID" ? "2026-10-08T12:00:00.000Z" : null,
});

const stages = (
  status: "DRAFT" | "FINALIZED" | "INVOICED" | "CANCELLED",
  inv: RunInvoiceFacts | null,
) => {
  const r = summarizeRunFinance({
    status,
    totalAmountCents: 206000,
    lines,
    invoice: inv,
    canSeeCost: false,
  });
  return {
    expectedCents: r.expectedCents,
    toInvoiceCents: r.toInvoiceCents,
    billedCents: r.billedCents,
    receivableCents: r.receivableCents,
    receivedCents: r.receivedCents,
  };
};

describe("revenueStageOf", () => {
  it("cada combinação cai em no máximo uma etapa", () => {
    expect(revenueStageOf("DRAFT", null)).toEqual({
      stage: "EXPECTED",
      collection: null,
    });
    expect(revenueStageOf("FINALIZED", null)).toEqual({
      stage: "TO_INVOICE",
      collection: null,
    });
    expect(revenueStageOf("INVOICED", "PENDING")).toEqual({
      stage: "INVOICED",
      collection: "RECEIVABLE",
    });
    expect(revenueStageOf("INVOICED", "PAID")).toEqual({
      stage: "INVOICED",
      collection: "RECEIVED",
    });
    for (const [run, inv] of [
      ["INVOICED", "CANCELLED"],
      ["INVOICED", null],
      ["CANCELLED", null],
      ["CANCELLED", "CANCELLED"],
    ] as const) {
      expect(revenueStageOf(run, inv)).toEqual({
        stage: null,
        collection: null,
      });
    }
  });

  it("FINALIZED nunca é faturado, mesmo com Invoice já criada", () => {
    expect(revenueStageOf("FINALIZED", "PENDING")).toEqual({
      stage: "TO_INVOICE",
      collection: null,
    });
    expect(revenueStageOf("FINALIZED", "PAID").stage).toBe("TO_INVOICE");
  });
});

describe("summarizeRunFinance", () => {
  it("DRAFT aparece somente como previsto", () => {
    expect(stages("DRAFT", null)).toEqual({
      expectedCents: 206000,
      toInvoiceCents: 0,
      billedCents: 0,
      receivableCents: 0,
      receivedCents: 0,
    });
  });

  it("FINALIZED aparece como a faturar, não como faturado", () => {
    expect(stages("FINALIZED", null)).toEqual({
      expectedCents: 0,
      toInvoiceCents: 206000,
      billedCents: 0,
      receivableCents: 0,
      receivedCents: 0,
    });
  });

  it("INVOICED com Invoice PENDING: faturado e a receber", () => {
    expect(stages("INVOICED", invoice("PENDING"))).toEqual({
      expectedCents: 0,
      toInvoiceCents: 0,
      billedCents: 206000,
      receivableCents: 206000,
      receivedCents: 0,
    });
  });

  it("Invoice PAID: faturado e recebido, nunca a receber", () => {
    expect(stages("INVOICED", invoice("PAID"))).toEqual({
      expectedCents: 0,
      toInvoiceCents: 0,
      billedCents: 206000,
      receivableCents: 0,
      receivedCents: 206000,
    });
  });

  it("Invoice CANCELLED é ignorada — nem faturado, nem a receber, nem recebido", () => {
    const zero = {
      expectedCents: 0,
      toInvoiceCents: 0,
      billedCents: 0,
      receivableCents: 0,
      receivedCents: 0,
    };
    expect(stages("INVOICED", invoice("CANCELLED"))).toEqual(zero);
    expect(stages("CANCELLED", invoice("CANCELLED"))).toEqual(zero);
  });

  it("nenhuma etapa duplica receita: fechamento + Invoice contam o valor uma vez", () => {
    const cases = [
      stages("DRAFT", null),
      stages("FINALIZED", null),
      stages("FINALIZED", invoice("PENDING")),
      stages("INVOICED", invoice("PENDING")),
      stages("INVOICED", invoice("PAID")),
    ];
    for (const s of cases) {
      // Previsto, a faturar e faturado são etapas exclusivas…
      expect(s.expectedCents + s.toInvoiceCents + s.billedCents).toBe(206000);
      // …e a receber/recebido subdividem o faturado, sem somar a ele.
      expect(s.receivableCents + s.receivedCents).toBe(s.billedCents);
    }
  });

  it("custo e margem por categoria; garantia conta custo com receita zero", () => {
    const r = summarizeRunFinance({
      status: "FINALIZED",
      totalAmountCents: 206000,
      lines,
      invoice: null,
      canSeeCost: true,
    });
    expect(r.cost).toEqual({
      laborCostCents: 75000,
      secondsWithoutCost: 0,
      marginCents: 131000,
      breakdown: [
        {
          category: "PROJECT",
          seconds: 36000,
          revenueCents: 150000,
          costCents: 60000,
          marginCents: 90000,
        },
        {
          category: "TICKET",
          seconds: 7200,
          revenueCents: 36000,
          costCents: 12000,
          marginCents: 24000,
        },
        {
          category: "FEES",
          seconds: 0,
          revenueCents: 20000,
          costCents: 0,
          marginCents: 20000,
        },
        {
          category: "NON_BILLABLE",
          seconds: 1800,
          revenueCents: 0,
          costCents: 3000,
          marginCents: -3000,
        },
      ],
    });
  });

  it("sem custo/hora: custo e margem indisponíveis, nunca menores", () => {
    const r = summarizeRunFinance({
      status: "FINALIZED",
      totalAmountCents: 206000,
      lines: [{ ...lines[0], laborCostCents: null }, lines[1]],
      invoice: null,
      canSeeCost: true,
    });
    expect(r.cost?.laborCostCents).toBeNull();
    expect(r.cost?.marginCents).toBeNull();
    expect(r.cost?.secondsWithoutCost).toBe(36000);
    expect(r.cost?.breakdown[0]).toMatchObject({
      costCents: null,
      marginCents: null,
    });
    expect(r.cost?.breakdown[1]).toMatchObject({ costCents: 12000 });
  });
});
