/**
 * Aritmética de cadência recorrente (Financeiro, Contratos) — puro, sem I/O.
 */

import type { Recurrence } from "@prisma/client";

/** Soma N meses preservando o dia (clampando ao último dia do mês alvo). */
export function addMonths(date: Date, months: number): Date {
  const day = date.getUTCDate();
  const year = date.getUTCFullYear();
  const targetMonth = date.getUTCMonth() + months;
  const lastDay = new Date(Date.UTC(year, targetMonth + 1, 0)).getUTCDate();
  return new Date(Date.UTC(year, targetMonth, Math.min(day, lastDay)));
}

/** Meses entre ocorrências conforme a cadência (null/ausente = mensal). Nunca
 *  recebe BIWEEKLY na prática (Zod restringe `recurrenceCadence`/`duration` a
 *  MONTHLY|QUARTERLY|SEMIANNUAL|YEARLY) — cai no default mensal por segurança. */
export function monthsForCadence(
  cadence: Recurrence | null | undefined,
): number {
  switch (cadence) {
    case "QUARTERLY":
      return 3;
    case "SEMIANNUAL":
      return 6;
    case "YEARLY":
      return 12;
    default:
      return 1;
  }
}
