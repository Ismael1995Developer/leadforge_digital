import { describe, expect, it } from "vitest";
import {
  billingRunTable,
  hoursOf,
  reaisOf,
  reportTable,
  toCsv,
} from "./export";
import type { HourlyReport } from "./reports";
import type { BillingRunDetailDTO } from "./types";

const run: BillingRunDetailDTO = {
  id: "run1",
  clientId: "c1",
  clientName: "Cliente A",
  periodStartDate: "2026-09-01",
  periodEndDate: "2026-09-30",
  timezone: "America/Sao_Paulo",
  status: "FINALIZED",
  origin: "MANUAL",
  invoiceId: null,
  createdById: null,
  createdAt: "2026-10-01T10:00:00.000Z",
  finalizedAt: "2026-10-01T10:05:00.000Z",
  invoicedAt: null,
  cancelledAt: null,
  cancelReason: null,
  lineCount: 1,
  projectSeconds: 5400,
  ticketSeconds: 0,
  nonBillableSeconds: 0,
  projectAmountCents: 22500,
  ticketAmountCents: 0,
  fixedFeesAmountCents: 0,
  totalAmountCents: 22500,
  lines: [
    {
      id: "l1",
      sourceType: "PROJECT_TIME",
      sourceId: "e1",
      projectPlanId: "p1",
      ticketId: null,
      taskId: "t1",
      performedById: "u1",
      performerName: "Ana",
      description: '=HYPERLINK("http://x";"clique"); tarefa',
      workedSeconds: 5400,
      hourlyRateCents: 15000,
      rateSource: "CLIENT",
      quantity: 1,
      amountCents: 22500,
      billable: true,
      nonBillableReason: null,
      sourceOccurredAt: "2026-09-10T12:00:00.000Z",
      released: false,
    },
  ],
};

describe("exportação", () => {
  it("horas decimais e reais a partir de segundos/centavos", () => {
    expect(hoursOf(5400)).toBe(1.5);
    expect(reaisOf(22500)).toBe(225);
  });

  it("neutraliza fórmula e escapa ';' e aspas no CSV", () => {
    const csv = toCsv(billingRunTable(run));
    expect(csv.startsWith("\uFEFF")).toBe(true);
    expect(csv).toContain(`"'=HYPERLINK(""http://x"";""clique""); tarefa"`);
    expect(csv).not.toMatch(/;=HYPERLINK/);
    expect(csv).toContain("1,5");
    expect(csv).toContain("225");
  });

  it("o fechamento exportado só contém as linhas do próprio fechamento", () => {
    const table = billingRunTable(run);
    const dataRows = table.slice(1).filter((r) => r.length === 10);
    expect(dataRows).toHaveLength(run.lines.length);
  });

  it("data da linha é o dia no fuso do fechamento, não o dia UTC", () => {
    const lateNight: BillingRunDetailDTO = {
      ...run,
      lines: [
        { ...run.lines[0], sourceOccurredAt: "2026-10-01T01:00:00.000Z" },
      ],
    };
    const dataRows = billingRunTable(lateNight)
      .slice(1)
      .filter((r) => r.length === 10);
    expect(dataRows[0][0]).toBe("2026-09-30");
  });
});

describe("exportação — Fora da cobrança", () => {
  it("uma linha por origem e motivo, com o texto do motivo e fórmula neutralizada", () => {
    const report = {
      excludedItems: [
        {
          kind: "TICKET",
          id: "tk1",
          label: "=CMD() #101",
          clientName: "Cliente A",
          reason: "TICKET_NOT_CLOSED",
          seconds: 5400,
          count: 2,
        },
        {
          kind: "PROJECT",
          id: "pp1",
          label: "Site novo",
          clientName: null,
          reason: "BILLING_MODEL_UNSET",
          seconds: 3600,
          count: 1,
        },
      ],
    } as unknown as HourlyReport;
    const table = reportTable(report, "fora");
    expect(table[0]).toEqual([
      "Origem",
      "Item",
      "Cliente",
      "Motivo",
      "Horas (h)",
      "Lançamentos",
    ]);
    expect(table[1]?.[0]).toBe("Chamado");
    expect(String(table[1]?.[1])).not.toMatch(/^=/);
    expect(table[1]?.[3]).toMatch(/Chamado ainda não encerrado/);
    expect(table[1]?.slice(4)).toEqual([1.5, 2]);
    expect(table[2]?.slice(0, 4)).toEqual([
      "Projeto",
      "Site novo",
      "",
      "Projeto sem modalidade de cobrança definida",
    ]);
  });
});
