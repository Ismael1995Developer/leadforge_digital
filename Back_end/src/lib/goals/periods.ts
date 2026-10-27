/**
 * Janelas de apuração das metas (GOALS.3) — PURO.
 *
 * Toda janela é `[from, to)` em INSTANTES, montada a partir de dias LOCAIS no
 * fuso da empresa (`zonedTimeToUtc` — o mesmo conversor do fechamento por
 * horas e da Jornada). Nenhum adaptador inventa intervalo: todos recebem uma
 * destas janelas. A semana vem de `monthDayFacts` (`./calendar.ts`), então a
 * regra "segunda a domingo, recortada ao mês" existe num lugar só.
 */

import { shiftDateKey } from "@backend/lib/tickets/business-calendar";
import { zonedTimeToUtc } from "@backend/lib/usuarios/classify-hours";
import { monthKeys, type MonthDayFacts } from "./calendar";

export interface GoalWindow {
  /** Início inclusivo. */
  from: Date;
  /** Fim exclusivo. */
  to: Date;
}

/** Meia-noite local de `dateKey` ("AAAA-MM-DD") em `timeZone`. */
export function startOfLocalDay(dateKey: string, timeZone: string): Date {
  const [y, m, d] = dateKey.split("-").map(Number);
  return zonedTimeToUtc(y, m, d, 0, timeZone);
}

export function isEmptyWindow(window: GoalWindow): boolean {
  return window.to.getTime() <= window.from.getTime();
}

/** O mês inteiro: da meia-noite do dia 1 à meia-noite do dia 1 seguinte. */
export function monthWindow(
  year: number,
  month: number,
  timeZone: string,
): GoalWindow {
  const { startKey, endKey } = monthKeys(year, month);
  return {
    from: startOfLocalDay(startKey, timeZone),
    to: startOfLocalDay(shiftDateKey(endKey, 1), timeZone),
  };
}

/** Meses `fromMonth..toMonth` (inclusivos) do ano, como uma janela só. */
export function monthsWindow(
  year: number,
  fromMonth: number,
  toMonth: number,
  timeZone: string,
): GoalWindow {
  return {
    from: monthWindow(year, fromMonth, timeZone).from,
    to: monthWindow(year, toMonth, timeZone).to,
  };
}

export interface GoalPeriodWindows {
  /**
   * O mês até agora: mês corrente até o FIM de hoje (a mesma janela dos cards
   * de Financeiro › Horas, `currentMonthPeriod`); mês passado inteiro; mês
   * futuro vazio.
   */
  month: GoalWindow;
  /** Do dia 1 até a meia-noite de hoje (fora do mês corrente: = `month`). */
  beforeToday: GoalWindow;
  /** Do dia 1 até a segunda da semana, recortada ao mês (idem). */
  beforeWeek: GoalWindow;
}

/** As três janelas que o motor precisa, a partir dos dias do mês. */
export function goalPeriodWindows(
  facts: MonthDayFacts,
  timeZone: string,
): GoalPeriodWindows {
  const full = monthWindow(facts.year, facts.month, timeZone);
  if (!facts.periodStarted) {
    const empty = { from: full.from, to: full.from };
    return { month: empty, beforeToday: empty, beforeWeek: empty };
  }
  if (facts.periodEnded || !facts.week) {
    return { month: full, beforeToday: full, beforeWeek: full };
  }
  return {
    month: {
      from: full.from,
      to: startOfLocalDay(shiftDateKey(facts.todayKey, 1), timeZone),
    },
    beforeToday: {
      from: full.from,
      to: startOfLocalDay(facts.todayKey, timeZone),
    },
    beforeWeek: {
      from: full.from,
      to: startOfLocalDay(facts.week.startKey, timeZone),
    },
  };
}

/**
 * Meses ANTERIORES a `month` que precisam de apuração ao vivo (os não
 * fechados), agrupados em faixas contíguas — uma consulta por faixa, não uma
 * por mês. Mês fechado fica de fora: vale o snapshot dele.
 */
export function openPreviousMonthRanges(
  month: number,
  closedMonths: ReadonlySet<number>,
): Array<{ fromMonth: number; toMonth: number }> {
  const ranges: Array<{ fromMonth: number; toMonth: number }> = [];
  for (let m = 1; m < month; m++) {
    if (closedMonths.has(m)) continue;
    const last = ranges[ranges.length - 1];
    if (last && last.toMonth === m - 1) last.toMonth = m;
    else ranges.push({ fromMonth: m, toMonth: m });
  }
  return ranges;
}
