/**
 * Formatação e entrada da tela de Metas (GOALS.4) — só apresentação.
 *
 * Nenhuma regra de meta mora aqui: realizado, necessária, projeção e status
 * chegam prontos da API (`/api/painel/configuracoes/metas/*`). Este arquivo
 * converte a unidade-base (centavos, minutos, unidades) em texto e o texto
 * digitado de volta na unidade-base.
 */

import type { GoalRevisionKind } from "@prisma/client";
import {
  formatCurrencyInput,
  formatCurrencyValue,
} from "@backend/lib/currency";
import {
  formatGoalValue,
  type GoalUnit,
} from "@backend/lib/goals/metrics-meta";
import type { GoalRevisionChanges } from "@backend/lib/goals/plan";

/** Teto do `INTEGER` do Postgres — o mesmo da validação do servidor. */
const TARGET_MAX = 2_147_483_647;

export const MONTH_LABELS = [
  "Jan",
  "Fev",
  "Mar",
  "Abr",
  "Mai",
  "Jun",
  "Jul",
  "Ago",
  "Set",
  "Out",
  "Nov",
  "Dez",
];

export const UNIT_LABELS: Record<GoalUnit, string> = {
  CENTS: "R$",
  MINUTES: "horas",
  COUNT: "quantidade",
};

const brl = new Intl.NumberFormat("pt-BR", {
  style: "currency",
  currency: "BRL",
  minimumFractionDigits: 0,
  maximumFractionDigits: 2,
});

/** Valor na unidade-base → texto: "R$ 120.000", "92h43", "1.200". */
export function formatValue(unit: GoalUnit, value: number): string {
  if (unit === "CENTS") return brl.format(value / 100);
  return formatGoalValue(unit, value);
}

// `minimumFractionDigits: 0` explícito: no ICU do Node 20 (CI e imagem) o
// mínimo herdado da moeda vira "R$ 0,0" / "R$ 950,0".
const brlCompact = new Intl.NumberFormat("pt-BR", {
  style: "currency",
  currency: "BRL",
  notation: "compact",
  minimumFractionDigits: 0,
  maximumFractionDigits: 1,
});

const countCompact = new Intl.NumberFormat("pt-BR", {
  notation: "compact",
  maximumFractionDigits: 1,
});

/** Marca de eixo curta, sem cortar na borda: "R$ 23,4 mil", "120h", "1,2 mil". */
export function formatAxisValue(unit: GoalUnit, value: number): string {
  if (unit === "CENTS") return brlCompact.format(value / 100);
  if (unit === "MINUTES") return `${Math.round(value / 60)}h`;
  return countCompact.format(value);
}

/** Ritmo por dia: contagem em décimos ("0,5"); R$ e horas pela unidade. */
export function formatPerDay(
  unit: GoalUnit,
  perDay: number,
  perDayTenths: number,
): string {
  if (unit === "COUNT") {
    return (perDayTenths / 10).toLocaleString("pt-BR", {
      maximumFractionDigits: 1,
    });
  }
  return formatValue(unit, perDay);
}

/** Pontos-base → "52%" (truncado, como o servidor). */
export function formatPercent(bps: number | null): string {
  return bps === null ? "—" : `${Math.floor(bps / 100)}%`;
}

/** "2026-10-26" → "26/10". */
export function formatDayKey(dateKey: string): string {
  const [, month, day] = dateKey.split("-");
  return `${day}/${month}`;
}

export function formatDateTime(iso: string, timeZone: string): string {
  return new Intl.DateTimeFormat("pt-BR", {
    dateStyle: "short",
    timeStyle: "short",
    timeZone,
  }).format(new Date(iso));
}

export const INPUT_HINTS: Record<GoalUnit, string> = {
  CENTS: "Valor em reais, ex.: 120.000,00",
  MINUTES: "Horas ou horas:minutos, ex.: 1920 ou 160:30",
  COUNT: "Número inteiro, ex.: 120",
};

/** Placeholder curto: a dica completa fica visível embaixo do campo. */
export const INPUT_PLACEHOLDERS: Record<GoalUnit, string> = {
  CENTS: "120.000,00",
  MINUTES: "1920 ou 160:30",
  COUNT: "120",
};

/** Máscara enquanto digita: só R$ tem máscara (dígitos como centavos). */
export function maskInput(unit: GoalUnit, raw: string): string {
  return unit === "CENTS" ? formatCurrencyInput(raw) : raw;
}

/** Valor atual da meta → texto do campo de edição. */
export function inputFromValue(unit: GoalUnit, value: number): string {
  if (unit === "CENTS") return formatCurrencyValue(value / 100);
  if (unit === "MINUTES") {
    const minutes = value % 60;
    const hours = Math.floor(value / 60);
    return minutes
      ? `${hours}:${String(minutes).padStart(2, "0")}`
      : `${hours}`;
  }
  return String(value);
}

export type ParsedInput =
  | { ok: true; value: number }
  | { ok: false; error: string };

/** Texto digitado → unidade-base. Só sintaxe; regra de meta é do servidor. */
export function parseInput(unit: GoalUnit, raw: string): ParsedInput {
  const text = raw.trim();
  if (!text) return { ok: false, error: "Informe a meta anual." };
  let value: number;
  if (unit === "CENTS") {
    const digits = text.replace(/\D/g, "");
    if (!digits) return { ok: false, error: "Informe um valor em reais." };
    value = Number(digits);
  } else if (unit === "MINUTES") {
    const match = /^(\d{1,8})(?:\s*[:h]\s*(\d{1,2})?)?\s*(?:min)?$/i.exec(text);
    const minutes = match?.[2] ? Number(match[2]) : 0;
    if (!match || minutes >= 60) {
      return {
        ok: false,
        error: "Use horas ou horas:minutos — ex.: 1920 ou 160:30.",
      };
    }
    value = Number(match[1]) * 60 + minutes;
  } else {
    if (!/^\d[\d.]*$/.test(text)) {
      return { ok: false, error: "Use um número inteiro, sem casas decimais." };
    }
    value = Number(text.replace(/\./g, ""));
  }
  if (!Number.isSafeInteger(value) || value > TARGET_MAX) {
    return { ok: false, error: "Meta grande demais." };
  }
  return { ok: true, value };
}

export interface RevisionText {
  title: string;
  lines: string[];
}

const REVISION_TITLES: Record<GoalRevisionKind, string> = {
  CREATED: "Meta criada",
  TARGET_CHANGED: "Meta anual alterada",
  DISTRIBUTION_CHANGED: "Distribuição alterada",
  ARCHIVED: "Meta arquivada",
  ACTIVE_FROM_CHANGED: "Início do ano de metas alterado",
};

const MONTH_NAMES = MONTH_LABELS.map((m) => m.toLowerCase());

/** Revisão → texto legível, só com o que o servidor gravou. */
export function describeRevision(
  kind: GoalRevisionKind,
  changes: GoalRevisionChanges,
  unit: GoalUnit,
): RevisionText {
  const lines: string[] = [];
  const annual = changes.fields.find((f) => f.field === "annualTarget");
  if (kind === "CREATED" && typeof annual?.to === "number") {
    lines.push(`Meta anual: ${formatValue(unit, annual.to)}`);
  }
  if (
    kind === "TARGET_CHANGED" &&
    typeof annual?.from === "number" &&
    typeof annual?.to === "number"
  ) {
    lines.push(
      `${formatValue(unit, annual.from)} → ${formatValue(unit, annual.to)}`,
    );
    const redistributed = changes.months?.length ?? 0;
    if (redistributed > 0) {
      lines.push(
        redistributed === 1
          ? "1 mês aberto redistribuído."
          : `${redistributed} meses abertos redistribuídos.`,
      );
    }
    if (changes.lockedMonths?.length) {
      lines.push(
        `Meses encerrados preservados: ${changes.lockedMonths
          .map((m) => MONTH_NAMES[m - 1])
          .join(", ")}.`,
      );
    }
  }
  if (kind === "ACTIVE_FROM_CHANGED" && changes.activeFromMonth) {
    const { from, to } = changes.activeFromMonth;
    lines.push(
      `Metas passam a valer a partir de ${MONTH_NAMES[to - 1]} (antes: ${MONTH_NAMES[from - 1]}).`,
    );
    if (changes.inactiveMonths?.length) {
      lines.push(
        `Meses fora da operação: ${changes.inactiveMonths
          .map((m) => MONTH_NAMES[m - 1])
          .join(", ")}.`,
      );
    }
    const redistributed = changes.months?.length ?? 0;
    if (redistributed > 0) {
      lines.push(
        redistributed === 1
          ? "1 mês redistribuído."
          : `${redistributed} meses redistribuídos.`,
      );
    }
  }
  return { title: REVISION_TITLES[kind], lines };
}
