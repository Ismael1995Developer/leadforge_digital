/**
 * Calendário comercial das assinaturas SaaS (D27): datas, vencimentos e
 * viradas de período em America/Sao_Paulo; todo instante persistido em UTC.
 *
 * Puro, sem I/O. Usa `Intl` para o deslocamento do fuso (não fixa -03:00),
 * então uma mudança de regra do fuso não quebra o cálculo. Contas de mês
 * reusam `addMonths` de `shared/recurrence.ts` (31/01 → 28/02 → 31/03).
 */

import { addMonths } from "../shared/recurrence";

export const COMMERCIAL_TIME_ZONE = "America/Sao_Paulo";
const DAY_MS = 24 * 60 * 60 * 1000;

/** Data civil no calendário comercial. `month` vai de 1 a 12. */
export interface CivilDate {
  year: number;
  month: number;
  day: number;
}

const formatter = new Intl.DateTimeFormat("en-US", {
  timeZone: COMMERCIAL_TIME_ZONE,
  hourCycle: "h23",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
});

function wallClock(ms: number): number {
  const parts: Record<string, number> = {};
  for (const part of formatter.formatToParts(new Date(ms))) {
    if (part.type !== "literal") parts[part.type] = Number(part.value);
  }
  return Date.UTC(
    parts.year,
    parts.month - 1,
    parts.day,
    parts.hour,
    parts.minute,
    parts.second,
  );
}

/** Deslocamento (relógio de parede − UTC) do fuso comercial naquele instante. */
function offsetMs(ms: number): number {
  const whole = Math.floor(ms / 1000) * 1000;
  return wallClock(whole) - whole;
}

function assertValid(instant: Date): void {
  if (!(instant instanceof Date) || Number.isNaN(instant.getTime())) {
    throw new RangeError("instante inválido");
  }
}

export function commercialDate(instant: Date): CivilDate {
  assertValid(instant);
  const wall = new Date(wallClock(instant.getTime()));
  return {
    year: wall.getUTCFullYear(),
    month: wall.getUTCMonth() + 1,
    day: wall.getUTCDate(),
  };
}

/** Instante UTC da meia-noite comercial daquela data. */
export function commercialMidnight(date: CivilDate): Date {
  const naive = Date.UTC(date.year, date.month - 1, date.day);
  let instant = naive - offsetMs(naive);
  const corrected = naive - offsetMs(instant);
  if (corrected !== instant) instant = corrected;
  return new Date(instant);
}

function civilFromUtc(ms: number): CivilDate {
  const d = new Date(ms);
  return {
    year: d.getUTCFullYear(),
    month: d.getUTCMonth() + 1,
    day: d.getUTCDate(),
  };
}

function utcOf(date: CivilDate): number {
  return Date.UTC(date.year, date.month - 1, date.day);
}

export function addCivilDays(date: CivilDate, days: number): CivilDate {
  return civilFromUtc(utcOf(date) + days * DAY_MS);
}

/** Soma meses preservando o dia, com corte no último dia do mês alvo. */
export function addCivilMonths(date: CivilDate, months: number): CivilDate {
  return civilFromUtc(addMonths(new Date(utcOf(date)), months).getTime());
}

/** Meia-noite comercial do dia `days` depois do dia comercial de `instant`. */
export function commercialMidnightAfter(instant: Date, days: number): Date {
  return commercialMidnight(addCivilDays(commercialDate(instant), days));
}

/** Data comercial no formato do Brasil (dd/mm/aaaa), para texto ao cliente. */
export function formatCommercialDate(instant: Date): string {
  return instant.toLocaleDateString("pt-BR", {
    timeZone: COMMERCIAL_TIME_ZONE,
  });
}
