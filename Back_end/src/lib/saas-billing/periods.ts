/**
 * Períodos de cobrança (D27). Cada período começa e termina na meia-noite
 * comercial; o período de índice k sai sempre da data âncora, nunca do período
 * anterior, para o mês curto não deslocar a série (31/01 → 28/02 → 31/03) e
 * para dois cálculos concorrentes darem o mesmo resultado.
 *
 * Complementos (D26) não têm período próprio: acompanham o principal. Não há
 * período proporcional (D21 pendente).
 */

import {
  addCivilMonths,
  commercialDate,
  commercialMidnight,
  type CivilDate,
} from "./calendar";
import type { SaasBillingCycle } from "./types";

export const MONTHS_PER_CYCLE: Record<SaasBillingCycle, number> = {
  monthly: 1,
  yearly: 12,
};

export interface BillingPeriod {
  /** Posição na série a partir da âncora (0 = primeiro período). */
  index: number;
  start: Date;
  end: Date;
}

/** Data âncora da série: o dia comercial em que o primeiro período começa. */
export function anchorFromFirstStart(firstPeriodStart: Date): CivilDate {
  return commercialDate(firstPeriodStart);
}

export function periodAt(
  anchor: CivilDate,
  cycle: SaasBillingCycle,
  index: number,
): BillingPeriod {
  if (!Number.isInteger(index) || index < 0) {
    throw new RangeError("índice de período inválido");
  }
  const months = MONTHS_PER_CYCLE[cycle];
  return {
    index,
    start: commercialMidnight(addCivilMonths(anchor, index * months)),
    end: commercialMidnight(addCivilMonths(anchor, (index + 1) * months)),
  };
}

/** Primeiro período: começa na meia-noite comercial do dia do pedido. */
export function firstPeriod(
  requestedAt: Date,
  cycle: SaasBillingCycle,
): BillingPeriod & { anchor: CivilDate } {
  const anchor = anchorFromFirstStart(requestedAt);
  return { ...periodAt(anchor, cycle, 0), anchor };
}

/** Índice do período que começa exatamente em `start`; recusa início fora da série. */
export function periodIndexOf(
  anchor: CivilDate,
  cycle: SaasBillingCycle,
  start: Date,
): number {
  const startDate = commercialDate(start);
  const months =
    (startDate.year - anchor.year) * 12 + (startDate.month - anchor.month);
  const index = months / MONTHS_PER_CYCLE[cycle];
  if (
    !Number.isInteger(index) ||
    index < 0 ||
    periodAt(anchor, cycle, index).start.getTime() !== start.getTime()
  ) {
    throw new RangeError("início de período fora da série da assinatura");
  }
  return index;
}

/** Período seguinte ao que começa em `currentStart`. */
export function nextPeriod(
  anchor: CivilDate,
  cycle: SaasBillingCycle,
  currentStart: Date,
): BillingPeriod {
  return periodAt(
    anchor,
    cycle,
    periodIndexOf(anchor, cycle, currentStart) + 1,
  );
}
