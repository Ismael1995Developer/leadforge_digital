"use client";

import { MONTH_OPTIONS } from "@backend/lib/financeiro/format";

const SELECT =
  "rounded-lg border border-white/10 bg-navy-950/60 px-3 py-1.5 text-sm text-white focus:border-orange-400/60 focus:outline-none";

/** Anos à frente oferecidos no espaço Particular (pedido do dono, 2026-12-14). */
export const PARTICULAR_YEARS_AHEAD = 2;

/**
 * Anos oferecidos quando a tela não tem uma lista própria: 4 para trás e
 * `ahead` à frente. Parte da data de hoje, então a lista anda sozinha na
 * virada do ano.
 */
export function defaultYears(now = new Date(), ahead = 1): string[] {
  const y = now.getFullYear();
  return Array.from({ length: 5 + ahead }, (_, i) => String(y + ahead - i));
}

/**
 * Filtro de período do Financeiro (mês e ano do vencimento), extraído do
 * Financeiro na Feature-045.5 para servir também a Cobranças e Planejamento.
 * Sem `month` (undefined), só o ano aparece. Valor "" = todos.
 */
export function PeriodoFiltro({
  month,
  year,
  years = defaultYears(),
  onMonthChange,
  onYearChange,
  className = "",
}: {
  month?: string;
  year: string;
  years?: string[];
  onMonthChange?: (month: string) => void;
  onYearChange: (year: string) => void;
  className?: string;
}) {
  return (
    <div className={`flex items-center gap-2 ${className}`}>
      {month !== undefined && onMonthChange ? (
        <select
          aria-label="Mês"
          value={month}
          onChange={(e) => onMonthChange(e.target.value)}
          className={SELECT}
        >
          <option value="" className="bg-navy-950">
            Todos os meses
          </option>
          {MONTH_OPTIONS.map((label, idx) => (
            <option
              key={label}
              value={String(idx + 1).padStart(2, "0")}
              className="bg-navy-950"
            >
              {label}
            </option>
          ))}
        </select>
      ) : null}
      <select
        aria-label="Ano"
        value={year}
        onChange={(e) => onYearChange(e.target.value)}
        className={SELECT}
      >
        <option value="" className="bg-navy-950">
          Todos os anos
        </option>
        {years.map((y) => (
          <option key={y} value={y} className="bg-navy-950">
            {y}
          </option>
        ))}
      </select>
    </div>
  );
}
