/**
 * Presets de prazo — dados puros, sem React, sem fetch/DB.
 *
 * Moravam em `ui/DateShortcuts.tsx`, e o backend (`planejamentos/complexity.ts`)
 * importava de um componente de interface só para ler esta lista. A direção
 * correta é a inversa: o dado vive aqui e o componente reexporta, então
 * nenhum consumidor de `DateShortcuts` precisou mudar.
 */

export interface DateShortcutPreset {
  label: string;
  /** Dias somados a `baseDate` (mutuamente exclusivo com `months`). */
  days?: number;
  /** Meses somados a `baseDate` — usa `addMonths` (clampa overflow de mês,
   *  ex.: 31/jan + 1 mês = 28/fev). */
  months?: number;
}

/** Presets padrão pra prazo de Tarefa — mesma lista em formulário manual,
 *  reuniões e projetos (fonte única, ver `DateShortcuts.tsx`). */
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
