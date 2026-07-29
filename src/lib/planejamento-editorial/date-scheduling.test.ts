import { describe, expect, it } from "vitest";
import {
  computeAvailableDates,
  scheduleDates,
  type DateSchedulingRules,
} from "./date-scheduling";

const BASE_RULES: DateSchedulingRules = {
  preferredWeekdays: [],
  maxPerDay: 1,
  minIntervalPostsDays: 1,
  minIntervalReelsDays: 2,
  allowStoryWithPost: true,
  allowReelWithPost: true,
  preferredTimes: [],
};

describe("computeAvailableDates (cenário 9 — datas bloqueadas)", () => {
  it("exclui datas bloqueadas e reservadas do período", () => {
    const dates = computeAvailableDates({
      periodStart: "2026-06-01",
      periodEnd: "2026-06-05",
      blockedDates: ["2026-06-02"],
      reservedDates: ["2026-06-04"],
      allowWeekends: true,
      avoidedWeekdays: [],
    });
    expect(dates).toEqual(["2026-06-01", "2026-06-03", "2026-06-05"]);
  });

  it("exclui fins de semana quando allowWeekends é false", () => {
    // Junho/2026: dia 6 é sábado, dia 7 é domingo.
    const dates = computeAvailableDates({
      periodStart: "2026-06-05",
      periodEnd: "2026-06-08",
      blockedDates: [],
      reservedDates: [],
      allowWeekends: false,
      avoidedWeekdays: [],
    });
    expect(dates).toEqual(["2026-06-05", "2026-06-08"]);
  });

  it("exclui dias da semana marcados como evitados", () => {
    const dates = computeAvailableDates({
      periodStart: "2026-06-01",
      periodEnd: "2026-06-07",
      blockedDates: [],
      reservedDates: [],
      allowWeekends: true,
      avoidedWeekdays: [1], // segunda (2026-06-01 é segunda)
    });
    expect(dates).not.toContain("2026-06-01");
  });
});

describe("scheduleDates (cenários 10/11 — intervalo entre publicações, máximo por dia)", () => {
  it("respeita o intervalo mínimo entre Posts", () => {
    const dates = computeAvailableDates({
      periodStart: "2026-06-01",
      periodEnd: "2026-06-10",
      blockedDates: [],
      reservedDates: [],
      allowWeekends: true,
      avoidedWeekdays: [],
    });
    const result = scheduleDates(
      [
        { format: "POST_FEED" },
        { format: "POST_FEED" },
        { format: "POST_FEED" },
      ],
      dates,
      new Map(),
      { ...BASE_RULES, minIntervalPostsDays: 3 },
      false,
    );

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const [a, b, c] = result.slots;
    expect(dayDiff(a!.date, b!.date)).toBeGreaterThanOrEqual(3);
    expect(dayDiff(b!.date, c!.date)).toBeGreaterThanOrEqual(3);
  });

  it("nunca ultrapassa o máximo de publicações principais por dia", () => {
    const dates = computeAvailableDates({
      periodStart: "2026-06-01",
      periodEnd: "2026-06-03",
      blockedDates: [],
      reservedDates: [],
      allowWeekends: true,
      avoidedWeekdays: [],
    });
    const result = scheduleDates(
      [{ format: "POST_FEED" }, { format: "REELS" }, { format: "POST_FEED" }],
      dates,
      new Map(),
      {
        ...BASE_RULES,
        maxPerDay: 1,
        minIntervalPostsDays: 0,
        minIntervalReelsDays: 0,
      },
      false,
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const usedDates = result.slots.map((s) => s.date);
    expect(new Set(usedDates).size).toBe(usedDates.length); // um item principal por dia = todas as datas distintas
  });

  it("Story não entra em dia com Post quando allowStoryWithPost é falso", () => {
    const dates = computeAvailableDates({
      periodStart: "2026-06-01",
      periodEnd: "2026-06-02",
      blockedDates: [],
      reservedDates: [],
      allowWeekends: true,
      avoidedWeekdays: [],
    });
    const result = scheduleDates(
      [{ format: "POST_FEED" }, { format: "STORY" }],
      dates,
      new Map(),
      { ...BASE_RULES, allowStoryWithPost: false, maxPerDay: 5 },
      false,
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.slots[0]!.date).not.toBe(result.slots[1]!.date);
  });

  it("devolve conflito (ok:false) quando não há datas suficientes (cenário 12)", () => {
    const dates = computeAvailableDates({
      periodStart: "2026-06-01",
      periodEnd: "2026-06-02", // só 2 dias disponíveis
      blockedDates: [],
      reservedDates: [],
      allowWeekends: true,
      avoidedWeekdays: [],
    });
    const result = scheduleDates(
      [
        { format: "POST_FEED" },
        { format: "POST_FEED" },
        { format: "POST_FEED" },
      ], // precisa de 3
      dates,
      new Map(),
      BASE_RULES,
      false,
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.neededCount).toBe(3);
    expect(result.scheduledCount).toBeLessThan(3);
  });

  it("é determinístico — mesma entrada sempre produz a mesma saída", () => {
    const dates = computeAvailableDates({
      periodStart: "2026-06-01",
      periodEnd: "2026-06-20",
      blockedDates: [],
      reservedDates: [],
      allowWeekends: true,
      avoidedWeekdays: [],
    });
    const requests = [
      { format: "POST_FEED" as const },
      { format: "REELS" as const },
      { format: "STORY" as const },
    ];
    const first = scheduleDates(requests, dates, new Map(), BASE_RULES, true);
    const second = scheduleDates(requests, dates, new Map(), BASE_RULES, true);
    expect(first).toEqual(second);
  });

  it("distribuição uniforme espalha os itens ao longo do período em vez de agrupá-los no início", () => {
    const dates = computeAvailableDates({
      periodStart: "2026-06-01",
      periodEnd: "2026-06-30",
      blockedDates: [],
      reservedDates: [],
      allowWeekends: true,
      avoidedWeekdays: [],
    });
    const requests = Array.from({ length: 4 }, () => ({
      format: "POST_FEED" as const,
    }));
    const result = scheduleDates(
      requests,
      dates,
      new Map(),
      { ...BASE_RULES, minIntervalPostsDays: 0 },
      true,
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    // Com distribuição uniforme, o último item não deveria ficar espremido no começo do mês.
    expect(result.slots.at(-1)!.date >= "2026-06-20").toBe(true);
  });
});

function dayDiff(a: string, b: string): number {
  return Math.round(
    (new Date(`${b}T00:00:00`).getTime() -
      new Date(`${a}T00:00:00`).getTime()) /
      (24 * 60 * 60 * 1000),
  );
}
