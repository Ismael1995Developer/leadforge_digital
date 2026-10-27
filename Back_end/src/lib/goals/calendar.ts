/**
 * Dias de um período de meta (mês, semana recortada ao mês, ano) — PURO.
 *
 * Não cria calendário: conta dias com o motor da empresa
 * (`lib/tickets/business-calendar.ts` — `CompanyInfo.businessDays`, feriados
 * nacionais com Sexta-feira Santa, exceções OPEN/CLOSED), que quem chama lê
 * por `getTicketCalendar()`. "Que dia é hoje" sai de `dayKeyInZone` no fuso
 * da JANELA (`window.timezone`, o de `CompanyInfo`) — nunca no fuso do
 * processo ou do container, que roda em UTC.
 *
 * O resultado alimenta `./engine.ts` (`PeriodDays`, `WeekDays`).
 */

import {
  businessDayKeysBetween,
  shiftDateKey,
  weekdayOfDateKey,
  type BusinessWindow,
  type CalendarException,
} from "@backend/lib/tickets/business-calendar";
import { dayKeyInZone, zonedDate } from "@backend/lib/usuarios/classify-hours";
import { MONTHS_IN_YEAR, type PeriodDays, type WeekDays } from "./engine";

/** Calendário da empresa, no formato de `getTicketCalendar()`. */
export interface GoalCalendar {
  window: BusinessWindow;
  exceptions: readonly CalendarException[];
}

/**
 * `BUSINESS`: só dias úteis da empresa (padrão). `CALENDAR`: todo dia corrido
 * — para métrica que acontece no fim de semana (ex.: lead do site).
 */
export type GoalDayMode = "BUSINESS" | "CALENDAR";

export interface WeekFacts extends WeekDays {
  /** Segunda da semana, ou o dia 1 se a semana começou no mês anterior. */
  startKey: string;
  /** Domingo da semana, ou o último dia do mês se ela termina no seguinte. */
  endKey: string;
}

export interface MonthDayFacts extends PeriodDays {
  year: number;
  month: number;
  timezone: string;
  monthStartKey: string;
  monthEndKey: string;
  /** "Hoje" no fuso da empresa. */
  todayKey: string;
  periodStarted: boolean;
  /** Semana de hoje recortada ao mês; `null` fora do mês corrente. */
  week: WeekFacts | null;
}

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

function assertYearMonth(year: number, month: number): void {
  if (!Number.isInteger(year) || year < 1970 || year > 9999) {
    throw new RangeError(`Ano inválido: ${year}`);
  }
  if (!Number.isInteger(month) || month < 1 || month > MONTHS_IN_YEAR) {
    throw new RangeError(`Mês inválido: ${month} (use 1 a 12).`);
  }
}

/** Primeiro e último dia ("AAAA-MM-DD") do mês — calendário puro. */
export function monthKeys(
  year: number,
  month: number,
): { startKey: string; endKey: string } {
  assertYearMonth(year, month);
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return {
    startKey: `${year}-${pad2(month)}-01`,
    endKey: `${year}-${pad2(month)}-${pad2(lastDay)}`,
  };
}

function countedDayKeys(
  fromKey: string,
  toKey: string,
  calendar: GoalCalendar,
  mode: GoalDayMode,
): string[] {
  if (mode === "BUSINESS") {
    return businessDayKeysBetween(
      fromKey,
      toKey,
      calendar.window,
      calendar.exceptions,
    );
  }
  const keys: string[] = [];
  for (let key = fromKey; key <= toKey; key = shiftDateKey(key, 1)) {
    keys.push(key);
  }
  return keys;
}

/**
 * Dias do mês `year`/`month` vistos de `now`: totais, decorridos (hoje
 * incluso se contável), restantes (hoje incluso se contável), próximo dia
 * contável e a semana de hoje recortada ao mês. Mês passado: tudo decorrido,
 * `periodEnded`. Mês futuro: nada decorrido.
 */
export function monthDayFacts(input: {
  now: Date;
  year: number;
  month: number;
  calendar: GoalCalendar;
  dayMode?: GoalDayMode;
}): MonthDayFacts {
  const mode = input.dayMode ?? "BUSINESS";
  const timezone = input.calendar.window.timezone;
  const { startKey, endKey } = monthKeys(input.year, input.month);
  const todayKey = dayKeyInZone(input.now, timezone);
  const keys = countedDayKeys(startKey, endKey, input.calendar, mode);
  const common = {
    year: input.year,
    month: input.month,
    timezone,
    monthStartKey: startKey,
    monthEndKey: endKey,
    todayKey,
    totalDays: keys.length,
  };

  if (todayKey < startKey) {
    return {
      ...common,
      elapsedDays: 0,
      remainingDaysIncludingToday: keys.length,
      todayIsCountedDay: false,
      nextCountedDayKey: keys[0] ?? null,
      periodEnded: false,
      periodStarted: false,
      week: null,
    };
  }
  if (todayKey > endKey) {
    return {
      ...common,
      elapsedDays: keys.length,
      remainingDaysIncludingToday: 0,
      todayIsCountedDay: false,
      nextCountedDayKey: null,
      periodEnded: true,
      periodStarted: true,
      week: null,
    };
  }

  const todayIsCountedDay = keys.includes(todayKey);
  const weekMonday = shiftDateKey(
    todayKey,
    -((weekdayOfDateKey(todayKey) + 6) % 7),
  );
  const weekStartKey = weekMonday < startKey ? startKey : weekMonday;
  const weekSunday = shiftDateKey(weekMonday, 6);
  const weekEndKey = weekSunday > endKey ? endKey : weekSunday;
  const weekKeys = keys.filter((k) => k >= weekStartKey && k <= weekEndKey);

  return {
    ...common,
    elapsedDays: keys.filter((k) => k <= todayKey).length,
    remainingDaysIncludingToday: keys.filter((k) => k >= todayKey).length,
    todayIsCountedDay,
    nextCountedDayKey: todayIsCountedDay
      ? todayKey
      : (keys.find((k) => k > todayKey) ?? null),
    periodEnded: false,
    periodStarted: true,
    week: {
      startKey: weekStartKey,
      endKey: weekEndKey,
      totalDays: weekKeys.length,
      elapsedDays: weekKeys.filter((k) => k <= todayKey).length,
      remainingDaysIncludingToday: weekKeys.filter((k) => k >= todayKey).length,
      monthRemainingDaysAtWeekStart: keys.filter((k) => k >= weekStartKey)
        .length,
    },
  };
}

export type YearState = "NOT_STARTED" | "IN_PROGRESS" | "ENDED";

/**
 * Onde `now` está no ano `year`, no fuso `timezone` (o da empresa).
 * `currentMonth` é o mês corrente (1–12) só com o ano em andamento.
 * `ENDED` corresponde a `annualProgress({ currentMonth: null })`;
 * `NOT_STARTED` também vem com `null`, mas não há o que medir — quem chama
 * decide pelo `state`, nunca só pelo `currentMonth`.
 */
export function yearPosition(
  now: Date,
  year: number,
  timezone: string,
): { state: YearState; currentMonth: number | null } {
  assertYearMonth(year, 1);
  const today = zonedDate(now, timezone);
  if (today.year < year) return { state: "NOT_STARTED", currentMonth: null };
  if (today.year > year) return { state: "ENDED", currentMonth: null };
  return { state: "IN_PROGRESS", currentMonth: today.month };
}
