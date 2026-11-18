"use client";

import { MONTH_OPTIONS } from "@backend/lib/financeiro/format";

const SELECT =
  "rounded-lg border border-white/10 bg-navy-950/60 px-3 py-1.5 text-sm text-white focus:border-orange-400/60 focus:outline-none";

/** Anos oferecidos quando a tela não tem uma lista própria: 4 para trás e 1 à frente. */
export function defaultYears(now = new Date()): string[] {
  const y = now.getFullYear();
  return Array.from({ length: 6 }, (_, i) => String(y + 1 - i));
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
