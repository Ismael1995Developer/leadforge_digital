/**
 * Período contábil do fechamento por horas — regras PURAS.
 *
 * O período é escolhido em DATAS LOCAIS (YYYY-MM-DD, inclusivas) no fuso da
 * empresa e vira o intervalo de instantes [periodStart, periodEnd). Montar
 * "2026-09-30T23:59:59Z" à mão erraria a virada do mês em 3h no fuso de São
 * Paulo; aqui o limite é a meia-noite LOCAL do dia seguinte ao fim.
 *
 * Reusa os helpers de fuso da Jornada (`usuarios/classify-hours.ts`) em vez
 * de criar outro conversor.
 */

import { BadRequestError } from "@backend/lib/api-errors";
import {
  zonedDate,
  zonedTimeToUtc,
} from "@backend/lib/usuarios/classify-hours";

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
/** Um fechamento cobre no máximo um ano — evita varredura sem fim. */
export const MAX_PERIOD_DAYS = 366;

export interface BillingPeriod {
  periodStartDate: string;
  periodEndDate: string;
  timezone: string;
  periodStart: Date;
  /** Exclusivo: meia-noite local do dia seguinte a `periodEndDate`. */
  periodEnd: Date;
}

function parseLocalDate(value: string): { y: number; m: number; d: number } {
  const match = DATE_RE.exec(value);
  if (!match) throw new BadRequestError(`Data inválida: ${value}`);
  const y = Number(match[1]);
  const m = Number(match[2]);
  const d = Number(match[3]);
  // Recusa datas que o calendário não tem (ex.: 2026-02-30).
  const probe = new Date(Date.UTC(y, m - 1, d));
  if (
    probe.getUTCFullYear() !== y ||
    probe.getUTCMonth() !== m - 1 ||
    probe.getUTCDate() !== d
  ) {
    throw new BadRequestError(`Data inválida: ${value}`);
  }
  return { y, m, d };
}

function formatLocalDate(y: number, m: number, d: number): string {
  return `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

/** Dia seguinte, em aritmética de calendário (independe de fuso). */
function nextDay(y: number, m: number, d: number) {
  const n = new Date(Date.UTC(y, m - 1, d + 1));
  return { y: n.getUTCFullYear(), m: n.getUTCMonth() + 1, d: n.getUTCDate() };
}

export function resolveBillingPeriod(
  startDate: string,
  endDate: string,
  timezone: string,
): BillingPeriod {
  const s = parseLocalDate(startDate);
  const e = parseLocalDate(endDate);
  const startUtcDay = Date.UTC(s.y, s.m - 1, s.d);
  const endUtcDay = Date.UTC(e.y, e.m - 1, e.d);
  if (endUtcDay < startUtcDay) {
    throw new BadRequestError(
      "A data final precisa ser igual ou posterior à inicial.",
    );
  }
  const days = (endUtcDay - startUtcDay) / 86_400_000 + 1;
  if (days > MAX_PERIOD_DAYS) {
    throw new BadRequestError(
      `O período do fechamento pode ter no máximo ${MAX_PERIOD_DAYS} dias.`,
    );
  }
  const after = nextDay(e.y, e.m, e.d);
  return {
    periodStartDate: formatLocalDate(s.y, s.m, s.d),
    periodEndDate: formatLocalDate(e.y, e.m, e.d),
    timezone,
    periodStart: zonedTimeToUtc(s.y, s.m, s.d, 0, timezone),
    periodEnd: zonedTimeToUtc(after.y, after.m, after.d, 0, timezone),
  };
}

/** Mês local anterior a `now` (ex.: em 01/10 local → 01/09 a 30/09). */
export function previousMonthPeriod(
  now: Date,
  timezone: string,
): BillingPeriod {
  const today = zonedDate(now, timezone);
  const firstOfThisMonth = Date.UTC(today.year, today.month - 1, 1);
  const lastOfPrevious = new Date(firstOfThisMonth - 86_400_000);
  const y = lastOfPrevious.getUTCFullYear();
  const m = lastOfPrevious.getUTCMonth() + 1;
  return resolveBillingPeriod(
    formatLocalDate(y, m, 1),
    formatLocalDate(y, m, lastOfPrevious.getUTCDate()),
    timezone,
  );
}

/**
 * Prazo da conta a receber de um fechamento, em dias a partir de hoje: o
 * vencimento do lançamento automático e o padrão sugerido no "Gerar cobrança"
 * manual. Isomórfico — a tela importa daqui.
 */
export const MONTHLY_INVOICE_DUE_DAYS = 10;

/** Data LOCAL (YYYY-MM-DD) `days` dias depois de hoje, no fuso da empresa. */
export function localDateAfter(
  now: Date,
  timezone: string,
  days: number,
): string {
  const today = zonedDate(now, timezone);
  const d = new Date(Date.UTC(today.year, today.month - 1, today.day + days));
  return formatLocalDate(
    d.getUTCFullYear(),
    d.getUTCMonth() + 1,
    d.getUTCDate(),
  );
}

/** Mês local corrente até hoje (cards "Este mês"). */
export function currentMonthPeriod(now: Date, timezone: string): BillingPeriod {
  const today = zonedDate(now, timezone);
  return resolveBillingPeriod(
    formatLocalDate(today.year, today.month, 1),
    formatLocalDate(today.year, today.month, today.day),
    timezone,
  );
}
