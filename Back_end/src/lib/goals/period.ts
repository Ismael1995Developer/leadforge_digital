/**
 * Visão trimestral / quadrimestral sobre a meta anual (só agregação — sem
 * alvo separado por período).
 */

import type { GoalYearMonthDTO, GoalYearViewDTO } from "./year";
import { percentBps } from "./engine";

export type GoalPeriodKind = "year" | "quarter" | "quadrimester";

export interface GoalPeriodWindow {
  kind: GoalPeriodKind;
  /** 1-based: year=1, quarter=1..4, quadrimester=1..3. */
  index: number;
  label: string;
  /** Meses civis inclusos (1–12). */
  months: number[];
}

export interface GoalPeriodAggregate {
  window: GoalPeriodWindow;
  originalTarget: number;
  requiredTarget: number;
  realized: number;
  percentBps: number | null;
  /** Meses do recorte que estão fora da operação. */
  inactiveMonths: number[];
  months: GoalYearMonthDTO[];
}

const QUARTER_LABELS = [
  "1º trimestre",
  "2º trimestre",
  "3º trimestre",
  "4º trimestre",
];
const QUADRIMESTER_LABELS = [
  "1º quadrimestre",
  "2º quadrimestre",
  "3º quadrimestre",
];

export function periodWindow(
  kind: GoalPeriodKind,
  index: number,
  year: number,
): GoalPeriodWindow {
  if (kind === "year") {
    if (index !== 1) {
      throw new RangeError("Visão anual só aceita index=1.");
    }
    return {
      kind,
      index: 1,
      label: `Ano ${year}`,
      months: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12],
    };
  }
  if (kind === "quarter") {
    if (!Number.isInteger(index) || index < 1 || index > 4) {
      throw new RangeError("Trimestre inválido (use 1 a 4).");
    }
    const start = (index - 1) * 3 + 1;
    return {
      kind,
      index,
      label: QUARTER_LABELS[index - 1],
      months: [start, start + 1, start + 2],
    };
  }
  if (!Number.isInteger(index) || index < 1 || index > 3) {
    throw new RangeError("Quadrimestre inválido (use 1 a 3).");
  }
  const start = (index - 1) * 4 + 1;
  return {
    kind,
    index,
    label: QUADRIMESTER_LABELS[index - 1],
    months: [start, start + 1, start + 2, start + 3],
  };
}

/**
 * Agrega os meses já calculados da visão anual no recorte pedido.
 * Meses `INACTIVE` entram na lista mas não somam em original/necessário
 * como “meta perdida” (já vêm com target 0).
 */
export function aggregateGoalPeriod(
  yearView: GoalYearViewDTO,
  kind: GoalPeriodKind,
  index: number,
): GoalPeriodAggregate {
  const window = periodWindow(kind, index, yearView.year);
  const months = window.months.map((m) => yearView.months[m - 1]);
  const inactiveMonths = months
    .filter((m) => m.source === "INACTIVE")
    .map((m) => m.month);

  let originalTarget = 0;
  let requiredTarget = 0;
  let realized = 0;
  for (const m of months) {
    if (m.source === "INACTIVE") continue;
    originalTarget += m.originalTarget;
    requiredTarget += m.requiredTarget;
    if (m.source !== "FUTURE") realized += m.realized;
  }

  return {
    window,
    originalTarget,
    requiredTarget,
    realized,
    percentBps: percentBps(realized, originalTarget),
    inactiveMonths,
    months,
  };
}
