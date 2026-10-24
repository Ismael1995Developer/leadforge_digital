/**
 * Período dos relatórios (MyFamily Fase C3) — lógica PURA, sem Prisma.
 *
 * Um único lugar decide: limites UTC do período no fuso da operação, a
 * granularidade da evolução (dia/semana/mês) e os "baldes" do gráfico. As
 * queries agrupam por data no banco (`date_trunc`) e devolvem só os baldes
 * com movimento; `fillBuckets` completa os vazios com zero para o gráfico
 * não pular dias — sem uma query por balde.
 */

import { zonedTimeToUtc } from "@backend/lib/usuarios/classify-hours";
import { DEFAULT_TIMEZONE } from "@backend/lib/usuarios/schedule";
import { nextDateStr, parseDateStr } from "@backend/lib/shared/dates";

/** Teto de dias corridos (inclusive) — um ano, bissexto incluso. */
export const MAX_REPORT_DAYS = 366;

export type ReportGranularity = "day" | "week" | "month";

export interface ReportBucket {
  /** YYYY-MM-DD do início do balde (dia, segunda-feira ou dia 1). */
  key: string;
  label: string;
}

const MONTH_LABELS = [
  "Jan",
  "Fev",
  "Mar",
  "Abr",
  "Mai",
  "Jun",
  "Jul",
  "Ago",
  "Set",
  "Out",
  "Nov",
  "Dez",
];

const DAY_MS = 24 * 60 * 60 * 1000;

function utcDay(dateStr: string): Date {
  const { year, month, day } = parseDateStr(dateStr);
  return new Date(Date.UTC(year, month - 1, day));
}

function toKey(d: Date): string {
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-${String(
    d.getUTCDate(),
  ).padStart(2, "0")}`;
}

/** Datas invertidas viram o intervalo certo — nunca um período vazio. */
export function normalizeRange(
  from: string,
  to: string,
): { from: string; to: string } {
  return from <= to ? { from, to } : { from: to, to: from };
}

/** Dias corridos do período, inclusive. */
export function periodDayCount(from: string, to: string): number {
  const r = normalizeRange(from, to);
  return (
    Math.round((utcDay(r.to).getTime() - utcDay(r.from).getTime()) / DAY_MS) + 1
  );
}

/** Início e fim EXCLUSIVO do período em UTC real, no fuso da operação. */
export function reportPeriodBounds(
  from: string,
  to: string,
  timeZone: string = DEFAULT_TIMEZONE,
): { gte: Date; lt: Date } {
  const { year: fy, month: fm, day: fd } = parseDateStr(from);
  const { year: ty, month: tm, day: td } = parseDateStr(nextDateStr(to));
  return {
    gte: zonedTimeToUtc(fy, fm, fd, 0, timeZone),
    lt: zonedTimeToUtc(ty, tm, td, 0, timeZone),
  };
}

/** Até 31 dias: por dia. Até ~4 meses: por semana. Acima: por mês (o ano
 *  inteiro vira Jan..Dez). */
export function pickGranularity(from: string, to: string): ReportGranularity {
  const days = periodDayCount(from, to);
  if (days <= 31) return "day";
  if (days <= 120) return "week";
  return "month";
}

/** Início do balde que contém `dateStr` — mesma régua do `date_trunc` do
 *  Postgres (semana começa na segunda). */
export function bucketKeyOf(
  dateStr: string,
  granularity: ReportGranularity,
): string {
  const d = utcDay(dateStr);
  if (granularity === "day") return toKey(d);
  if (granularity === "week") {
    const dow = (d.getUTCDay() + 6) % 7; // segunda = 0
    return toKey(new Date(d.getTime() - dow * DAY_MS));
  }
  return toKey(new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1)));
}

/** Baldes do período, em ordem, do primeiro ao último. */
export function reportBuckets(
  from: string,
  to: string,
  granularity: ReportGranularity,
): ReportBucket[] {
  const r = normalizeRange(from, to);
  const last = bucketKeyOf(r.to, granularity);
  const spansYears = r.from.slice(0, 4) !== r.to.slice(0, 4);
  const buckets: ReportBucket[] = [];
  let cursor = utcDay(bucketKeyOf(r.from, granularity));
  // Guarda contra laço infinito: nunca mais baldes que dias do teto.
  for (let i = 0; i <= MAX_REPORT_DAYS + 7; i++) {
    const key = toKey(cursor);
    if (key > last) break;
    const dd = String(cursor.getUTCDate()).padStart(2, "0");
    const mm = String(cursor.getUTCMonth() + 1).padStart(2, "0");
    const label =
      granularity === "month"
        ? `${MONTH_LABELS[cursor.getUTCMonth()]}${
            spansYears ? `/${String(cursor.getUTCFullYear()).slice(2)}` : ""
          }`
        : `${dd}/${mm}`;
    buckets.push({ key, label });
    cursor =
      granularity === "day"
        ? new Date(cursor.getTime() + DAY_MS)
        : granularity === "week"
          ? new Date(cursor.getTime() + 7 * DAY_MS)
          : new Date(
              Date.UTC(cursor.getUTCFullYear(), cursor.getUTCMonth() + 1, 1),
            );
  }
  return buckets;
}

/**
 * Série completa: cada balde do período, com os valores vindos do banco ou
 * zero. Linha do banco fora do período (não deveria existir) é ignorada —
 * nunca cria balde novo.
 */
export function fillBuckets<T extends Record<string, number>>(
  buckets: readonly ReportBucket[],
  rows: readonly ({ bucket: string } & T)[],
  zero: T,
): ({ key: string; label: string } & T)[] {
  const byKey = new Map<string, T>();
  for (const row of rows) {
    const values = row as unknown as Record<string, unknown>;
    const acc = byKey.get(row.bucket) ?? { ...zero };
    for (const k of Object.keys(zero) as (keyof T & string)[]) {
      (acc[k] as number) = (acc[k] as number) + Number(values[k] ?? 0);
    }
    byKey.set(row.bucket, acc);
  }
  return buckets.map((b) => ({
    key: b.key,
    label: b.label,
    ...(byKey.get(b.key) ?? zero),
  }));
}

/** "2026-09-01" → "01/09/2026". */
export function fmtDateBr(dateStr: string): string {
  const [y, m, d] = dateStr.slice(0, 10).split("-");
  return `${d}/${m}/${y}`;
}

export function periodLabel(from: string, to: string): string {
  const r = normalizeRange(from, to);
  return r.from === r.to
    ? fmtDateBr(r.from)
    : `${fmtDateBr(r.from)} a ${fmtDateBr(r.to)}`;
}

/** `part / total * 100` arredondado; null sem base (nunca divide por zero). */
export function percentOf(part: number, total: number): number | null {
  return total > 0 ? Math.round((part / total) * 100) : null;
}
