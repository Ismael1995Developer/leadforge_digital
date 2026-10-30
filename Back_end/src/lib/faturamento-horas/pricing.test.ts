import { describe, expect, it } from "vitest";
import {
  MAX_DB_INT,
  buildLineDrafts,
  feeAmountsFor,
  nothingToCloseMessage,
  priceTimeEntry,
  summarizeLines,
  type TimeEntryFact,
} from "./pricing";
import type { CollectedTimeItem, PricedTime } from "./types";

const HOUR = 3600;

function fact(overrides: Partial<TimeEntryFact> = {}): TimeEntryFact {
  return {
    sourceType: "PROJECT_TIME",
    seconds: 2 * HOUR,
    regularSeconds: 2 * HOUR,
    overtimeSeconds: 0,
    hasClient: true,
    ticket: null,
    projectRate: { cents: 15000, source: "CLIENT" },
    project: { billingModel: "HOURLY", additionalAuthorized: false },
    laborRate: null,
    ...overrides,
  };
}

describe("priceTimeEntry — modalidade do projeto", () => {
  const labor = { costCentsPerHour: 5000, overtimeMultiplierBasisPoints: null };

  it("HOURLY: hora do projeto é faturável", () => {
    expect(priceTimeEntry(fact()).status).toBe("BILLABLE");
  });

  it("FIXED_PRICE: hora fica fora da cobrança mesmo com taxa, mas segue contada e com custo", () => {
    const p = priceTimeEntry(
      fact({
        project: { billingModel: "FIXED_PRICE", additionalAuthorized: true },
        laborRate: labor,
      }),
    );
    expect(p.status).toBe("EXCLUDED");
    expect(p.exclusionReason).toBe("FIXED_PRICE");
    expect(p.amountCents).toBeNull();
    expect(p.workedSeconds).toBe(2 * HOUR);
    expect(p.laborCostCents).toBe(10000);
  });

  it("sem modalidade (legado): nada é cobrado, mesmo com BillableRate", () => {
    const p = priceTimeEntry(
      fact({ project: { billingModel: null, additionalAuthorized: false } }),
    );
    expect(p.exclusionReason).toBe("BILLING_MODEL_UNSET");
    expect(p.amountCents).toBeNull();
  });

  it("HYBRID: só a tarefa autorizada como adicional é faturável", () => {
    const naoAutorizada = priceTimeEntry(
      fact({
        project: { billingModel: "HYBRID", additionalAuthorized: false },
      }),
    );
    expect(naoAutorizada.exclusionReason).toBe("HYBRID_NOT_AUTHORIZED");
    const autorizada = priceTimeEntry(
      fact({ project: { billingModel: "HYBRID", additionalAuthorized: true } }),
    );
    expect(autorizada.status).toBe("BILLABLE");
    expect(autorizada.amountCents).toBe(30000);
  });

  it("chamado ignora a modalidade do projeto: vale a triagem", () => {
    const p = priceTimeEntry(
      fact({
        sourceType: "TICKET_TIME",
        ticket: { billingKind: "BILLABLE", hourlyRateCentsSnapshot: 20000 },
        project: null,
      }),
    );
    expect(p.status).toBe("BILLABLE");
  });

  it("FIXED_PRICE vira aviso no fechamento, nunca linha", () => {
    const fixed = priceTimeEntry(
      fact({
        project: { billingModel: "FIXED_PRICE", additionalAuthorized: false },
      }),
    );
    const { lines, warnings } = buildLineDrafts([item(fixed)], []);
    expect(lines).toHaveLength(0);
    expect(warnings.excluded).toEqual([
      { reason: "FIXED_PRICE", count: 1, seconds: 2 * HOUR },
    ]);
  });
});

describe("priceTimeEntry", () => {
  it("hora de projeto usa a taxa de projeto", () => {
    const p = priceTimeEntry(fact());
    expect(p.status).toBe("BILLABLE");
    expect(p.rateCents).toBe(15000);
    expect(p.rateSource).toBe("CLIENT");
    expect(p.amountCents).toBe(30000);
  });

  it("hora de chamado usa o snapshot da triagem, não a taxa de projeto", () => {
    const p = priceTimeEntry(
      fact({
        sourceType: "TICKET_TIME",
        ticket: { billingKind: "BILLABLE", hourlyRateCentsSnapshot: 20000 },
        projectRate: { cents: 15000, source: "CLIENT" },
      }),
    );
    expect(p.rateCents).toBe(20000);
    expect(p.rateSource).toBe("TICKET_TRIAGE");
    expect(p.amountCents).toBe(40000);
  });

  it("chamado em garantia: hora contada, valor zero, motivo registrado", () => {
    const p = priceTimeEntry(
      fact({
        sourceType: "TICKET_TIME",
        ticket: {
          billingKind: "NON_BILLABLE_WARRANTY",
          hourlyRateCentsSnapshot: 20000,
        },
      }),
    );
    expect(p.status).toBe("NON_BILLABLE");
    expect(p.workedSeconds).toBe(2 * HOUR);
    expect(p.amountCents).toBe(0);
    expect(p.nonBillableReason).toBe("NON_BILLABLE_WARRANTY");
  });

  it("chamado sem decisão (PENDING) fica fora, nunca vira R$ 0 faturável", () => {
    const p = priceTimeEntry(
      fact({
        sourceType: "TICKET_TIME",
        ticket: { billingKind: "PENDING", hourlyRateCentsSnapshot: 20000 },
      }),
    );
    expect(p.status).toBe("EXCLUDED");
    expect(p.exclusionReason).toBe("TICKET_UNDECIDED");
    expect(p.amountCents).toBeNull();
  });

  it("faturável sem taxa é excluído (NO_RATE), não cobrado a zero", () => {
    expect(priceTimeEntry(fact({ projectRate: null })).exclusionReason).toBe(
      "NO_RATE",
    );
    expect(
      priceTimeEntry(
        fact({
          sourceType: "TICKET_TIME",
          ticket: { billingKind: "BILLABLE", hourlyRateCentsSnapshot: null },
        }),
      ).exclusionReason,
    ).toBe("NO_RATE");
  });

  it("entrada sem classificação normal/extra nunca é cobrada", () => {
    const p = priceTimeEntry(
      fact({ regularSeconds: null, overtimeSeconds: null }),
    );
    expect(p.status).toBe("EXCLUDED");
    expect(p.exclusionReason).toBe("UNCLASSIFIED");
    expect(p.unclassifiedSeconds).toBe(2 * HOUR);
  });

  it("sem cliente não há a quem cobrar", () => {
    expect(priceTimeEntry(fact({ hasClient: false })).exclusionReason).toBe(
      "NO_CLIENT",
    );
  });

  it("arredonda ao centavo por entrada (half-up), em inteiro", () => {
    // 1s × R$ 100,00/h = 2,777… centavos → 3
    const p = priceTimeEntry(
      fact({
        seconds: 1,
        regularSeconds: 1,
        projectRate: { cents: 10000, source: "SPACE" },
      }),
    );
    expect(p.amountCents).toBe(3);
    expect(Number.isInteger(p.amountCents)).toBe(true);
  });

  it("custo usa o custo/hora do colaborador e só existe com taxa configurada", () => {
    expect(priceTimeEntry(fact()).laborCostCents).toBeNull();
    const p = priceTimeEntry(
      fact({
        laborRate: {
          costCentsPerHour: 5000,
          overtimeMultiplierBasisPoints: null,
        },
      }),
    );
    expect(p.laborCostCents).toBe(10000);
  });
});

describe("feeAmountsFor — dias nunca viram horas", () => {
  it("Beta ativo com taxa entra; garantia acima de 30 dias entra", () => {
    const fees = feeAmountsFor({
      betaActive: true,
      betaMonitoringFeeCents: 50000,
      warrantyDays: 60,
      extendedWarrantyFeeCents: 80000,
    });
    expect(fees).toEqual([
      { sourceType: "BETA_MONITORING_FEE", amountCents: 50000 },
      { sourceType: "EXTENDED_WARRANTY_FEE", amountCents: 80000 },
    ]);
  });

  it("garantia padrão (30 dias) e Beta inativo não geram taxa", () => {
    expect(
      feeAmountsFor({
        betaActive: false,
        betaMonitoringFeeCents: 50000,
        warrantyDays: 30,
        extendedWarrantyFeeCents: 80000,
      }),
    ).toEqual([]);
  });
});

function item(
  priced: PricedTime,
  overrides: Partial<CollectedTimeItem> = {},
): CollectedTimeItem {
  return {
    sourceType: "PROJECT_TIME",
    entryId: `e-${Math.random()}`,
    taskId: "t1",
    taskTitle: "Tarefa",
    projectPlanId: "p1",
    projectName: "Projeto",
    ticketId: null,
    ticketLabel: null,
    ticketProjectPlanId: null,
    clientId: "c1",
    performedById: "u1",
    startedAt: new Date("2026-09-10T12:00:00Z"),
    priced,
    claimedRunId: null,
    ...overrides,
  };
}

describe("buildLineDrafts — itens presos por fechamento", () => {
  it("conta as horas e as taxas fixas já faturadas por fechamento", () => {
    const billable = priceTimeEntry(fact());
    const { claimedByRun, warnings } = buildLineDrafts(
      [
        item(billable, { claimedRunId: "run-a" }),
        item(billable, { claimedRunId: "run-a" }),
        item(billable, { claimedRunId: "run-b" }),
        item(billable),
      ],
      [
        {
          sourceType: "BETA_MONITORING_FEE",
          projectPlanId: "p1",
          projectName: "Projeto",
          clientId: "c1",
          occurredAt: new Date("2026-09-20T12:00:00Z"),
          amountCents: 50000,
          claimedRunId: "run-b",
        },
      ],
    );
    expect(warnings.alreadyBilledCount).toBe(4);
    expect([...claimedByRun]).toEqual([
      ["run-a", 2],
      ["run-b", 2],
    ]);
  });
});

describe("nothingToCloseMessage", () => {
  it("nada realizado no período", () => {
    expect(nothingToCloseMessage({ excluded: [], alreadyBilledCount: 0 })).toBe(
      "Nada a fechar neste período: sem horas realizadas nem taxas fixas pendentes para este cliente.",
    );
  });

  it("itens presos citam status e período do fechamento", () => {
    expect(
      nothingToCloseMessage({
        excluded: [],
        alreadyBilledCount: 12,
        claimedRuns: [
          {
            id: "run-a",
            status: "DRAFT",
            periodStartDate: "2026-09-30",
            periodEndDate: "2026-10-30",
            count: 12,
          },
        ],
      }),
    ).toBe(
      "Nada a fechar neste período: 12 item(ns) já estão em outro fechamento (Rascunho de 30/09/2026 a 30/10/2026), que aparece na lista de fechamentos.",
    );
  });

  it("horas fora da cobrança citam cada motivo", () => {
    expect(
      nothingToCloseMessage({
        excluded: [
          { reason: "NO_RATE", count: 2, seconds: 2 * HOUR },
          { reason: "TICKET_NOT_CLOSED", count: 1, seconds: HOUR },
        ],
        alreadyBilledCount: 0,
      }),
    ).toBe(
      "Nada a fechar neste período: 3 registro(s) ficaram fora da cobrança: Sem valor/hora configurado (2); Chamado ainda não encerrado — cobra no mês do encerramento (1).",
    );
  });
});

describe("buildLineDrafts / summarizeLines", () => {
  const billable = priceTimeEntry(fact());
  const warranty = priceTimeEntry(
    fact({
      sourceType: "TICKET_TIME",
      ticket: {
        billingKind: "NON_BILLABLE_WARRANTY",
        hourlyRateCentsSnapshot: 20000,
      },
    }),
  );
  const unclassified = priceTimeEntry(
    fact({ regularSeconds: null, overtimeSeconds: null }),
  );

  it("faturável e não faturável viram linha; excluída e já faturada viram aviso", () => {
    const { lines, warnings } = buildLineDrafts(
      [
        item(billable),
        item(warranty, { sourceType: "TICKET_TIME", ticketId: "tk1" }),
        item(unclassified),
        item(billable, { claimedRunId: "run-antigo" }),
      ],
      [
        {
          sourceType: "BETA_MONITORING_FEE",
          projectPlanId: "p1",
          projectName: "Projeto",
          clientId: "c1",
          occurredAt: new Date("2026-09-20T12:00:00Z"),
          amountCents: 50000,
          claimedRunId: null,
        },
      ],
    );
    expect(lines).toHaveLength(3);
    expect(warnings.alreadyBilledCount).toBe(1);
    expect(warnings.excluded).toEqual([
      { reason: "UNCLASSIFIED", count: 1, seconds: 2 * HOUR },
    ]);
    const fee = lines.find((l) => l.sourceType === "BETA_MONITORING_FEE");
    expect(fee?.workedSeconds).toBeNull();
    expect(fee?.rateSource).toBe("FIXED_FEE");

    const totals = summarizeLines(lines);
    expect(totals).toEqual({
      projectSeconds: 2 * HOUR,
      ticketSeconds: 0,
      nonBillableSeconds: 2 * HOUR,
      projectAmountCents: 30000,
      ticketAmountCents: 0,
      fixedFeesAmountCents: 50000,
      totalAmountCents: 80000,
    });
  });

  it("recusa total que não cabe numa coluna Int", () => {
    expect(() =>
      summarizeLines([
        {
          sourceType: "PROJECT_TIME",
          workedSeconds: 1,
          amountCents: MAX_DB_INT,
          billable: true,
        },
        {
          sourceType: "PROJECT_TIME",
          workedSeconds: 1,
          amountCents: 1,
          billable: true,
        },
      ]),
    ).toThrow();
  });
});
