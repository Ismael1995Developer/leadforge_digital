/**
 * Motor de Metas e Projeções (GOALS.1) — matemática PURA.
 *
 * Sem Prisma, sem React, sem relógio: quem chama entrega o realizado já
 * apurado na fonte oficial (`docs/metas.md`) e os dias já contados no fuso da
 * empresa (`./calendar.ts`). Aqui só há contas, e todas sobre INTEIROS na
 * unidade-base da métrica — centavos (R$), minutos (horas), unidades
 * (contagem). Nada de float para somar ou dividir dinheiro e tempo: as
 * divisões são inteiras, com o arredondamento declarado em cada função.
 *
 * Vocabulário (o mesmo da tela, quando ela existir):
 * - META ORIGINAL: a anual rateada pelos pesos do mês. Nunca muda por
 *   desempenho.
 * - META NECESSÁRIA: o que o mês precisa entregar para a anual fechar, dado o
 *   realizado dos meses ANTERIORES. Estável durante o mês.
 * - REALIZADO: o que a fonte oficial já registrou. Estimativa nunca entra.
 * - PROJEÇÃO: linear sobre os dias decorridos, ou "carteira" (recebido + a
 *   receber até o fim do período). Nunca é somada ao realizado.
 *
 * Recomendação ("necessário por dia", "meta de hoje", "propostas
 * necessárias") arredonda SEMPRE para cima: na dúvida, pede-se um pouco mais,
 * nunca menos. Projeção e ritmo atual arredondam para o mais próximo (meio
 * para cima) — são leitura, não recomendação.
 */

import { allocateLargestRemainder } from "@backend/lib/shared/largest-remainder";

export const MONTHS_IN_YEAR = 12;

/** Limites aprovados pelo dono (D10, 2026-10-23), em percentuais inteiros. */
export const GOAL_LIMITS = {
  /** META SUPERADA: realizado >= 110% da meta. */
  exceededPercent: 110,
  /** NO RITMO: projeção >= 95% da meta. */
  onTrackForecastPercent: 95,
  /** ATENÇÃO: 80% <= projeção < 95%; abaixo disso, FORA DO RITMO. */
  attentionForecastPercent: 80,
  /** Projeção linear só a partir do 3º dia útil — nunca com 1 dia de amostra. */
  minElapsedDaysForLinearForecast: 3,
  /** Amostra mínima de uma taxa (funil reverso e métricas de taxa). */
  minSampleDenominator: 20,
  minSampleNumerator: 5,
  /** Métrica de taxa: ATENÇÃO a partir de 90% do alvo. */
  ratioAttentionPercent: 90,
} as const;

/** Pesos do rateio uniforme: 1/12 para cada mês. */
export const UNIFORM_MONTH_WEIGHTS: readonly number[] = Object.freeze(
  Array.from({ length: MONTHS_IN_YEAR }, () => 1),
);

// ---------------------------------------------------------------------------
// Aritmética inteira
// ---------------------------------------------------------------------------

function assertBaseUnit(value: number, label: string): void {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new RangeError(
      `${label} precisa ser inteiro >= 0 na unidade-base da métrica (recebido: ${value}).`,
    );
  }
}

function assertPositiveInt(value: number, label: string): void {
  if (!Number.isSafeInteger(value) || value <= 0) {
    throw new RangeError(
      `${label} precisa ser inteiro > 0 (recebido: ${value}).`,
    );
  }
}

function assertMonth(month: number): void {
  if (!Number.isInteger(month) || month < 1 || month > MONTHS_IN_YEAR) {
    throw new RangeError(`Mês inválido: ${month} (use 1 a 12).`);
  }
}

/** ⌈n ÷ d⌉ em inteiros (n >= 0, d > 0). */
export function ceilDiv(numerator: number, denominator: number): number {
  assertBaseUnit(numerator, "Dividendo");
  assertPositiveInt(denominator, "Divisor");
  const remainder = numerator % denominator;
  const quotient = (numerator - remainder) / denominator;
  return remainder === 0 ? quotient : quotient + 1;
}

/** n ÷ d arredondado ao mais próximo, meio para cima (n >= 0, d > 0). */
export function roundDiv(numerator: number, denominator: number): number {
  assertBaseUnit(numerator, "Dividendo");
  assertPositiveInt(denominator, "Divisor");
  const remainder = numerator % denominator;
  const quotient = (numerator - remainder) / denominator;
  return remainder * 2 >= denominator ? quotient + 1 : quotient;
}

/** Parte de `part` em `total`, em pontos-base (1% = 100), truncada. */
export function percentBps(part: number, total: number): number | null {
  assertBaseUnit(part, "Parte");
  assertBaseUnit(total, "Total");
  if (total === 0) return null;
  return Math.floor((part * 10_000) / total);
}

/**
 * Quanto é necessário por dia para cobrir `remaining` em `days` dias,
 * arredondado PARA CIMA. `perDayTenths` é o mesmo número em décimos, para
 * contagem: 6 clientes em 12 dias = 1 por dia (inteiro) ou 0,5 (5 décimos).
 */
export function requiredPerDay(
  remaining: number,
  days: number,
): { perDay: number; perDayTenths: number } {
  return {
    perDay: ceilDiv(remaining, days),
    perDayTenths: ceilDiv(remaining * 10, days),
  };
}

// ---------------------------------------------------------------------------
// Anual: rateio, meta original e meta necessária
// ---------------------------------------------------------------------------

function validateWeights(weights: readonly number[]): void {
  if (weights.length !== MONTHS_IN_YEAR) {
    throw new RangeError(
      `São ${MONTHS_IN_YEAR} pesos, um por mês (recebido: ${weights.length}).`,
    );
  }
  for (const weight of weights) assertBaseUnit(weight, "Peso do mês");
  if (weights.every((weight) => weight === 0)) {
    throw new RangeError("Pelo menos um mês precisa ter peso maior que zero.");
  }
}

function monthKey(index: number): string {
  return String(index + 1).padStart(2, "0");
}

/**
 * Meta ORIGINAL de cada mês: `annualTarget × peso ÷ Σpesos`, em inteiros, com
 * Σ das 12 metas = `annualTarget` EXATAMENTE. Rateio por maiores restos
 * (`allocateLargestRemainder`, `lib/shared`): o que sobra vai, uma unidade
 * por vez, para os meses de maior resto; empate resolvido pelo mês mais cedo.
 */
export function distributeAnnualTarget(
  annualTarget: number,
  weights: readonly number[] = UNIFORM_MONTH_WEIGHTS,
): number[] {
  assertBaseUnit(annualTarget, "Meta anual");
  validateWeights(weights);
  const shares = allocateLargestRemainder(
    annualTarget,
    weights.map((weight, index) => ({ key: monthKey(index), weight })),
  );
  return weights.map((_, index) => shares.get(monthKey(index)) ?? 0);
}

/**
 * Meta NECESSÁRIA do mês `month`:
 *   max(0, anual − realizado dos meses anteriores) × peso do mês ÷ Σ pesos
 *   dos meses que restam (o atual incluso)
 * arredondada para cima. No uniforme é (anual − realizado anterior) ÷ meses
 * restantes. Usa o realizado ANTES do mês: o que acontece dentro do mês
 * aparece em "falta", não mexe na meta. Se todos os meses restantes têm peso
 * zero (sazonalidade manual mal configurada), o restante é dividido igual
 * entre eles — mesmo fallback de `allocateLargestRemainder`.
 */
export function requiredMonthTarget(input: {
  annualTarget: number;
  month: number;
  realizedPreviousMonths: number;
  weights?: readonly number[];
}): number {
  const weights = input.weights ?? UNIFORM_MONTH_WEIGHTS;
  assertBaseUnit(input.annualTarget, "Meta anual");
  assertBaseUnit(input.realizedPreviousMonths, "Realizado anterior");
  assertMonth(input.month);
  validateWeights(weights);

  const remaining = Math.max(
    0,
    input.annualTarget - input.realizedPreviousMonths,
  );
  if (remaining === 0) return 0;
  const tail = weights.slice(input.month - 1);
  const tailSum = tail.reduce((acc, weight) => acc + weight, 0);
  if (tailSum === 0) return ceilDiv(remaining, tail.length);
  return ceilDiv(remaining * weights[input.month - 1], tailSum);
}

export interface AnnualProgressInput {
  annualTarget: number;
  weights?: readonly number[];
  /**
   * Realizado de cada mês já iniciado, janeiro primeiro. O mês corrente entra
   * com o parcial; mês futuro nunca entra.
   */
  realizedByMonth: readonly number[];
  /** Mês corrente (1–12), ou `null` quando o ano já terminou. */
  currentMonth: number | null;
}

export interface AnnualProgress {
  annualTarget: number;
  /** Meta ORIGINAL de cada mês (Σ = anual). */
  originalByMonth: number[];
  realizedYearToDate: number;
  realizedPreviousMonths: number;
  /** Falta para a anual (0 quando já atingida). */
  remaining: number;
  /** Realizado ÷ anual em pontos-base; `null` com meta anual zero. */
  percentBps: number | null;
  /** Meses que restam, o corrente incluso (0 com o ano encerrado). */
  remainingMonths: number;
  /** Meta NECESSÁRIA do mês corrente; `null` com o ano encerrado. */
  requiredCurrentMonth: number | null;
  yearEnded: boolean;
}

export function annualProgress(input: AnnualProgressInput): AnnualProgress {
  const weights = input.weights ?? UNIFORM_MONTH_WEIGHTS;
  const originalByMonth = distributeAnnualTarget(input.annualTarget, weights);
  const yearEnded = input.currentMonth === null;
  let monthsStarted = MONTHS_IN_YEAR;
  if (input.currentMonth !== null) {
    assertMonth(input.currentMonth);
    monthsStarted = input.currentMonth;
  }
  if (input.realizedByMonth.length > monthsStarted) {
    throw new RangeError("Realizado informado para mês que ainda não começou.");
  }
  for (const value of input.realizedByMonth) {
    assertBaseUnit(value, "Realizado do mês");
  }

  const realizedYearToDate = input.realizedByMonth.reduce(
    (acc, value) => acc + value,
    0,
  );
  const realizedPreviousMonths = input.realizedByMonth
    .slice(0, monthsStarted - (yearEnded ? 0 : 1))
    .reduce((acc, value) => acc + value, 0);

  return {
    annualTarget: input.annualTarget,
    originalByMonth,
    realizedYearToDate,
    realizedPreviousMonths,
    remaining: Math.max(0, input.annualTarget - realizedYearToDate),
    percentBps: percentBps(realizedYearToDate, input.annualTarget),
    // Conta só meses ainda à frente com peso > 0 (ano operacional).
    remainingMonths: yearEnded
      ? 0
      : weights.slice(monthsStarted - 1).filter((w) => w > 0).length,
    requiredCurrentMonth: yearEnded
      ? null
      : requiredMonthTarget({
          annualTarget: input.annualTarget,
          month: monthsStarted,
          realizedPreviousMonths,
          weights,
        }),
    yearEnded,
  };
}

// ---------------------------------------------------------------------------
// Projeção (forecast)
// ---------------------------------------------------------------------------

/** Dias de um período (mês ou semana), já contados no fuso da empresa. */
export interface PeriodDays {
  /** Dias contáveis (úteis, ou corridos) do período inteiro. */
  totalDays: number;
  /** Dias contáveis do início até hoje, hoje incluso se contável. */
  elapsedDays: number;
  /** Dias contáveis de hoje até o fim, hoje incluso se contável. */
  remainingDaysIncludingToday: number;
  todayIsCountedDay: boolean;
  /** Hoje, se contável; senão o próximo dia contável do período, ou `null`. */
  nextCountedDayKey: string | null;
  /** Hoje já passou do último dia do período. */
  periodEnded: boolean;
}

export interface ExactValue {
  numerator: number;
  denominator: number;
}

export type Forecast =
  | {
      kind: "LINEAR";
      available: false;
      reason: "TOO_EARLY" | "NO_DAYS";
      minElapsedDays: number;
    }
  | {
      kind: "LINEAR";
      available: true;
      /** Projeção de fechamento, arredondada ao mais próximo. */
      value: number;
      /** Ritmo atual por dia contável (realizado ÷ dias decorridos). */
      pacePerDay: number;
      pacePerDayTenths: number;
      /** Valor exato (fração), usado no status para não depender de arredondamento. */
      exact: ExactValue;
    }
  | {
      kind: "PORTFOLIO";
      available: true;
      value: number;
      received: number;
      openDueUntilPeriodEnd: number;
      /** Vencido e não pago: mostrado à parte, nunca somado. */
      overdue: number;
      exact: ExactValue;
    };

/**
 * Projeção LINEAR: ritmo = realizado ÷ dias decorridos; projeção = ritmo ×
 * dias do período. Indisponível antes do `minElapsedDays`-ésimo dia contável
 * (padrão: 3º dia útil) — exceto quando o período inteiro já decorreu, em que
 * a "projeção" é o próprio realizado.
 */
export function linearForecast(input: {
  realized: number;
  elapsedDays: number;
  totalDays: number;
  minElapsedDays?: number;
}): Forecast {
  const minElapsedDays =
    input.minElapsedDays ?? GOAL_LIMITS.minElapsedDaysForLinearForecast;
  assertBaseUnit(input.realized, "Realizado");
  assertBaseUnit(input.elapsedDays, "Dias decorridos");
  assertBaseUnit(input.totalDays, "Dias do período");
  if (input.elapsedDays > input.totalDays) {
    throw new RangeError("Dias decorridos maiores que os dias do período.");
  }
  if (input.totalDays === 0) {
    return {
      kind: "LINEAR",
      available: false,
      reason: "NO_DAYS",
      minElapsedDays,
    };
  }
  const fullyElapsed = input.elapsedDays === input.totalDays;
  if (input.elapsedDays < minElapsedDays && !fullyElapsed) {
    return {
      kind: "LINEAR",
      available: false,
      reason: "TOO_EARLY",
      minElapsedDays,
    };
  }
  const exact = {
    numerator: input.realized * input.totalDays,
    denominator: input.elapsedDays,
  };
  return {
    kind: "LINEAR",
    available: true,
    value: roundDiv(exact.numerator, exact.denominator),
    pacePerDay: roundDiv(input.realized, input.elapsedDays),
    pacePerDayTenths: roundDiv(input.realized * 10, input.elapsedDays),
    exact,
  };
}

/**
 * Projeção de CARTEIRA (receita recebida): recebido + saldo das faturas que
 * vencem até o fim do período — "se pagas em dia". O vencido e não pago fica
 * à parte e não é somado: contar com ele seria otimismo sem base.
 */
export function portfolioForecast(input: {
  received: number;
  openDueUntilPeriodEnd: number;
  overdue: number;
}): Forecast {
  assertBaseUnit(input.received, "Recebido");
  assertBaseUnit(input.openDueUntilPeriodEnd, "A receber no período");
  assertBaseUnit(input.overdue, "Vencido");
  const value = input.received + input.openDueUntilPeriodEnd;
  return {
    kind: "PORTFOLIO",
    available: true,
    value,
    received: input.received,
    openDueUntilPeriodEnd: input.openDueUntilPeriodEnd,
    overdue: input.overdue,
    exact: { numerator: value, denominator: 1 },
  };
}

// ---------------------------------------------------------------------------
// Status de métrica de SOMA (R$, horas, contagem)
// ---------------------------------------------------------------------------

export const GOAL_STATUSES = [
  "START",
  "ON_TRACK",
  "ATTENTION",
  "OFF_TRACK",
  "ACHIEVED",
  "EXCEEDED",
  "NOT_ACHIEVED",
] as const;
export type GoalStatus = (typeof GOAL_STATUSES)[number];

/**
 * Status, nesta ordem (D10):
 * 1. EXCEEDED — realizado >= 110% da meta;
 * 2. ACHIEVED — realizado >= meta;
 * 3. NOT_ACHIEVED — período encerrado abaixo da meta;
 * 4. START — projeção indisponível (antes do 3º dia útil);
 * 5. ON_TRACK / ATTENTION / OFF_TRACK — projeção >= 95%, >= 80%, < 80%.
 * Comparações em inteiros, sobre a projeção EXATA (fração). Meta zero:
 * ACHIEVED sem realizado, EXCEEDED com qualquer realizado.
 */
export function classifyGoalStatus(input: {
  target: number;
  realized: number;
  forecast: Forecast;
  periodEnded: boolean;
}): GoalStatus {
  const { target, realized, forecast } = input;
  assertBaseUnit(target, "Meta");
  assertBaseUnit(realized, "Realizado");
  if (target === 0) return realized > 0 ? "EXCEEDED" : "ACHIEVED";
  if (realized * 100 >= target * GOAL_LIMITS.exceededPercent) return "EXCEEDED";
  if (realized >= target) return "ACHIEVED";
  if (input.periodEnded) return "NOT_ACHIEVED";
  if (!forecast.available) return "START";
  const { numerator, denominator } = forecast.exact;
  const projected = numerator * 100;
  if (projected >= target * GOAL_LIMITS.onTrackForecastPercent * denominator) {
    return "ON_TRACK";
  }
  if (
    projected >=
    target * GOAL_LIMITS.attentionForecastPercent * denominator
  ) {
    return "ATTENTION";
  }
  return "OFF_TRACK";
}

// ---------------------------------------------------------------------------
// Mês, semana e hoje
// ---------------------------------------------------------------------------

export type RequiredPace =
  | { state: "OPEN"; perDay: number; perDayTenths: number; days: number }
  /** Hoje não é dia contável: o ritmo vale a partir do próximo. */
  | {
      state: "FROM_NEXT_COUNTED_DAY";
      perDay: number;
      perDayTenths: number;
      days: number;
      nextCountedDayKey: string | null;
    }
  /** Não sobra dia contável no período: falta `remaining`, sem ritmo. */
  | { state: "NO_DAYS_LEFT"; remaining: number }
  | { state: "PERIOD_ENDED" };

export type TodayGoal =
  | {
      state: "OPEN";
      /** Meta de hoje, fixada no começo do dia (arredondada para cima). */
      target: number;
      targetTenths: number;
      done: number;
      remaining: number;
    }
  | { state: "NOT_A_COUNTED_DAY"; nextCountedDayKey: string | null }
  | { state: "NO_DAYS_LEFT" }
  | { state: "PERIOD_ENDED" };

export interface MonthlyGoalInput {
  targetOriginal: number;
  targetRequired: number;
  /** Realizado do mês até agora. */
  realized: number;
  /** Realizado do mês até o fim de ontem (fuso da empresa). */
  realizedBeforeToday: number;
  days: PeriodDays;
  /** Métrica de carteira (receita recebida); sem isto, projeção linear. */
  portfolio?: {
    received: number;
    openDueUntilPeriodEnd: number;
    overdue: number;
  };
  minElapsedDays?: number;
}

export interface MonthlyGoalProgress {
  targetOriginal: number;
  /** A meta operativa do mês. */
  targetRequired: number;
  realized: number;
  /** Falta para a meta necessária (0 quando atingida). */
  remaining: number;
  /** Realizado ÷ meta necessária, em pontos-base; `null` com meta zero. */
  percentBps: number | null;
  forecast: Forecast;
  /** Projeção − meta necessária (negativo = abaixo); `null` sem projeção. */
  gap: number | null;
  /** Necessário por dia contável daqui até o fim do mês (recomendação). */
  requiredPerDay: RequiredPace;
  today: TodayGoal;
  status: GoalStatus;
}

function assertRealizedSplit(realized: number, before: number, label: string) {
  assertBaseUnit(realized, "Realizado");
  assertBaseUnit(before, label);
  if (before > realized) {
    throw new RangeError(`${label} maior que o realizado do período.`);
  }
}

function requiredPace(
  target: number,
  realized: number,
  realizedBeforeToday: number,
  days: PeriodDays,
): RequiredPace {
  if (days.periodEnded) return { state: "PERIOD_ENDED" };
  const remainingNow = Math.max(0, target - realized);
  if (days.remainingDaysIncludingToday === 0) {
    return { state: "NO_DAYS_LEFT", remaining: remainingNow };
  }
  if (days.todayIsCountedDay) {
    const base = Math.max(0, target - realizedBeforeToday);
    return {
      state: "OPEN",
      ...requiredPerDay(base, days.remainingDaysIncludingToday),
      days: days.remainingDaysIncludingToday,
    };
  }
  return {
    state: "FROM_NEXT_COUNTED_DAY",
    ...requiredPerDay(remainingNow, days.remainingDaysIncludingToday),
    days: days.remainingDaysIncludingToday,
    nextCountedDayKey: days.nextCountedDayKey,
  };
}

/**
 * Meta de HOJE: max(0, meta necessária − realizado antes de hoje) ÷ dias
 * contáveis restantes (hoje incluso), para cima. Falta hoje: max(0, meta de
 * hoje − feito hoje). Fixa durante o dia: produzir hoje reduz a falta, não a
 * meta.
 */
export function todayGoal(input: {
  target: number;
  realized: number;
  realizedBeforeToday: number;
  days: PeriodDays;
}): TodayGoal {
  const { days } = input;
  assertBaseUnit(input.target, "Meta");
  assertRealizedSplit(
    input.realized,
    input.realizedBeforeToday,
    "Realizado antes de hoje",
  );
  if (days.periodEnded) return { state: "PERIOD_ENDED" };
  if (days.remainingDaysIncludingToday === 0) return { state: "NO_DAYS_LEFT" };
  if (!days.todayIsCountedDay) {
    return {
      state: "NOT_A_COUNTED_DAY",
      nextCountedDayKey: days.nextCountedDayKey,
    };
  }
  const base = Math.max(0, input.target - input.realizedBeforeToday);
  const { perDay, perDayTenths } = requiredPerDay(
    base,
    days.remainingDaysIncludingToday,
  );
  const done = input.realized - input.realizedBeforeToday;
  return {
    state: "OPEN",
    target: perDay,
    targetTenths: perDayTenths,
    done,
    remaining: Math.max(0, perDay - done),
  };
}

export function monthlyGoalProgress(
  input: MonthlyGoalInput,
): MonthlyGoalProgress {
  const { days } = input;
  assertBaseUnit(input.targetOriginal, "Meta original");
  assertBaseUnit(input.targetRequired, "Meta necessária");
  assertRealizedSplit(
    input.realized,
    input.realizedBeforeToday,
    "Realizado antes de hoje",
  );

  const forecast = input.portfolio
    ? portfolioForecast(input.portfolio)
    : linearForecast({
        realized: input.realized,
        elapsedDays: days.elapsedDays,
        totalDays: days.totalDays,
        minElapsedDays: input.minElapsedDays,
      });

  return {
    targetOriginal: input.targetOriginal,
    targetRequired: input.targetRequired,
    realized: input.realized,
    remaining: Math.max(0, input.targetRequired - input.realized),
    percentBps: percentBps(input.realized, input.targetRequired),
    forecast,
    gap: forecast.available ? forecast.value - input.targetRequired : null,
    requiredPerDay: requiredPace(
      input.targetRequired,
      input.realized,
      input.realizedBeforeToday,
      days,
    ),
    today: todayGoal({
      target: input.targetRequired,
      realized: input.realized,
      realizedBeforeToday: input.realizedBeforeToday,
      days,
    }),
    status: classifyGoalStatus({
      target: input.targetRequired,
      realized: input.realized,
      forecast,
      periodEnded: days.periodEnded,
    }),
  };
}

/** Semana (segunda a domingo) já recortada ao mês — ver `./calendar.ts`. */
export interface WeekDays {
  totalDays: number;
  elapsedDays: number;
  remainingDaysIncludingToday: number;
  /** Dias contáveis do mês do 1º dia da semana (recortada) até o fim do mês. */
  monthRemainingDaysAtWeekStart: number;
}

export interface WeeklyGoalProgress {
  state: "OPEN" | "NO_DAYS_IN_WEEK";
  /** Meta da semana, fixada no começo dela (arredondada para cima). */
  target: number;
  targetTenths: number;
  /** Realizado da semana até agora. */
  realized: number;
  remaining: number;
  forecast: Forecast;
  status: GoalStatus;
}

/**
 * Meta da SEMANA: max(0, meta necessária do mês − realizado antes da semana)
 * ÷ dias contáveis restantes no início da semana × dias contáveis da semana
 * (dentro do mês), para cima. Dia da semana que cai em outro mês não entra:
 * pertence à meta daquele mês.
 */
export function weeklyGoalProgress(input: {
  targetRequired: number;
  realizedBeforeWeek: number;
  /** Realizado do mês até agora (a semana é a diferença). */
  realized: number;
  week: WeekDays;
  minElapsedDays?: number;
}): WeeklyGoalProgress {
  const { week } = input;
  assertBaseUnit(input.targetRequired, "Meta necessária");
  assertRealizedSplit(
    input.realized,
    input.realizedBeforeWeek,
    "Realizado antes da semana",
  );
  const realizedWeek = input.realized - input.realizedBeforeWeek;
  const forecast = linearForecast({
    realized: realizedWeek,
    elapsedDays: week.elapsedDays,
    totalDays: week.totalDays,
    minElapsedDays: input.minElapsedDays,
  });

  if (week.totalDays === 0) {
    return {
      state: "NO_DAYS_IN_WEEK",
      target: 0,
      targetTenths: 0,
      realized: realizedWeek,
      remaining: 0,
      forecast,
      status: classifyGoalStatus({
        target: 0,
        realized: realizedWeek,
        forecast,
        periodEnded: false,
      }),
    };
  }

  const base = Math.max(0, input.targetRequired - input.realizedBeforeWeek);
  const target = ceilDiv(
    base * week.totalDays,
    week.monthRemainingDaysAtWeekStart,
  );
  const targetTenths = ceilDiv(
    base * week.totalDays * 10,
    week.monthRemainingDaysAtWeekStart,
  );
  return {
    state: "OPEN",
    target,
    targetTenths,
    realized: realizedWeek,
    remaining: Math.max(0, target - realizedWeek),
    forecast,
    status: classifyGoalStatus({
      target,
      realized: realizedWeek,
      forecast,
      periodEnded: false,
    }),
  };
}

// ---------------------------------------------------------------------------
// Métrica de TAXA (conversão, SLA, ticket) — nunca misturada com SOMA
// ---------------------------------------------------------------------------

export interface RateSample {
  numerator: number;
  denominator: number;
}

export interface SampleLimits {
  minDenominator?: number;
  minNumerator?: number;
}

export function isSampleSufficient(
  sample: RateSample,
  limits: SampleLimits = {},
): boolean {
  assertBaseUnit(sample.numerator, "Numerador da amostra");
  assertBaseUnit(sample.denominator, "Denominador da amostra");
  return (
    sample.denominator >=
      (limits.minDenominator ?? GOAL_LIMITS.minSampleDenominator) &&
    sample.numerator >= (limits.minNumerator ?? GOAL_LIMITS.minSampleNumerator)
  );
}

/** Taxa da amostra em pontos-base, truncada; `null` sem denominador. */
export function rateBps(sample: RateSample): number | null {
  return percentBps(sample.numerator, sample.denominator);
}

export type RatioGoalStatus =
  | "ACHIEVED"
  | "ATTENTION"
  | "OFF_TRACK"
  | "INSUFFICIENT_SAMPLE";

/**
 * Métrica de TAXA: compara o valor atual com o alvo, sem ritmo diário nem
 * projeção (taxa não se soma por dia). `current` e `target` na mesma unidade
 * (bps para percentual, centavos para ticket). Amostra abaixo do mínimo:
 * INSUFFICIENT_SAMPLE, nunca um status inventado. Maior é melhor.
 */
export function classifyRatioGoal(input: {
  current: number;
  target: number;
  sample: RateSample;
  limits?: SampleLimits;
}): RatioGoalStatus {
  assertBaseUnit(input.current, "Valor atual");
  assertBaseUnit(input.target, "Alvo");
  if (!isSampleSufficient(input.sample, input.limits)) {
    return "INSUFFICIENT_SAMPLE";
  }
  if (input.current >= input.target) return "ACHIEVED";
  if (input.current * 100 >= input.target * GOAL_LIMITS.ratioAttentionPercent) {
    return "ATTENTION";
  }
  return "OFF_TRACK";
}

// ---------------------------------------------------------------------------
// Funil reverso
// ---------------------------------------------------------------------------

export type FunnelStep = "SALES" | "PROPOSALS" | "LEADS";

export interface ReverseFunnelInput {
  /** Falta em R$ (centavos). Informe isto OU `remainingSales`. */
  remainingRevenue?: number;
  /** Ticket médio em centavos; `null` = sem fonte confiável (D3). */
  averageTicket?: number | null;
  /** Falta em vendas (meta de contagem). */
  remainingSales?: number;
  /** Amostra proposta → venda (vendas / propostas da janela). */
  proposalToSale: RateSample | null;
  /** Amostra lead → proposta (propostas / leads da janela). */
  leadToProposal: RateSample | null;
  limits?: SampleLimits;
}

export interface ReverseFunnelResult {
  requiredSales: number | null;
  requiredProposals: number | null;
  requiredLeads: number | null;
  /** Etapa em que a cadeia parou; `null` = cadeia completa. */
  stoppedAt: FunnelStep | null;
  reason: "NO_RELIABLE_TICKET" | "INSUFFICIENT_SAMPLE" | null;
  proposalToSaleBps: number | null;
  leadToProposalBps: number | null;
}

/**
 * Volume necessário em cada etapa, para cima, a partir de taxas HISTÓRICAS
 * reais (`numerador / denominador` da janela). Amostra com denominador < 20
 * ou numerador < 5 para a cadeia ali: "dados insuficientes", nunca uma taxa
 * inventada. Taxa acima de 100% (a etapa seguinte recebeu entradas que não
 * passaram pela anterior — ex.: venda self-service sem proposta) é limitada a
 * 100%: o funil nunca pede menos propostas do que vendas.
 */
export function reverseFunnel(input: ReverseFunnelInput): ReverseFunnelResult {
  const hasRevenue = input.remainingRevenue !== undefined;
  const hasSales = input.remainingSales !== undefined;
  if (hasRevenue === hasSales) {
    throw new RangeError("Informe remainingRevenue OU remainingSales.");
  }
  const base: ReverseFunnelResult = {
    requiredSales: null,
    requiredProposals: null,
    requiredLeads: null,
    stoppedAt: null,
    reason: null,
    proposalToSaleBps: input.proposalToSale
      ? rateBps(input.proposalToSale)
      : null,
    leadToProposalBps: input.leadToProposal
      ? rateBps(input.leadToProposal)
      : null,
  };

  let sales: number;
  if (hasSales) {
    assertBaseUnit(input.remainingSales as number, "Vendas restantes");
    sales = input.remainingSales as number;
  } else {
    const revenue = input.remainingRevenue as number;
    assertBaseUnit(revenue, "Receita restante");
    if (revenue === 0) {
      sales = 0;
    } else {
      const ticket = input.averageTicket;
      if (ticket == null || ticket <= 0) {
        return { ...base, stoppedAt: "SALES", reason: "NO_RELIABLE_TICKET" };
      }
      assertPositiveInt(ticket, "Ticket médio");
      sales = ceilDiv(revenue, ticket);
    }
  }

  const step = (required: number, sample: RateSample | null): number | null => {
    if (required === 0) return 0;
    if (!sample || !isSampleSufficient(sample, input.limits)) return null;
    const numerator = Math.min(sample.numerator, sample.denominator);
    return ceilDiv(required * sample.denominator, numerator);
  };

  const proposals = step(sales, input.proposalToSale);
  if (proposals === null) {
    return {
      ...base,
      requiredSales: sales,
      stoppedAt: "PROPOSALS",
      reason: "INSUFFICIENT_SAMPLE",
    };
  }
  const leads = step(proposals, input.leadToProposal);
  if (leads === null) {
    return {
      ...base,
      requiredSales: sales,
      requiredProposals: proposals,
      stoppedAt: "LEADS",
      reason: "INSUFFICIENT_SAMPLE",
    };
  }
  return {
    ...base,
    requiredSales: sales,
    requiredProposals: proposals,
    requiredLeads: leads,
  };
}
