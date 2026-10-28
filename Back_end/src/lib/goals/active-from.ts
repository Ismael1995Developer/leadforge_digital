/**
 * Início do ano operacional de metas por espaço (`activeFromMonth`).
 *
 * Meses 1 .. activeFromMonth-1 ficam fora da operação: peso 0, meta original 0,
 * sem déficit herdado. O restante da anual rateia só nos meses ativos.
 * Puro — sem Prisma.
 */

import type { GoalDistribution } from "@prisma/client";
import { allocateLargestRemainder } from "@backend/lib/shared/largest-remainder";
import { distributeAnnualTarget, MONTHS_IN_YEAR } from "./engine";
import {
  buildInitialMonths,
  TOTAL_WEIGHT_BPS,
  uniformWeightBps,
  type GoalMonthChange,
  type GoalMonthState,
  type PlannedMonth,
} from "./plan";

export function assertActiveFromMonth(month: number): void {
  if (!Number.isInteger(month) || month < 1 || month > MONTHS_IN_YEAR) {
    throw new RangeError(
      `Mês de início inválido: ${month} (use 1 a ${MONTHS_IN_YEAR}).`,
    );
  }
}

/** Meses fora da operação: `1 .. activeFromMonth - 1`. */
export function inactiveMonths(activeFromMonth: number): number[] {
  assertActiveFromMonth(activeFromMonth);
  return Array.from({ length: activeFromMonth - 1 }, (_, i) => i + 1);
}

/** Meses operacionais: `activeFromMonth .. 12`. */
export function activeMonths(activeFromMonth: number): number[] {
  assertActiveFromMonth(activeFromMonth);
  return Array.from(
    { length: MONTHS_IN_YEAR - activeFromMonth + 1 },
    (_, i) => activeFromMonth + i,
  );
}

/**
 * Pesos em bps (Σ = 10000): 0 antes do início; restante uniforme nos ativos
 * (maiores restos). Com início em janeiro, devolve o uniforme clássico.
 */
export function weightsBpsForActiveFrom(activeFromMonth: number): number[] {
  assertActiveFromMonth(activeFromMonth);
  if (activeFromMonth === 1) return uniformWeightBps();
  const engine = Array.from({ length: MONTHS_IN_YEAR }, (_, i) =>
    i + 1 >= activeFromMonth ? 1 : 0,
  );
  return distributeAnnualTarget(TOTAL_WEIGHT_BPS, engine);
}

/** Pesos do motor: 0 inativos, 1 ativos (UNIFORM com início). */
export function engineWeightsForActiveFrom(
  activeFromMonth: number,
): readonly number[] {
  assertActiveFromMonth(activeFromMonth);
  return Array.from({ length: MONTHS_IN_YEAR }, (_, i) =>
    i + 1 >= activeFromMonth ? 1 : 0,
  );
}

export type ActiveFromPlan =
  | {
      ok: true;
      weightBps: number[];
      targets: number[];
      changes: GoalMonthChange[];
      lockedMonths: number[];
      inactiveMonths: number[];
      lockedTotal: number;
    }
  | {
      ok: false;
      reason: "BELOW_LOCKED_TOTAL" | "NO_OPEN_MONTHS";
      lockedMonths: number[];
      lockedTotal: number;
      inactiveMonths: number[];
    };

/**
 * Redistribui metas existentes após mudar o início do ano operacional:
 * inativos → 0/0; ativos travados preservam target; abertos recebem o resto.
 */
export function planActiveFromRedistribution(input: {
  annualTarget: number;
  distribution: GoalDistribution;
  months: readonly GoalMonthState[];
  activeFromMonth: number;
  /** Meses >= activeFrom já travados (fechados ou encerrados no fuso). */
  lockedActive: readonly number[];
}): ActiveFromPlan {
  const { annualTarget, months, activeFromMonth } = input;
  if (!Number.isSafeInteger(annualTarget) || annualTarget < 0) {
    throw new RangeError("Meta anual precisa ser inteiro >= 0.");
  }
  assertActiveFromMonth(activeFromMonth);
  if (
    months.length !== MONTHS_IN_YEAR ||
    months.some((m, index) => m.month !== index + 1)
  ) {
    throw new RangeError("A meta precisa dos 12 meses, de janeiro a dezembro.");
  }

  const inactive = inactiveMonths(activeFromMonth);
  const inactiveSet = new Set(inactive);
  const lockedActive = new Set(
    input.lockedActive.filter((m) => m >= activeFromMonth),
  );
  const lockedList = [...lockedActive].sort((a, b) => a - b);
  const lockedTotal = months
    .filter((m) => lockedActive.has(m.month))
    .reduce((acc, m) => acc + m.target, 0);

  const openActive = months.filter(
    (m) => !inactiveSet.has(m.month) && !lockedActive.has(m.month),
  );

  if (annualTarget < lockedTotal) {
    return {
      ok: false,
      reason: "BELOW_LOCKED_TOTAL",
      lockedMonths: lockedList,
      lockedTotal,
      inactiveMonths: inactive,
    };
  }
  if (openActive.length === 0 && annualTarget !== lockedTotal) {
    return {
      ok: false,
      reason: "NO_OPEN_MONTHS",
      lockedMonths: lockedList,
      lockedTotal,
      inactiveMonths: inactive,
    };
  }

  const weightBps = weightsBpsForActiveFrom(activeFromMonth);
  const remainder = annualTarget - lockedTotal;
  const shares = allocateLargestRemainder(
    remainder,
    openActive.map((m) => ({
      key: String(m.month).padStart(2, "0"),
      weight: input.distribution === "UNIFORM" ? 1 : m.weightBps,
    })),
  );

  const targets = months.map((m) => {
    if (inactiveSet.has(m.month)) return 0;
    if (lockedActive.has(m.month)) return m.target;
    return shares.get(String(m.month).padStart(2, "0")) ?? 0;
  });

  const changes = months
    .map((m, index) => ({
      month: m.month,
      from: m.target,
      to: targets[index],
    }))
    .filter((c) => c.from !== c.to);

  return {
    ok: true,
    weightBps,
    targets,
    changes,
    lockedMonths: lockedList,
    inactiveMonths: inactive,
    lockedTotal,
  };
}

/** Plano inicial das 12 metas com início operacional. */
export function buildMonthsForActiveFrom(
  annualTarget: number,
  activeFromMonth: number,
): PlannedMonth[] {
  return buildInitialMonths(annualTarget, "UNIFORM", activeFromMonth);
}
