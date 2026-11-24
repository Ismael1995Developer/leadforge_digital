import { describe, expect, it } from "vitest";
import {
  consecutiveMonths,
  milestonesIn,
  newlyReached,
  paidRenewals,
  type PaidCharge,
} from "./milestones";

const D = (s: string) => new Date(`${s}T12:00:00Z`);

/** Cobrança mensal do mês `m` de 2027 (período dia 10 a dia 10). */
function monthly(
  m: number,
  over: { late?: boolean; id?: string; gap?: number } = {},
): PaidCharge {
  const start = new Date(Date.UTC(2027, m - 1, 10, 12));
  const end = new Date(Date.UTC(2027, m, 10, 12));
  const due = new Date(start.getTime() - 3 * 86_400_000);
  return {
    id: over.id ?? `c${m}`,
    periodStart: start,
    periodEnd: end,
    dueAt: due,
    paidAt: over.late ? new Date(due.getTime() + 2 * 86_400_000) : due,
    billingCycle: "monthly",
  };
}

describe("meses pagos em dia, seguidos", () => {
  it("conta os meses seguidos até a cobrança mais recente", () => {
    expect(consecutiveMonths([monthly(1), monthly(2), monthly(3)])).toBe(3);
    expect(consecutiveMonths([monthly(1)])).toBe(1);
    expect(consecutiveMonths([])).toBe(0);
  });

  it("pagamento atrasado quebra a sequência (o mês atrasado não conta)", () => {
    expect(
      consecutiveMonths([monthly(1), monthly(2, { late: true }), monthly(3)]),
    ).toBe(1);
    expect(
      consecutiveMonths([monthly(1), monthly(2), monthly(3, { late: true })]),
    ).toBe(0);
  });

  it("um buraco entre períodos quebra a sequência", () => {
    expect(consecutiveMonths([monthly(1), monthly(2), monthly(5)])).toBe(1);
  });

  it("a ordem de entrada não importa e o plano anual vale 12 meses", () => {
    expect(consecutiveMonths([monthly(3), monthly(1), monthly(2)])).toBe(3);
    const yearly: PaidCharge = {
      ...monthly(1),
      periodEnd: D("2028-01-10"),
      billingCycle: "yearly",
    };
    expect(consecutiveMonths([yearly])).toBe(12);
  });
});

describe("renovações pagas e marcos", () => {
  it("renovação = toda cobrança paga depois da primeira", () => {
    expect(paidRenewals([])).toBe(0);
    expect(paidRenewals([monthly(1)])).toBe(0);
    expect(paidRenewals([monthly(1), monthly(2), monthly(3)])).toBe(2);
  });

  it("um marco a cada N", () => {
    expect(milestonesIn(5, 6)).toBe(0);
    expect(milestonesIn(6, 6)).toBe(1);
    expect(milestonesIn(13, 6)).toBe(2);
    expect(milestonesIn(5, 0)).toBe(0);
  });

  const all = [1, 2, 3, 4, 5, 6].map((m) => monthly(m));

  it("só a cobrança que FECHA o marco o recebe", () => {
    const base = { type: "CONSECUTIVE_MONTHS" as const, value: 6, max: 5 };
    expect(newlyReached({ ...base, all, currentChargeId: "c6" })).toEqual([1]);
    // A cobrança do mês 5 não fechou nada.
    expect(
      newlyReached({ ...base, all: all.slice(0, 5), currentChargeId: "c5" }),
    ).toEqual([]);
    // Repetir o evento da mesma cobrança dá o mesmo resultado (idempotente).
    expect(newlyReached({ ...base, all, currentChargeId: "c6" })).toEqual([1]);
  });

  it("não é retroativo: histórico anterior ao programa não vira prêmio", () => {
    const twelve = Array.from({ length: 12 }, (_, i) => monthly(i + 1));
    const base = { type: "CONSECUTIVE_MONTHS" as const, value: 6, max: 5 };
    // No 12º mês, o marco 2 fecha agora; o marco 1 foi do 6º mês (já passou).
    expect(
      newlyReached({ ...base, all: twelve, currentChargeId: "c12" }),
    ).toEqual([2]);
  });

  it("respeita o máximo por organização e as renovações pagas", () => {
    const twelve = Array.from({ length: 12 }, (_, i) => monthly(i + 1));
    expect(
      newlyReached({
        type: "CONSECUTIVE_MONTHS",
        value: 6,
        max: 1,
        all: twelve,
        currentChargeId: "c12",
      }),
    ).toEqual([]);
    expect(
      newlyReached({
        type: "PAID_RENEWALS",
        value: 2,
        max: 3,
        all: [monthly(1), monthly(2), monthly(3)],
        currentChargeId: "c3",
      }),
    ).toEqual([1]);
  });
});
