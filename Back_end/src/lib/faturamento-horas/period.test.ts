import { describe, expect, it } from "vitest";
import {
  MAX_PERIOD_DAYS,
  MONTHLY_INVOICE_DUE_DAYS,
  currentMonthPeriod,
  localDateAfter,
  previousMonthPeriod,
  resolveBillingPeriod,
} from "./period";

const SP = "America/Sao_Paulo";

describe("resolveBillingPeriod — fuso da empresa", () => {
  it("setembro em São Paulo vai de 01/09 03:00Z a 01/10 03:00Z (fim exclusivo)", () => {
    const p = resolveBillingPeriod("2026-09-01", "2026-09-30", SP);
    expect(p.periodStart.toISOString()).toBe("2026-09-01T03:00:00.000Z");
    expect(p.periodEnd.toISOString()).toBe("2026-10-01T03:00:00.000Z");
  });

  it("30/09 23:30 local pertence a setembro; 01/10 00:30 local, a outubro", () => {
    const set = resolveBillingPeriod("2026-09-01", "2026-09-30", SP);
    const lateSept = new Date("2026-10-01T02:30:00.000Z"); // 30/09 23:30 BRT
    const earlyOct = new Date("2026-10-01T03:30:00.000Z"); // 01/10 00:30 BRT
    const inRange = (d: Date) => d >= set.periodStart && d < set.periodEnd;
    expect(inRange(lateSept)).toBe(true);
    expect(inRange(earlyOct)).toBe(false);
  });

  it("vira o ano corretamente (dezembro)", () => {
    const p = resolveBillingPeriod("2026-12-01", "2026-12-31", SP);
    expect(p.periodEnd.toISOString()).toBe("2027-01-01T03:00:00.000Z");
  });

  it("recusa data inexistente, formato inválido e fim antes do início", () => {
    expect(() =>
      resolveBillingPeriod("2026-02-30", "2026-03-01", SP),
    ).toThrow();
    expect(() =>
      resolveBillingPeriod("01/09/2026", "2026-09-30", SP),
    ).toThrow();
    expect(() =>
      resolveBillingPeriod("2026-09-10", "2026-09-01", SP),
    ).toThrow();
  });

  it(`recusa período acima de ${MAX_PERIOD_DAYS} dias`, () => {
    expect(() =>
      resolveBillingPeriod("2025-01-01", "2026-06-01", SP),
    ).toThrow();
  });
});

describe("mês anterior / corrente", () => {
  it("em 01/10 00:10 local, o mês anterior é setembro inteiro", () => {
    const now = new Date("2026-10-01T03:10:00.000Z");
    const p = previousMonthPeriod(now, SP);
    expect(p.periodStartDate).toBe("2026-09-01");
    expect(p.periodEndDate).toBe("2026-09-30");
  });

  it("em 01/10 00:10 UTC (ainda 30/09 local) o mês anterior é agosto", () => {
    const now = new Date("2026-10-01T00:10:00.000Z");
    const p = previousMonthPeriod(now, SP);
    expect(p.periodStartDate).toBe("2026-08-01");
    expect(p.periodEndDate).toBe("2026-08-31");
  });

  it("janeiro → dezembro do ano anterior", () => {
    const p = previousMonthPeriod(new Date("2027-01-15T12:00:00.000Z"), SP);
    expect(p.periodStartDate).toBe("2026-12-01");
    expect(p.periodEndDate).toBe("2026-12-31");
  });

  it("mês corrente vai do dia 1 até hoje (local)", () => {
    const p = currentMonthPeriod(new Date("2026-09-29T15:00:00.000Z"), SP);
    expect(p.periodStartDate).toBe("2026-09-01");
    expect(p.periodEndDate).toBe("2026-09-29");
  });
});

describe("localDateAfter — vencimento do lançamento automático", () => {
  it(`em 01/10 local vence ${MONTHLY_INVOICE_DUE_DAYS} dias depois`, () => {
    const now = new Date("2026-10-01T09:00:00.000Z");
    expect(localDateAfter(now, SP, MONTHLY_INVOICE_DUE_DAYS)).toBe(
      "2026-10-11",
    );
  });

  it("conta a partir do dia LOCAL, não do UTC (00:10Z ainda é 30/09 em SP)", () => {
    const now = new Date("2026-10-01T00:10:00.000Z");
    expect(localDateAfter(now, SP, 10)).toBe("2026-10-10");
  });

  it("vira mês e ano pelo calendário", () => {
    expect(localDateAfter(new Date("2026-12-28T15:00:00.000Z"), SP, 10)).toBe(
      "2027-01-07",
    );
  });
});
