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

/**
 * Próximo vencimento de uma série que parte da ocorrência anterior, sem
 * perder o dia da série no mês curto (Bug-010): 31/01 → 28/02 → 31/03.
 *
 * `anchorDay` é o dia do vencimento da primeira fatura da série. A anterior
 * abaixo dele só no 28–30 é corte de fim de mês (ou deriva da regra antiga):
 * volta ao dia da série. Qualquer outro dia foi escolhido à mão e continua
 * ditando as seguintes, como sempre. Sem âncora, a regra antiga.
 */
export function nextRecurringDueDate(
  previous: Date,
  months: number,
  anchorDay: number | null,
): Date {
  const day = previous.getUTCDate();
  const seriesDay =
    anchorDay !== null && day < anchorDay && day >= 28 ? anchorDay : day;
  const year = previous.getUTCFullYear();
  const targetMonth = previous.getUTCMonth() + months;
  const lastDay = new Date(Date.UTC(year, targetMonth + 1, 0)).getUTCDate();
  return new Date(Date.UTC(year, targetMonth, Math.min(seriesDay, lastDay)));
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
