"use client";

import type { RefObject } from "react";
import {
  addCalendarMonths,
  addDays,
  toDateInputValue,
} from "@backend/lib/shared/dates";
import { zonedDate } from "@backend/lib/usuarios/classify-hours";
import { DEFAULT_TIMEZONE } from "@backend/lib/usuarios/schedule";

export interface DateShortcutPreset {
  label: string;
  /** Dias somados a `baseDate` (mutuamente exclusivo com `months`). */
  days?: number;
  /** Meses somados a `baseDate` — usa `addMonths` (clampa overflow de mês,
   *  ex.: 31/jan + 1 mês = 28/fev). */
  months?: number;
}

/**
 * "Hoje" no calendário de `DEFAULT_TIMEZONE` (America/Sao_Paulo — mesmo
 * fuso da operação usado em classify-hours.ts/overdue-reminder.ts), não o
 * fuso do browser/SO de quem está com o formulário aberto. Reaproveita
 * `zonedDate` (já usado pela jornada/cronômetro) em vez de confiar em
 * `new Date()` puro — um colaborador com o relógio do notebook errado ou
 * viajando fora do fuso da operação ainda vê "Hoje"/"Amanhã" corretos pro
 * calendário de SP. Resultado é um `Date` local (`year, month-1, day`) —
 * só o trio ano/mês/dia importa daqui pra frente, `addDays`/`addMonths`
 * operam em cima dele com aritmética de calendário pura.
 */
function todayInDefaultTimezone(): Date {
  const { year, month, day } = zonedDate(new Date(), DEFAULT_TIMEZONE);
  return new Date(year, month - 1, day);
}

/**
 * Atalhos de prazo em pills — evita abrir o calendário pra prazos comuns.
 * Reutilizável (props parametrizam os presets): mesmo componente usado no
 * formulário de Tarefa, no encerramento de Reunião (tarefas own/group) e no
 * Planejamento de Projeto (duração) — uma implementação só, nunca três.
 * Cálculo em `addDays`/`addMonths` (Back_end/src/lib/shared/dates.ts,
 * Back_end/src/lib/shared/recurrence.ts), sem duplicar aritmética de data.
 */
export function DateShortcuts({
  presets,
  baseDate,
  onPick,
  customInputRef,
}: {
  presets: DateShortcutPreset[];
  /** Data de referência pro cálculo — default: "hoje" em
   *  `DEFAULT_TIMEZONE` (ver `todayInDefaultTimezone`), não `new Date()`
   *  puro. Só passe algo aqui quando a referência precisar ser outra data
   *  (ex.: início de um plano de projeto já escolhido). */
  baseDate?: Date;
  onPick: (iso: string) => void;
  /** Ref do `<input type="date">` associado — "Personalizado" só foca nele. */
  customInputRef?: RefObject<HTMLInputElement | null>;
}) {
  const pillCls =
    "rounded-full border border-white/10 px-2.5 py-1 text-xs font-medium text-navy-100/60 transition-colors hover:border-emerald-400/40 hover:bg-emerald-400/10 hover:text-emerald-200";

  return (
    <div className="flex flex-wrap gap-1.5">
      {presets.map((p) => (
        <button
          type="button"
          key={p.label}
          className={pillCls}
          onClick={() => {
            const base = baseDate ?? todayInDefaultTimezone();
            const target =
              p.months !== undefined
                ? addCalendarMonths(base, p.months)
                : addDays(base, p.days ?? 0);
            onPick(toDateInputValue(target));
          }}
        >
          {p.label}
        </button>
      ))}
      <button
        type="button"
        className={pillCls}
        onClick={() => customInputRef?.current?.focus()}
      >
        Personalizado
      </button>
    </div>
  );
}

/** Presets padrão pra prazo de Tarefa — mesma lista em formulário manual,
 *  reuniões e projetos (fonte única, ver topo do arquivo). */
export const TASK_DATE_PRESETS: DateShortcutPreset[] = [
  { label: "Hoje", days: 0 },
  { label: "Amanhã", days: 1 },
  { label: "3 dias", days: 3 },
  { label: "5 dias", days: 5 },
  { label: "7 dias", days: 7 },
  { label: "15 dias", days: 15 },
];

/** Presets padrão de duração pra plano de Projeto. */
export const PROJECT_DURATION_PRESETS: DateShortcutPreset[] = [
  { label: "7 dias", days: 7 },
  { label: "15 dias", days: 15 },
  { label: "1 mês", months: 1 },
  { label: "2 meses", months: 2 },
];
