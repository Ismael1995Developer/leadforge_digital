/**
 * Plano mensal de uma meta (GOALS.2) — PURO, sem Prisma.
 *
 * Decide as 12 metas ORIGINAIS na criação, quais meses estão travados, como
 * redistribuir só os meses abertos quando a meta anual muda e o que entra na
 * revisão (`GoalRevision.changes`). O repositório só grava o que sai daqui.
 *
 * Mês TRAVADO = fechado pelo job (`closedAt`, GOALS.7) OU já terminado no
 * fuso da empresa. O recorte por data existe porque, até o job existir,
 * nenhum mês tem `closedAt`: sem ele, mudar a anual em novembro reescreveria a
 * meta original de janeiro a outubro — exatamente o histórico que não pode
 * mudar em silêncio.
 */

import type { GoalDistribution, GoalMetric } from "@prisma/client";
import { allocateLargestRemainder } from "@backend/lib/shared/largest-remainder";
import { yearPosition } from "./calendar";
import { distributeAnnualTarget, MONTHS_IN_YEAR } from "./engine";

/** Σ dos 12 `weightBps`. */
export const TOTAL_WEIGHT_BPS = 10_000;

export interface PlannedMonth {
  month: number;
  weightBps: number;
  target: number;
}

export interface GoalMonthState {
  month: number;
  weightBps: number;
  target: number;
  closedAt: Date | null;
}

/**
 * Pesos em bps do rateio uniforme: 1/12 arredondado por maiores restos
 * (834 nos 4 primeiros meses, 833 nos demais; Σ = 10000). É só a
 * representação em bps — a meta uniforme sai de pesos IGUAIS, não destes.
 */
export function uniformWeightBps(): number[] {
  return distributeAnnualTarget(TOTAL_WEIGHT_BPS);
}

/**
 * Pesos que o MOTOR usa (meta necessária, rateio): no UNIFORM, 1 por mês
 * ativo e 0 quando `weightBps` é 0 (fora do ano operacional); no MANUAL, os
 * `weightBps` gravados. Os bps 834/833 do uniforme clássico são só
 * representação — o motor usa 0/1.
 */
export function engineWeights(
  distribution: GoalDistribution,
  months: readonly { weightBps: number }[],
): readonly number[] {
  if (distribution === "UNIFORM") {
    return months.map((m) => (m.weightBps > 0 ? 1 : 0));
  }
  return months.map((m) => m.weightBps);
}

/**
 * As 12 metas originais de uma meta nova, pelo motor do GOALS.1. A v1 só
 * aceita UNIFORM; distribuição manual entra com a sazonalidade (GOALS.9).
 * `activeFromMonth` zera jan..(n-1) e rateia a anual só nos meses ativos.
 */
export function buildInitialMonths(
  annualTarget: number,
  distribution: GoalDistribution = "UNIFORM",
  activeFromMonth = 1,
): PlannedMonth[] {
  if (distribution !== "UNIFORM") {
    throw new RangeError("Distribuição manual ainda não está disponível.");
  }
  if (
    !Number.isInteger(activeFromMonth) ||
    activeFromMonth < 1 ||
    activeFromMonth > MONTHS_IN_YEAR
  ) {
    throw new RangeError(
      `Mês de início inválido: ${activeFromMonth} (use 1 a ${MONTHS_IN_YEAR}).`,
    );
  }
  const engine = Array.from({ length: MONTHS_IN_YEAR }, (_, i) =>
    i + 1 >= activeFromMonth ? 1 : 0,
  );
  const weightBps =
    activeFromMonth === 1
      ? uniformWeightBps()
      : distributeAnnualTarget(TOTAL_WEIGHT_BPS, engine);
  const targets = distributeAnnualTarget(annualTarget, engine);
  return targets.map((target, index) => ({
    month: index + 1,
    weightBps: weightBps[index],
    target,
  }));
}

/** O mês `month` de `year` já terminou no fuso `timezone`? */
export function isMonthEnded(
  year: number,
  month: number,
  now: Date,
  timezone: string,
): boolean {
  const position = yearPosition(now, year, timezone);
  if (position.state === "ENDED") return true;
  if (position.state === "NOT_STARTED") return false;
  return month < (position.currentMonth as number);
}

/** Meses travados (fechados ou já terminados), em ordem. */
export function lockedMonths(
  year: number,
  months: readonly GoalMonthState[],
  now: Date,
  timezone: string,
): number[] {
  return months
    .filter(
      (m) => m.closedAt !== null || isMonthEnded(year, m.month, now, timezone),
    )
    .map((m) => m.month)
    .sort((a, b) => a - b);
}

/**
 * Para o job de fechamento (GOALS.7): meses já terminados e ainda sem
 * `closedAt`. Só leitura — nada é gravado nem disparado aqui.
 */
export function monthsPendingClose(
  year: number,
  months: readonly GoalMonthState[],
  now: Date,
  timezone: string,
): number[] {
  return months
    .filter(
      (m) => m.closedAt === null && isMonthEnded(year, m.month, now, timezone),
    )
    .map((m) => m.month)
    .sort((a, b) => a - b);
}

// ---------------------------------------------------------------------------
// Revisão: só campos conhecidos, montados aqui — nunca o corpo da requisição
// ---------------------------------------------------------------------------

export type GoalRevisionField =
  | "year"
  | "metric"
  | "annualTarget"
  | "distribution"
  | "archivedAt";

export interface GoalFieldChange {
  field: GoalRevisionField;
  from: string | number | null;
  to: string | number | null;
}

export interface GoalMonthChange {
  month: number;
  from: number | null;
  to: number;
}

export interface GoalRevisionChanges {
  fields: GoalFieldChange[];
  months?: GoalMonthChange[];
  /** Meses travados no momento da mudança (não redistribuídos). */
  lockedMonths?: number[];
  /** Início do ano operacional (revisão ACTIVE_FROM_CHANGED). */
  activeFromMonth?: { from: number; to: number };
  /** Meses zerados por estarem antes do início operacional. */
  inactiveMonths?: number[];
}

export type RedistributionOutcome =
  | {
      ok: true;
      /** Meta de cada mês, janeiro primeiro (Σ = nova anual). */
      targets: number[];
      changes: GoalMonthChange[];
      lockedMonths: number[];
      lockedTotal: number;
    }
  | {
      ok: false;
      reason: "BELOW_LOCKED_TOTAL" | "NO_OPEN_MONTHS";
      lockedMonths: number[];
      lockedTotal: number;
    };

function assertTwelveMonths(months: readonly GoalMonthState[]): void {
  if (
    months.length !== MONTHS_IN_YEAR ||
    months.some((m, index) => m.month !== index + 1)
  ) {
    throw new RangeError("A meta precisa dos 12 meses, de janeiro a dezembro.");
  }
}

/**
 * Nova meta anual: meses travados ficam com a meta original deles; o
 * restante (nova anual − Σ travados) é rateado só entre os meses abertos —
 * por igual no UNIFORM, pelos `weightBps` no MANUAL — com soma exata. Nova
 * anual abaixo do que já está travado é recusada (nenhuma meta negativa);
 * sem mês aberto, só a própria soma travada é aceita.
 */
export function redistributeOpenMonths(input: {
  newAnnualTarget: number;
  distribution: GoalDistribution;
  months: readonly GoalMonthState[];
  locked: readonly number[];
}): RedistributionOutcome {
  const { newAnnualTarget, months } = input;
  if (!Number.isSafeInteger(newAnnualTarget) || newAnnualTarget < 0) {
    throw new RangeError("Meta anual precisa ser inteiro >= 0.");
  }
  assertTwelveMonths(months);
  const locked = new Set(input.locked);
  const lockedList = [...locked].sort((a, b) => a - b);
  const lockedTotal = months
    .filter((m) => locked.has(m.month))
    .reduce((acc, m) => acc + m.target, 0);
  const open = months.filter((m) => !locked.has(m.month));

  if (newAnnualTarget < lockedTotal) {
    return {
      ok: false,
      reason: "BELOW_LOCKED_TOTAL",
      lockedMonths: lockedList,
      lockedTotal,
    };
  }
  if (open.length === 0 && newAnnualTarget !== lockedTotal) {
    return {
      ok: false,
      reason: "NO_OPEN_MONTHS",
      lockedMonths: lockedList,
      lockedTotal,
    };
  }

  const shares = allocateLargestRemainder(
    newAnnualTarget - lockedTotal,
    open.map((m) => ({
      key: String(m.month).padStart(2, "0"),
      weight: input.distribution === "UNIFORM" ? 1 : m.weightBps,
    })),
  );
  const targets = months.map((m) =>
    locked.has(m.month)
      ? m.target
      : (shares.get(String(m.month).padStart(2, "0")) ?? 0),
  );
  const changes = months
    .map((m, index) => ({ month: m.month, from: m.target, to: targets[index] }))
    .filter((c) => c.from !== c.to);
  return { ok: true, targets, changes, lockedMonths: lockedList, lockedTotal };
}

export function createdRevisionChanges(
  goal: {
    year: number;
    metric: GoalMetric;
    annualTarget: number;
    distribution: GoalDistribution;
  },
  months: readonly PlannedMonth[],
): GoalRevisionChanges {
  return {
    fields: [
      { field: "year", from: null, to: goal.year },
      { field: "metric", from: null, to: goal.metric },
      { field: "annualTarget", from: null, to: goal.annualTarget },
      { field: "distribution", from: null, to: goal.distribution },
    ],
    months: months.map((m) => ({ month: m.month, from: null, to: m.target })),
  };
}

export function targetChangedRevisionChanges(
  from: number,
  to: number,
  outcome: Extract<RedistributionOutcome, { ok: true }>,
): GoalRevisionChanges {
  return {
    fields: [{ field: "annualTarget", from, to }],
    months: outcome.changes,
    lockedMonths: outcome.lockedMonths,
  };
}

export function archivedRevisionChanges(archivedAt: Date): GoalRevisionChanges {
  return {
    fields: [{ field: "archivedAt", from: null, to: archivedAt.toISOString() }],
  };
}

export function activeFromChangedRevisionChanges(input: {
  from: number;
  to: number;
  changes: GoalMonthChange[];
  lockedMonths: number[];
  inactiveMonths: number[];
}): GoalRevisionChanges {
  return {
    fields: [],
    months: input.changes,
    lockedMonths: input.lockedMonths,
    inactiveMonths: input.inactiveMonths,
    activeFromMonth: { from: input.from, to: input.to },
  };
}
