/**
 * Maioridade no cadastro (Feature-049, ECA Digital — Lei 15.211/2025): só
 * pessoas com 18 anos completos têm conta. Módulo PURO (sem Prisma, sem
 * relógio global): o formulário importa para ajudar o usuário, mas quem
 * decide é o servidor, chamando `checkBirthDate` com o `now` da requisição.
 *
 * "Hoje" é o dia civil em America/Sao_Paulo: às 22h de São Paulo o servidor
 * (UTC) já está no dia seguinte, e isso não pode antecipar um aniversário.
 *
 * Nascido em 29/02: em ano não bissexto o aniversário conta em 01/03
 * (decisão do dono, 2026-11-23 — escolha conservadora).
 */

import { dateKeyInTimeZone, parseDateStr } from "../shared/dates";

export const ADULT_AGE = 18;
export const MIN_BIRTH_YEAR = 1900;
const AGE_TIME_ZONE = "America/Sao_Paulo";

export const UNDERAGE_MESSAGE =
  "Este aplicativo é destinado exclusivamente a pessoas com 18 anos ou mais. Não é possível concluir seu cadastro.";

export interface BirthDate {
  year: number;
  month: number;
  day: number;
}

export type BirthDateProblem = "invalid" | "future" | "too_old" | "underage";

export type BirthDateCheck =
  | { ok: true; birthDate: BirthDate; isoDate: string; age: number }
  | { ok: false; problem: BirthDateProblem; message: string };

const MESSAGES: Record<BirthDateProblem, string> = {
  invalid: "Informe uma data de nascimento válida.",
  future: "A data de nascimento não pode ser no futuro.",
  too_old: "Informe uma data de nascimento válida.",
  underage: UNDERAGE_MESSAGE,
};

function isLeapYear(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/** "AAAA-MM-DD" estrito e existente no calendário (31/02 é recusado). */
export function parseBirthDate(input: unknown): BirthDate | null {
  if (typeof input !== "string") return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(input.trim());
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12) return null;
  if (day < 1 || day > daysInMonth(year, month)) return null;
  return { year, month, day };
}

function compare(a: BirthDate, b: BirthDate): number {
  return a.year - b.year || a.month - b.month || a.day - b.day;
}

/** Aniversário daquele ano; 29/02 vira 01/03 em ano não bissexto. */
function birthdayIn(birth: BirthDate, year: number): BirthDate {
  if (birth.month === 2 && birth.day === 29 && !isLeapYear(year)) {
    return { year, month: 3, day: 1 };
  }
  return { year, month: birth.month, day: birth.day };
}

/** Idade em anos completos no dia civil `today`. */
export function ageOn(birth: BirthDate, today: BirthDate): number {
  const years = today.year - birth.year;
  return compare(today, birthdayIn(birth, today.year)) < 0 ? years - 1 : years;
}

/** Dia civil de `now` no fuso do Brasil usado para a idade. */
export function civilToday(now: Date): BirthDate {
  return parseDateStr(dateKeyInTimeZone(now, AGE_TIME_ZONE));
}

function iso(date: BirthDate): string {
  const pad = (n: number, size = 2) => String(n).padStart(size, "0");
  return `${pad(date.year, 4)}-${pad(date.month)}-${pad(date.day)}`;
}

/**
 * Regra completa: data real, não futura, não anterior a 1900 e 18 anos
 * completos hoje. Nunca lança; a mensagem pode ir direto ao usuário.
 */
export function checkBirthDate(input: unknown, now: Date): BirthDateCheck {
  const birth = parseBirthDate(input);
  if (!birth) return fail("invalid");
  if (birth.year < MIN_BIRTH_YEAR) return fail("too_old");
  const today = civilToday(now);
  if (compare(birth, today) > 0) return fail("future");
  const age = ageOn(birth, today);
  if (age < ADULT_AGE) return fail("underage");
  return { ok: true, birthDate: birth, isoDate: iso(birth), age };
}

/** Instante UTC da meia-noite da data (coluna `@db.Date`). */
export function birthDateToDbValue(birth: BirthDate): Date {
  return new Date(Date.UTC(birth.year, birth.month - 1, birth.day));
}

function fail(problem: BirthDateProblem): BirthDateCheck {
  return { ok: false, problem, message: MESSAGES[problem] };
}
