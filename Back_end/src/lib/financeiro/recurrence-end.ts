/**
 * Fim de uma série recorrente (Feature-080) — regra PURA.
 *
 * O motor obedece a UMA coisa: `recurrenceEndDate`, o último dia em que uma
 * ocorrência pode vencer. O número de parcelas é só outro jeito de informar
 * esse dia: vira data aqui, no servidor, e fica guardado para exibição. Contar
 * linhas a cada geração daria outro resultado se uma parcela fosse excluída ou
 * já existisse à parte (Bug-051).
 *
 * No fim por parcelas a data é o ÚLTIMO dia do mês da última: mudar o dia de
 * vencimento no meio da série não pode cortar a parcela final.
 */

import { addMonths, monthsForCadence } from "@backend/lib/shared/recurrence";
import type { Recurrence } from "@prisma/client";
import { monthIndex } from "./recurrence-coverage";

export interface SeriesEnd {
  recurrenceEndDate: Date | null;
  recurrenceMaxOccurrences: number | null;
}

export const NO_END: SeriesEnd = {
  recurrenceEndDate: null,
  recurrenceMaxOccurrences: null,
};

function lastDayOfMonth(date: Date): Date {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0));
}

/** Posição de uma ocorrência na série (a primeira é 1), pelo calendário. */
export function occurrencePosition(
  first: Date,
  due: Date,
  cadence: Recurrence | null | undefined,
): number {
  const distance = monthIndex(due) - monthIndex(first);
  return Math.max(0, Math.round(distance / monthsForCadence(cadence))) + 1;
}

/**
 * Fim de uma série de `max` parcelas, contado a partir de uma ocorrência cuja
 * posição se conhece. Na criação, a própria semente (posição 1).
 */
export function endFromOccurrences(input: {
  due: Date;
  position: number;
  cadence: Recurrence | null | undefined;
  max: number;
}): Date {
  const months = (input.max - input.position) * monthsForCadence(input.cadence);
  return lastDayOfMonth(addMonths(input.due, months));
}

/** A ocorrência venceria depois do fim da série? */
export function isAfterEnd(due: Date, end: Date | null): boolean {
  return end !== null && due > end;
}
