/**
 * Horários do agendador interno — regra PURA, sem I/O.
 *
 * Cada rotina tem UM horário. O agendador não guarda "próxima execução": a
 * cada volta pergunta qual foi a ocorrência mais recente até agora
 * (`lastOccurrence`) e roda se ela ainda não foi coberta. Assim, servidor
 * fora do ar no horário não perde a rotina — ela roda quando ele voltar, uma
 * vez só, cobrindo a ocorrência que faltou.
 *
 * Fuso: o da operação (`DEFAULT_TIMEZONE`, America/Sao_Paulo), o mesmo dos
 * workflows do n8n que este agendador substitui.
 */

import {
  zonedDate,
  zonedTimeToUtc,
} from "@backend/lib/usuarios/classify-hours";
import { DEFAULT_TIMEZONE } from "@backend/lib/usuarios/schedule";

export type JobSchedule =
  /** A cada N minutos, alinhado ao relógio (N divide 60, ou é múltiplo de 60). */
  | { every: number }
  /** Todo dia, "HH:MM" no fuso da operação. */
  | { daily: string }
  /** Todo mês, no dia `day` (1–28), "HH:MM" no fuso da operação. */
  | { monthly: { day: number; at: string } };

const MINUTE_MS = 60_000;

function minutesOf(hhmm: string): number {
  const m = /^(\d{2}):(\d{2})$/.exec(hhmm);
  if (!m) throw new Error(`Horário inválido: ${hhmm}`);
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h > 23 || min > 59) throw new Error(`Horário inválido: ${hhmm}`);
  return h * 60 + min;
}

/** Valida o horário na carga do módulo — erro de digitação nunca fica mudo. */
export function assertValidSchedule(s: JobSchedule): void {
  if ("every" in s) {
    const ok =
      Number.isInteger(s.every) &&
      s.every > 0 &&
      (60 % s.every === 0 || s.every % 60 === 0);
    if (!ok) throw new Error(`Intervalo inválido: ${s.every} min`);
  } else if ("daily" in s) {
    minutesOf(s.daily);
  } else {
    minutesOf(s.monthly.at);
    const d = s.monthly.day;
    if (!Number.isInteger(d) || d < 1 || d > 28) {
      throw new Error(`Dia do mês inválido: ${d} (use 1 a 28)`);
    }
  }
}

/** Dia anterior de uma data civil (ano/mês/dia), sem passar por fuso. */
function previousDay(y: number, m: number, d: number) {
  const t = new Date(Date.UTC(y, m - 1, d - 1));
  return { y: t.getUTCFullYear(), m: t.getUTCMonth() + 1, d: t.getUTCDate() };
}

/**
 * Ocorrência mais recente do horário que já chegou (`<= now`).
 *
 * - `every`: piso de `now` no múltiplo de N minutos. Como o fuso da operação
 *   tem deslocamento em horas inteiras, "a cada 60" cai na hora cheia local.
 * - `daily`: hoje no horário, ou ontem se ainda não deu a hora.
 * - `monthly`: este mês no dia/horário, ou o mês anterior se ainda não chegou.
 */
export function lastOccurrence(
  s: JobSchedule,
  now: Date,
  timeZone: string = DEFAULT_TIMEZONE,
): Date {
  if ("every" in s) {
    const step = s.every * MINUTE_MS;
    return new Date(Math.floor(now.getTime() / step) * step);
  }
  const { year, month, day } = zonedDate(now, timeZone);
  if ("daily" in s) {
    const at = minutesOf(s.daily);
    const today = zonedTimeToUtc(year, month, day, at, timeZone);
    if (today.getTime() <= now.getTime()) return today;
    const p = previousDay(year, month, day);
    return zonedTimeToUtc(p.y, p.m, p.d, at, timeZone);
  }
  const at = minutesOf(s.monthly.at);
  const thisMonth = zonedTimeToUtc(year, month, s.monthly.day, at, timeZone);
  if (thisMonth.getTime() <= now.getTime()) return thisMonth;
  const prevY = month === 1 ? year - 1 : year;
  const prevM = month === 1 ? 12 : month - 1;
  return zonedTimeToUtc(prevY, prevM, s.monthly.day, at, timeZone);
}
