/**
 * Textos das metas no Dashboard e no Meu Dia (GOALS.6) — só apresentação.
 *
 * Nenhum número nasce aqui: meta necessária, realizado, falta, projeção, hoje
 * e semana chegam prontos de `/api/painel/metas/progresso`. Este arquivo só
 * escolhe a FRASE (com a formatação da tela de Configurações) para cada
 * estado que o motor devolve.
 */

import type { GoalOverviewItem } from "@backend/lib/goals/overview";
import {
  formatPerDay,
  formatValue,
} from "@frontend/components/panel/configuracoes/metas/goal-format";

const isDone = (item: GoalOverviewItem) =>
  item.status === "ACHIEVED" || item.status === "EXCEEDED";

const perDayWord = (item: GoalOverviewItem) =>
  item.dayType === "BUSINESS" ? "dia útil" : "dia";

/** "Meta atingida." ou "Meta superada em 12%." */
export function achievedText(item: GoalOverviewItem): string {
  if (item.status !== "EXCEEDED") return "Meta atingida.";
  if (item.percentBps === null) return "Meta superada.";
  return `Meta superada em ${Math.floor(item.percentBps / 100) - 100}%.`;
}

/** O ritmo necessário por dia, ex.: "R$ 742/dia útil", "0,5/dia útil". */
function perDayText(
  item: GoalOverviewItem,
  perDay: number,
  perDayTenths: number,
): string {
  return `${formatPerDay(item.unit, perDay, perDayTenths)}/${perDayWord(item)}`;
}

/** Contagem com fração (0,5/dia) não é ação literal: vira ritmo da semana. */
function weekTail(item: GoalOverviewItem): string {
  const week = item.week;
  if (!week || week.state !== "OPEN") return "";
  return ` · aproximadamente ${week.target.toLocaleString("pt-BR")} nesta semana`;
}

function isFractionalCount(item: GoalOverviewItem, tenths: number): boolean {
  return item.unit === "COUNT" && tenths % 10 !== 0;
}

/** Faltam X e não há dia restante (nunca divide por zero). */
function noDaysLeftText(item: GoalOverviewItem): string {
  return `Faltam ${formatValue(item.unit, item.remaining)} e não há ${
    item.dayType === "BUSINESS" ? "dias úteis" : "dias"
  } restantes neste mês.`;
}

/**
 * A linha de ritmo do card: o que o motor manda para hoje. `null` quando o
 * mês acabou (nada a pedir).
 */
export function paceText(item: GoalOverviewItem): string | null {
  if (isDone(item)) return achievedText(item);
  const pace = item.requiredPerDay;
  switch (pace.state) {
    case "OPEN": {
      const base = perDayText(item, pace.perDay, pace.perDayTenths);
      return `Hoje: ${base}${isFractionalCount(item, pace.perDayTenths) ? weekTail(item) : ""}`;
    }
    case "FROM_NEXT_COUNTED_DAY":
      return `Ritmo a partir do próximo dia útil: ${perDayText(
        item,
        pace.perDay,
        pace.perDayTenths,
      )}`;
    case "NO_DAYS_LEFT":
      return noDaysLeftText(item);
    case "PERIOD_ENDED":
      return null;
  }
}

const plural = (n: number, one: string, many: string) =>
  `${n.toLocaleString("pt-BR")} ${n === 1 ? one : many}`;

/** O que fazer em ação concreta, por métrica. `n` já na unidade-base. */
function actionText(item: GoalOverviewItem, n: number): string {
  switch (item.metric) {
    case "NEW_LEADS":
      return `gerar ${plural(n, "novo lead", "novos leads")}`;
    case "PROPOSALS_SENT":
      return `enviar ${plural(n, "proposta", "propostas")}`;
    case "SALES_COUNT":
      return `conquistar ${plural(n, "venda", "vendas")}`;
    case "REVENUE_RECEIVED":
      return `receber ${formatValue(item.unit, n)}`;
    case "HOURS_BILLABLE":
      return `registrar ${formatValue(item.unit, n)} faturáveis`;
    case "BILLABLE_VALUE":
      return `gerar ${formatValue(item.unit, n)} em valor faturável`;
  }
}

export interface TodayLine {
  /** `action` = há o que fazer hoje; `info` = estado (atingida, sem dia útil). */
  tone: "action" | "done" | "info";
  text: string;
}

/**
 * "O que preciso fazer hoje para continuar no ritmo?" — uma linha por meta.
 * É cálculo de meta, nunca tarefa. `null` só com o mês encerrado.
 */
export function todayLine(item: GoalOverviewItem): TodayLine | null {
  if (isDone(item)) return { tone: "done", text: achievedText(item) };
  const today = item.today;
  switch (today.state) {
    case "PERIOD_ENDED":
      return null;
    case "NO_DAYS_LEFT":
      return { tone: "info", text: noDaysLeftText(item) };
    case "NOT_A_COUNTED_DAY": {
      const text = paceText(item);
      return text ? { tone: "info", text } : null;
    }
    case "OPEN": {
      if (isFractionalCount(item, today.targetTenths)) {
        return {
          tone: "info",
          text: `${item.label}: ${perDayText(
            item,
            today.target,
            today.targetTenths,
          )}${weekTail(item)}`,
        };
      }
      if (today.target === 0 || today.remaining === 0) {
        return {
          tone: "done",
          text: `Meta de hoje cumprida: ${actionText(item, today.target)}.`,
        };
      }
      const done =
        today.done > 0
          ? ` (já feito hoje: ${formatValue(item.unit, today.done)})`
          : "";
      return {
        tone: "action",
        text: `${actionText(item, today.remaining)}${done}`,
      };
    }
  }
}

/** Posição (0–100) da barra e do marcador de ritmo, só dos bps da API. */
export function barPositions(item: GoalOverviewItem): {
  filled: number;
  expected: number | null;
} {
  const clamp = (bps: number) => Math.min(100, Math.max(0, bps / 100));
  return {
    filled: item.percentBps === null ? 100 : clamp(item.percentBps),
    expected: item.expectedBps === null ? null : clamp(item.expectedBps),
  };
}
