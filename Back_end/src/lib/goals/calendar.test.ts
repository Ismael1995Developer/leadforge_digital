/**
 * Dias de período de meta (GOALS.1) — calendário da EMPRESA, fuso explícito.
 *
 * Instantes escritos com offset (`-03:00`) ou em UTC (`Z`): o resultado não
 * pode depender do fuso do processo — o container roda em UTC e a operação em
 * America/Sao_Paulo.
 *
 * Outubro/2026 (seg–sex, fuso de São Paulo): começa numa quinta; o dia 12 é
 * Nossa Senhora Aparecida → 21 dias úteis (2 + 5 + 4 + 5 + 5).
 */

import { describe, expect, it } from "vitest";
import type { BusinessWindow } from "@backend/lib/tickets/business-calendar";
import {
  monthDayFacts,
  monthKeys,
  yearPosition,
  type GoalCalendar,
} from "./calendar";
import { monthlyGoalProgress, weeklyGoalProgress } from "./engine";

const WINDOW: BusinessWindow = {
  businessDays: [1, 2, 3, 4, 5],
  businessStart: "08:00",
  businessEnd: "18:00",
  timezone: "America/Sao_Paulo",
};
const CALENDAR: GoalCalendar = { window: WINDOW, exceptions: [] };

function october(now: string, calendar: GoalCalendar = CALENDAR) {
  return monthDayFacts({ now: new Date(now), year: 2026, month: 10, calendar });
}

describe("monthKeys", () => {
  it("primeiro e último dia do mês, inclusive fevereiro bissexto", () => {
    expect(monthKeys(2026, 10)).toEqual({
      startKey: "2026-10-01",
      endKey: "2026-10-31",
    });
    expect(monthKeys(2028, 2).endKey).toBe("2028-02-29");
    expect(() => monthKeys(2026, 13)).toThrow(RangeError);
  });
});

describe("monthDayFacts — mês corrente", () => {
  it("sexta 23/10: 21 dias úteis, 16 decorridos com hoje, 6 restantes com hoje", () => {
    const facts = october("2026-10-23T15:00:00-03:00");
    expect(facts).toMatchObject({
      todayKey: "2026-10-23",
      totalDays: 21,
      elapsedDays: 16,
      remainingDaysIncludingToday: 6,
      todayIsCountedDay: true,
      nextCountedDayKey: "2026-10-23",
      periodEnded: false,
      periodStarted: true,
    });
    expect(facts.week).toEqual({
      startKey: "2026-10-19",
      endKey: "2026-10-25",
      totalDays: 5,
      elapsedDays: 5,
      remainingDaysIncludingToday: 1,
      monthRemainingDaysAtWeekStart: 10,
    });
  });

  it("(7) feriado: novembro/2026 tem 19 dias úteis (Finados e Consciência Negra fora)", () => {
    const facts = monthDayFacts({
      now: new Date("2026-11-03T10:00:00-03:00"),
      year: 2026,
      month: 11,
      calendar: CALENDAR,
    });
    expect(facts.totalDays).toBe(19);
    expect(facts.elapsedDays).toBe(1); // 02/11 é Finados: 03/11 é o 1º dia útil
  });

  it("(8) OPEN conta o sábado e (9) CLOSED tira o dia de semana", () => {
    const facts = monthDayFacts({
      now: new Date("2026-11-03T10:00:00-03:00"),
      year: 2026,
      month: 11,
      calendar: {
        window: WINDOW,
        exceptions: [
          { date: "2026-11-07", kind: "OPEN" },
          { date: "2026-11-24", kind: "CLOSED" },
          { date: "2026-11-25", kind: "CLOSED" },
        ],
      },
    });
    expect(facts.totalDays).toBe(18); // 19 + 1 (OPEN) − 2 (CLOSED)
  });

  it("(10) Sexta-feira Santa: abril/2026 tem 20 dias úteis (03/04 e 21/04 fora)", () => {
    const facts = monthDayFacts({
      now: new Date("2026-04-03T10:00:00-03:00"),
      year: 2026,
      month: 4,
      calendar: CALENDAR,
    });
    expect(facts.totalDays).toBe(20);
    expect(facts.todayIsCountedDay).toBe(false);
    expect(facts.nextCountedDayKey).toBe("2026-04-06");
  });

  it("(11) sábado 24/10: hoje não conta; o ritmo começa na segunda 26", () => {
    const facts = october("2026-10-24T12:00:00-03:00");
    expect(facts).toMatchObject({
      todayIsCountedDay: false,
      elapsedDays: 16,
      remainingDaysIncludingToday: 5,
      nextCountedDayKey: "2026-10-26",
    });
    const progress = monthlyGoalProgress({
      targetOriginal: 2_000_000,
      targetRequired: 2_000_000,
      realized: 1_400_000,
      realizedBeforeToday: 1_400_000,
      days: facts,
    });
    expect(progress.requiredPerDay).toMatchObject({
      state: "FROM_NEXT_COUNTED_DAY",
      perDay: 120_000,
      nextCountedDayKey: "2026-10-26",
    });
    expect(progress.today.state).toBe("NOT_A_COUNTED_DAY");
  });

  it("(12) sábado 31/10: nenhum dia útil sobra, mas o mês ainda não acabou", () => {
    const facts = october("2026-10-31T12:00:00-03:00");
    expect(facts).toMatchObject({
      elapsedDays: 21,
      remainingDaysIncludingToday: 0,
      nextCountedDayKey: null,
      periodEnded: false,
    });
    const progress = monthlyGoalProgress({
      targetOriginal: 2_000_000,
      targetRequired: 2_000_000,
      realized: 1_900_000,
      realizedBeforeToday: 1_900_000,
      days: facts,
    });
    expect(progress.requiredPerDay).toEqual({
      state: "NO_DAYS_LEFT",
      remaining: 100_000,
    });
  });

  it("(6) semana que cruza para o mês seguinte: 26/10–01/11 vira 26–31/10", () => {
    const facts = october("2026-10-29T10:00:00-03:00");
    expect(facts.week).toEqual({
      startKey: "2026-10-26",
      endKey: "2026-10-31",
      totalDays: 5,
      elapsedDays: 4,
      remainingDaysIncludingToday: 2,
      monthRemainingDaysAtWeekStart: 5,
    });
    if (!facts.week) throw new Error("semana do mês corrente ausente");
    const week = weeklyGoalProgress({
      targetRequired: 2_000_000,
      realizedBeforeWeek: 1_400_000,
      realized: 1_600_000,
      week: facts.week,
    });
    expect(week.target).toBe(600_000);
  });

  it("(6) semana que vem do mês anterior: 30/11–06/12 vira 01–06/12; o dia 30/11 não entra", () => {
    const facts = monthDayFacts({
      now: new Date("2026-12-01T10:00:00-03:00"),
      year: 2026,
      month: 12,
      calendar: CALENDAR,
    });
    expect(facts.week).toMatchObject({
      startKey: "2026-12-01",
      endKey: "2026-12-06",
      totalDays: 4,
      elapsedDays: 1,
    });
  });

  it("dias corridos (CALENDAR): o mês inteiro conta, inclusive fim de semana e feriado", () => {
    const facts = monthDayFacts({
      now: new Date("2026-10-23T15:00:00-03:00"),
      year: 2026,
      month: 10,
      calendar: CALENDAR,
      dayMode: "CALENDAR",
    });
    expect(facts.totalDays).toBe(31);
    expect(facts.elapsedDays).toBe(23);
    expect(facts.remainingDaysIncludingToday).toBe(9);
  });
});

describe("monthDayFacts — fuso da empresa, nunca o do processo", () => {
  it("01/11 01:30 UTC ainda é 31/10 em São Paulo: outubro não terminou", () => {
    const facts = october("2026-11-01T01:30:00Z");
    expect(facts.todayKey).toBe("2026-10-31");
    expect(facts.periodEnded).toBe(false);
  });

  it("o mesmo instante numa empresa em UTC já é novembro: outubro terminou", () => {
    const facts = october("2026-11-01T01:30:00Z", {
      window: { ...WINDOW, timezone: "UTC" },
      exceptions: [],
    });
    expect(facts.todayKey).toBe("2026-11-01");
    expect(facts.periodEnded).toBe(true);
  });
});

describe("monthDayFacts — mês passado e futuro", () => {
  it("mês passado: tudo decorrido, período encerrado, sem semana", () => {
    const facts = monthDayFacts({
      now: new Date("2026-11-10T10:00:00-03:00"),
      year: 2026,
      month: 10,
      calendar: CALENDAR,
    });
    expect(facts).toMatchObject({
      totalDays: 21,
      elapsedDays: 21,
      remainingDaysIncludingToday: 0,
      periodEnded: true,
      week: null,
    });
  });

  it("mês futuro: nada decorrido; o próximo dia útil é o primeiro do mês", () => {
    const facts = monthDayFacts({
      now: new Date("2026-10-23T10:00:00-03:00"),
      year: 2026,
      month: 11,
      calendar: CALENDAR,
    });
    expect(facts).toMatchObject({
      elapsedDays: 0,
      remainingDaysIncludingToday: 19,
      periodStarted: false,
      nextCountedDayKey: "2026-11-03",
      week: null,
    });
  });
});

describe("yearPosition", () => {
  it("(24) ano em andamento, encerrado e ainda não iniciado, no fuso dado", () => {
    const now = new Date("2026-10-23T10:00:00-03:00");
    expect(yearPosition(now, 2026, "America/Sao_Paulo")).toEqual({
      state: "IN_PROGRESS",
      currentMonth: 10,
    });
    expect(yearPosition(now, 2025, "America/Sao_Paulo")).toEqual({
      state: "ENDED",
      currentMonth: null,
    });
    expect(yearPosition(now, 2027, "America/Sao_Paulo").state).toBe(
      "NOT_STARTED",
    );
  });

  it("virada do ano no fuso: 01/01/2027 01:00 UTC ainda é 2026 em São Paulo", () => {
    const now = new Date("2027-01-01T01:00:00Z");
    expect(yearPosition(now, 2026, "America/Sao_Paulo")).toEqual({
      state: "IN_PROGRESS",
      currentMonth: 12,
    });
    expect(yearPosition(now, 2026, "UTC").state).toBe("ENDED");
  });
});
