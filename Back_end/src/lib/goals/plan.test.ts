/**
 * Plano mensal (GOALS.2) — pura: metas originais, travas, redistribuição só
 * dos meses abertos e o `changes` da revisão. Instantes com offset: nada
 * depende do fuso do processo.
 */

import { describe, expect, it } from "vitest";
import {
  archivedRevisionChanges,
  buildInitialMonths,
  createdRevisionChanges,
  isMonthEnded,
  lockedMonths,
  monthsPendingClose,
  redistributeOpenMonths,
  targetChangedRevisionChanges,
  TOTAL_WEIGHT_BPS,
  uniformWeightBps,
  type GoalMonthState,
} from "./plan";

const TZ = "America/Sao_Paulo";
const sum = (values: readonly number[]) => values.reduce((a, b) => a + b, 0);

function months(
  targets: readonly number[],
  closed: readonly number[] = [],
): GoalMonthState[] {
  const weights = uniformWeightBps();
  return targets.map((target, index) => ({
    month: index + 1,
    weightBps: weights[index],
    target,
    closedAt: closed.includes(index + 1) ? new Date("2030-01-01") : null,
  }));
}

describe("distribuição inicial", () => {
  it("12 meses, Σ metas = anual e Σ pesos = 10000", () => {
    const plan = buildInitialMonths(30_000_007);
    expect(plan).toHaveLength(12);
    expect(plan.map((m) => m.month)).toEqual([
      1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12,
    ]);
    expect(sum(plan.map((m) => m.target))).toBe(30_000_007);
    expect(sum(plan.map((m) => m.weightBps))).toBe(TOTAL_WEIGHT_BPS);
  });

  it("uniforme em bps: 834 nos 4 primeiros meses, 833 nos demais", () => {
    expect(uniformWeightBps()).toEqual([
      834, 834, 834, 834, 833, 833, 833, 833, 833, 833, 833, 833,
    ]);
  });

  it("a meta uniforme vem de pesos iguais, não dos bps arredondados", () => {
    // 120.000 ÷ 12 = 10.000 exato; com os bps (834/833) daria 10.008/9.996.
    expect(buildInitialMonths(120_000).map((m) => m.target)).toEqual(
      Array(12).fill(10_000),
    );
  });

  it("meta zero: 12 meses zerados", () => {
    expect(buildInitialMonths(0).map((m) => m.target)).toEqual(
      Array(12).fill(0),
    );
  });

  it("distribuição manual ainda não existe (GOALS.9)", () => {
    expect(() => buildInitialMonths(100, "MANUAL")).toThrow(RangeError);
  });
});

describe("meses travados", () => {
  it("mês terminado no fuso da empresa — 01/04/2030 01:00 UTC ainda é março em São Paulo", () => {
    const now = new Date("2030-04-01T01:00:00Z");
    expect(isMonthEnded(2030, 2, now, TZ)).toBe(true);
    expect(isMonthEnded(2030, 3, now, TZ)).toBe(false);
    expect(isMonthEnded(2030, 3, now, "UTC")).toBe(true);
  });

  it("ano futuro: nada terminou; ano passado: tudo terminou", () => {
    const now = new Date("2030-06-15T12:00:00-03:00");
    expect(isMonthEnded(2031, 1, now, TZ)).toBe(false);
    expect(isMonthEnded(2029, 12, now, TZ)).toBe(true);
  });

  it("travado = fechado pelo job OU já terminado", () => {
    const now = new Date("2030-03-15T12:00:00-03:00");
    const state = months(Array(12).fill(100), [5]);
    expect(lockedMonths(2030, state, now, TZ)).toEqual([1, 2, 5]);
  });

  it("para o job futuro: terminados e ainda sem closedAt", () => {
    const now = new Date("2030-04-10T12:00:00-03:00");
    const state = months(Array(12).fill(100), [1]);
    expect(monthsPendingClose(2030, state, now, TZ)).toEqual([2, 3]);
  });
});

describe("redistribuição dos meses abertos", () => {
  it("sem trava: rateia a nova anual nos 12 meses, soma exata", () => {
    const outcome = redistributeOpenMonths({
      newAnnualTarget: 1_000_001,
      distribution: "UNIFORM",
      months: months(Array(12).fill(10_000)),
      locked: [],
    });
    if (!outcome.ok) throw new Error("esperava sucesso");
    expect(sum(outcome.targets)).toBe(1_000_001);
    expect(outcome.targets[0]).toBe(83_334);
    expect(outcome.targets[11]).toBe(83_333);
    expect(outcome.changes).toHaveLength(12);
  });

  it("meses travados ficam intocados; o restante vai só para os abertos", () => {
    const outcome = redistributeOpenMonths({
      newAnnualTarget: 150_000,
      distribution: "UNIFORM",
      months: months(Array(12).fill(10_000)),
      locked: [1, 2, 3],
    });
    if (!outcome.ok) throw new Error("esperava sucesso");
    expect(outcome.targets.slice(0, 3)).toEqual([10_000, 10_000, 10_000]);
    // 150.000 − 30.000 travados = 120.000 em 9 meses abertos.
    expect(outcome.targets.slice(3)).toEqual([
      13_334, 13_334, 13_334, 13_333, 13_333, 13_333, 13_333, 13_333, 13_333,
    ]);
    expect(sum(outcome.targets)).toBe(150_000);
    expect(outcome.lockedTotal).toBe(30_000);
    expect(outcome.lockedMonths).toEqual([1, 2, 3]);
    expect(outcome.changes.map((c) => c.month)).toEqual([
      4, 5, 6, 7, 8, 9, 10, 11, 12,
    ]);
  });

  it("nova anual abaixo da soma travada: recusa, nunca meta negativa", () => {
    expect(
      redistributeOpenMonths({
        newAnnualTarget: 29_999,
        distribution: "UNIFORM",
        months: months(Array(12).fill(10_000)),
        locked: [1, 2, 3],
      }),
    ).toEqual({
      ok: false,
      reason: "BELOW_LOCKED_TOTAL",
      lockedMonths: [1, 2, 3],
      lockedTotal: 30_000,
    });
  });

  it("igual à soma travada: os abertos ficam zerados", () => {
    const outcome = redistributeOpenMonths({
      newAnnualTarget: 30_000,
      distribution: "UNIFORM",
      months: months(Array(12).fill(10_000)),
      locked: [1, 2, 3],
    });
    if (!outcome.ok) throw new Error("esperava sucesso");
    expect(outcome.targets.slice(3)).toEqual(Array(9).fill(0));
  });

  it("todos travados: só a própria soma é aceita", () => {
    const all = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];
    expect(
      redistributeOpenMonths({
        newAnnualTarget: 130_000,
        distribution: "UNIFORM",
        months: months(Array(12).fill(10_000)),
        locked: all,
      }),
    ).toMatchObject({ ok: false, reason: "NO_OPEN_MONTHS" });
    const same = redistributeOpenMonths({
      newAnnualTarget: 120_000,
      distribution: "UNIFORM",
      months: months(Array(12).fill(10_000)),
      locked: all,
    });
    expect(same).toMatchObject({ ok: true, changes: [] });
  });

  it("manual (futuro): os abertos seguem os próprios pesos", () => {
    const state = months(Array(12).fill(0)).map((m) => ({
      ...m,
      weightBps: m.month === 12 ? 2_000 : m.month === 11 ? 1_000 : 700,
    }));
    const outcome = redistributeOpenMonths({
      newAnnualTarget: 3_000,
      distribution: "MANUAL",
      months: state,
      locked: [1, 2, 3, 4, 5, 6, 7, 8, 9],
    });
    if (!outcome.ok) throw new Error("esperava sucesso");
    // Abertos: out (700), nov (1000), dez (2000) — Σ 3700. Pisos 567/810/1621
    // (Σ 2998); as 2 unidades vão aos maiores restos: nov (3000) e dez (2300).
    expect(outcome.targets.slice(9)).toEqual([567, 811, 1_622]);
    expect(sum(outcome.targets)).toBe(3_000);
  });

  it("exige os 12 meses em ordem e meta inteira >= 0", () => {
    expect(() =>
      redistributeOpenMonths({
        newAnnualTarget: 10,
        distribution: "UNIFORM",
        months: months(Array(11).fill(1)),
        locked: [],
      }),
    ).toThrow(RangeError);
    expect(() =>
      redistributeOpenMonths({
        newAnnualTarget: -1,
        distribution: "UNIFORM",
        months: months(Array(12).fill(1)),
        locked: [],
      }),
    ).toThrow(RangeError);
  });
});

describe("changes da revisão — só campos conhecidos", () => {
  it("CREATED: ano, métrica, anual, distribuição e as 12 metas", () => {
    const plan = buildInitialMonths(120_000);
    const changes = createdRevisionChanges(
      {
        year: 2030,
        metric: "REVENUE_RECEIVED",
        annualTarget: 120_000,
        distribution: "UNIFORM",
      },
      plan,
    );
    expect(changes.fields).toEqual([
      { field: "year", from: null, to: 2030 },
      { field: "metric", from: null, to: "REVENUE_RECEIVED" },
      { field: "annualTarget", from: null, to: 120_000 },
      { field: "distribution", from: null, to: "UNIFORM" },
    ]);
    expect(changes.months).toHaveLength(12);
    expect(changes.months?.[0]).toEqual({ month: 1, from: null, to: 10_000 });
  });

  it("TARGET_CHANGED: antes/depois da anual, só os meses que mudaram e os travados", () => {
    const outcome = redistributeOpenMonths({
      newAnnualTarget: 120_010,
      distribution: "UNIFORM",
      months: months(Array(12).fill(10_000)),
      locked: [1, 2],
    });
    if (!outcome.ok) throw new Error("esperava sucesso");
    const changes = targetChangedRevisionChanges(120_000, 120_010, outcome);
    expect(changes.fields).toEqual([
      { field: "annualTarget", from: 120_000, to: 120_010 },
    ]);
    expect(changes.lockedMonths).toEqual([1, 2]);
    // 120.010 − 20.000 travados = 100.010 em 10 abertos: 10.001 cada.
    expect(changes.months).toEqual(
      [3, 4, 5, 6, 7, 8, 9, 10, 11, 12].map((month) => ({
        month,
        from: 10_000,
        to: 10_001,
      })),
    );
  });

  it("ARCHIVED: só a data do arquivamento", () => {
    expect(archivedRevisionChanges(new Date("2030-05-01T12:00:00Z"))).toEqual({
      fields: [
        { field: "archivedAt", from: null, to: "2030-05-01T12:00:00.000Z" },
      ],
    });
  });
});
