/**
 * Janelas de apuração (GOALS.3) — fuso explícito, nunca o do processo.
 * Instantes com offset ou `Z`.
 */

import { describe, expect, it } from "vitest";
import type { BusinessWindow } from "@backend/lib/tickets/business-calendar";
import { monthDayFacts, type GoalCalendar } from "./calendar";
import {
  goalPeriodWindows,
  isEmptyWindow,
  monthsWindow,
  monthWindow,
  openPreviousMonthRanges,
  startOfLocalDay,
} from "./periods";

const TZ = "America/Sao_Paulo";
const WINDOW: BusinessWindow = {
  businessDays: [1, 2, 3, 4, 5],
  businessStart: "08:00",
  businessEnd: "18:00",
  timezone: TZ,
};
const CALENDAR: GoalCalendar = { window: WINDOW, exceptions: [] };
const iso = (d: Date) => d.toISOString();

describe("startOfLocalDay / monthWindow", () => {
  it("meia-noite de São Paulo é 03:00 UTC", () => {
    expect(iso(startOfLocalDay("2030-03-01", TZ))).toBe(
      "2030-03-01T03:00:00.000Z",
    );
    expect(iso(startOfLocalDay("2030-03-01", "UTC"))).toBe(
      "2030-03-01T00:00:00.000Z",
    );
  });

  it("o mês vai da meia-noite local do dia 1 à do dia 1 seguinte", () => {
    const march = monthWindow(2030, 3, TZ);
    expect(iso(march.from)).toBe("2030-03-01T03:00:00.000Z");
    expect(iso(march.to)).toBe("2030-04-01T03:00:00.000Z");
    // 31/03 23:59 local está dentro; 01/04 00:00 local, fora.
    const last = new Date("2030-03-31T23:59:00-03:00");
    const first = new Date("2030-04-01T00:00:00-03:00");
    expect(last >= march.from && last < march.to).toBe(true);
    expect(first >= march.from && first < march.to).toBe(false);
  });

  it("dezembro vira o ano; faixa de meses é uma janela só", () => {
    expect(iso(monthWindow(2030, 12, TZ).to)).toBe("2031-01-01T03:00:00.000Z");
    const q1 = monthsWindow(2030, 1, 3, TZ);
    expect(iso(q1.from)).toBe("2030-01-01T03:00:00.000Z");
    expect(iso(q1.to)).toBe("2030-04-01T03:00:00.000Z");
  });
});

describe("goalPeriodWindows", () => {
  const facts = (now: string, month = 3) =>
    monthDayFacts({
      now: new Date(now),
      year: 2030,
      month,
      calendar: CALENDAR,
    });

  it("mês corrente: até o fim de hoje; antes de hoje; antes da segunda da semana", () => {
    // Sexta 15/03/2030: a semana começa na segunda 11/03.
    const w = goalPeriodWindows(facts("2030-03-15T12:00:00-03:00"), TZ);
    expect(iso(w.month.from)).toBe("2030-03-01T03:00:00.000Z");
    expect(iso(w.month.to)).toBe("2030-03-16T03:00:00.000Z");
    expect(iso(w.beforeToday.to)).toBe("2030-03-15T03:00:00.000Z");
    expect(iso(w.beforeWeek.to)).toBe("2030-03-11T03:00:00.000Z");
  });

  it("semana que começou no mês anterior: antes da semana é vazio", () => {
    // Domingo 03/03/2030: a segunda é 25/02, recortada para 01/03.
    const w = goalPeriodWindows(facts("2030-03-03T12:00:00-03:00"), TZ);
    expect(isEmptyWindow(w.beforeWeek)).toBe(true);
  });

  it("mês passado: tudo é o mês inteiro; mês futuro: tudo vazio", () => {
    const past = goalPeriodWindows(facts("2030-05-10T12:00:00-03:00"), TZ);
    expect(iso(past.month.to)).toBe("2030-04-01T03:00:00.000Z");
    expect(past.beforeToday).toEqual(past.month);
    expect(past.beforeWeek).toEqual(past.month);
    const future = goalPeriodWindows(facts("2030-01-10T12:00:00-03:00"), TZ);
    expect(isEmptyWindow(future.month)).toBe(true);
    expect(isEmptyWindow(future.beforeToday)).toBe(true);
  });

  it("21:30 de 31/03 em São Paulo (00:30 UTC de 01/04) ainda é março", () => {
    const w = goalPeriodWindows(facts("2030-04-01T00:30:00Z"), TZ);
    expect(iso(w.month.to)).toBe("2030-04-01T03:00:00.000Z");
    expect(iso(w.beforeToday.to)).toBe("2030-03-31T03:00:00.000Z");
  });
});

describe("openPreviousMonthRanges", () => {
  it("agrupa os meses abertos anteriores em faixas contíguas", () => {
    expect(openPreviousMonthRanges(1, new Set())).toEqual([]);
    expect(openPreviousMonthRanges(4, new Set())).toEqual([
      { fromMonth: 1, toMonth: 3 },
    ]);
    expect(openPreviousMonthRanges(7, new Set([1, 2, 4]))).toEqual([
      { fromMonth: 3, toMonth: 3 },
      { fromMonth: 5, toMonth: 6 },
    ]);
    expect(openPreviousMonthRanges(4, new Set([1, 2, 3]))).toEqual([]);
  });
});
