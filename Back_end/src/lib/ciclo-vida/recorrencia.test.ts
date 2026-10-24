import { describe, expect, it } from "vitest";
import {
  cadenceForPricePeriod,
  dueKey,
  isInGenerationWindow,
  nominalDueDate,
  periodIndexOf,
  planNextOccurrence,
  recurringInvoiceDescription,
} from "./recorrencia";

const day = (key: string) => new Date(`${key}T00:00:00.000Z`);
const keys = (anchor: string, cadence: "MONTHLY" | "YEARLY", n: number) =>
  Array.from({ length: n }, (_, k) =>
    dueKey(nominalDueDate(day(anchor), cadence, k)),
  );

describe("cadenceForPricePeriod", () => {
  it("mapeia o período do pacote; ONE_TIME e desconhecido não têm série", () => {
    expect(cadenceForPricePeriod("MONTHLY")).toBe("MONTHLY");
    expect(cadenceForPricePeriod("YEARLY")).toBe("YEARLY");
    expect(cadenceForPricePeriod("ONE_TIME")).toBeNull();
    expect(cadenceForPricePeriod(null)).toBeNull();
    expect(cadenceForPricePeriod(undefined)).toBeNull();
  });
});

describe("nominalDueDate — sempre pela âncora, sem deriva", () => {
  it("31/01 → 28/02 → 31/03 → 30/04 → 31/05", () => {
    expect(keys("2027-01-31", "MONTHLY", 5)).toEqual([
      "2027-01-31",
      "2027-02-28",
      "2027-03-31",
      "2027-04-30",
      "2027-05-31",
    ]);
  });

  it("ano bissexto: 31/01/2028 → 29/02/2028", () => {
    expect(keys("2028-01-31", "MONTHLY", 3)).toEqual([
      "2028-01-31",
      "2028-02-29",
      "2028-03-31",
    ]);
  });

  it("anual a partir de 29/02: 28/02 nos anos comuns, 29/02 de volta no bissexto", () => {
    expect(keys("2024-02-29", "YEARLY", 5)).toEqual([
      "2024-02-29",
      "2025-02-28",
      "2026-02-28",
      "2027-02-28",
      "2028-02-29",
    ]);
  });

  it("atravessa o ano sem pular dezembro", () => {
    expect(keys("2026-11-15", "MONTHLY", 3)).toEqual([
      "2026-11-15",
      "2026-12-15",
      "2027-01-15",
    ]);
  });
});

describe("periodIndexOf", () => {
  const anchor = day("2027-01-31");
  it("acha o período do vencimento, inclusive o deslocado", () => {
    expect(periodIndexOf(anchor, "MONTHLY", day("2027-01-31"))).toBe(0);
    expect(periodIndexOf(anchor, "MONTHLY", day("2027-02-28"))).toBe(1);
    // Vencimento deslocado (hoje + 3) entre fev/28 e mar/31: continua o período 1.
    expect(periodIndexOf(anchor, "MONTHLY", day("2027-03-02"))).toBe(1);
    expect(periodIndexOf(anchor, "MONTHLY", day("2027-03-31"))).toBe(2);
  });
});

describe("planNextOccurrence", () => {
  const anchor = day("2026-10-23");

  it("fluxo normal: o período seguinte, pela âncora, a 7 dias do vencimento", () => {
    const plan = planNextOccurrence({
      anchor,
      cadence: "MONTHLY",
      latestDueDate: anchor,
      todayKey: "2026-11-10",
    });
    expect(plan).toMatchObject({
      index: 1,
      shifted: false,
      opensOn: "2026-11-16",
    });
    expect(dueKey(plan.dueDate)).toBe("2026-11-23");
    expect(isInGenerationWindow(plan, "2026-11-15")).toBe(false);
    expect(isInGenerationWindow(plan, "2026-11-16")).toBe(true);
    expect(isInGenerationWindow(plan, "2026-11-23")).toBe(true);
  });

  it("anual: +12 meses da âncora", () => {
    const plan = planNextOccurrence({
      anchor,
      cadence: "YEARLY",
      latestDueDate: anchor,
      todayKey: "2027-10-01",
    });
    expect(dueKey(plan.dueDate)).toBe("2027-10-23");
    expect(plan.opensOn).toBe("2027-10-16");
  });

  it("suspensão: períodos que ficaram para trás são pulados, nunca cobrados", () => {
    // Última fatura = nov/23 (paga só em janeiro); dez/23 já passou.
    const plan = planNextOccurrence({
      anchor,
      cadence: "MONTHLY",
      latestDueDate: day("2026-11-23"),
      todayKey: "2027-01-10",
    });
    expect(plan.index).toBe(3);
    expect(dueKey(plan.dueDate)).toBe("2027-01-23");
    expect(plan.shifted).toBe(false);
  });

  it("a menos de 3 dias: só esta fatura vence em hoje + 3; a âncora não muda", () => {
    const plan = planNextOccurrence({
      anchor,
      cadence: "MONTHLY",
      latestDueDate: day("2026-11-23"),
      todayKey: "2027-01-21",
    });
    expect(dueKey(plan.nominalDueDate)).toBe("2027-01-23");
    expect(dueKey(plan.dueDate)).toBe("2027-01-24");
    expect(plan.shifted).toBe(true);

    // Depois de paga a deslocada, a seguinte volta ao calendário da âncora.
    const after = planNextOccurrence({
      anchor,
      cadence: "MONTHLY",
      latestDueDate: plan.dueDate,
      todayKey: "2027-01-25",
    });
    expect(dueKey(after.dueDate)).toBe("2027-02-23");
    expect(after.shifted).toBe(false);
  });

  it("vence hoje: também desloca (nunca nasce vencida)", () => {
    const plan = planNextOccurrence({
      anchor,
      cadence: "MONTHLY",
      latestDueDate: day("2026-11-23"),
      todayKey: "2026-12-23",
    });
    expect(dueKey(plan.nominalDueDate)).toBe("2026-12-23");
    expect(dueKey(plan.dueDate)).toBe("2026-12-26");
    expect(plan.shifted).toBe(true);
  });

  it("não deriva depois de meses curtos (âncora 31/01)", () => {
    const a = day("2027-01-31");
    const feb = planNextOccurrence({
      anchor: a,
      cadence: "MONTHLY",
      latestDueDate: a,
      todayKey: "2027-02-20",
    });
    expect(dueKey(feb.dueDate)).toBe("2027-02-28");
    const mar = planNextOccurrence({
      anchor: a,
      cadence: "MONTHLY",
      latestDueDate: feb.dueDate,
      todayKey: "2027-03-20",
    });
    expect(dueKey(mar.dueDate)).toBe("2027-03-31");
  });
});

describe("recurringInvoiceDescription", () => {
  it("troca o rótulo da 1ª mensalidade pela competência", () => {
    expect(
      recurringInvoiceDescription(
        "LeadForge Growth — 1ª mensalidade",
        "MONTHLY",
        day("2026-11-23"),
      ),
    ).toBe("LeadForge Growth — mensalidade 11/2026");
    expect(
      recurringInvoiceDescription(
        "LeadForge Growth — mensalidade 11/2026",
        "MONTHLY",
        day("2026-12-23"),
      ),
    ).toBe("LeadForge Growth — mensalidade 12/2026");
    expect(
      recurringInvoiceDescription(
        "Plano — 1ª mensalidade",
        "YEARLY",
        day("2027-10-23"),
      ),
    ).toBe("Plano — anuidade 2027");
  });
});
