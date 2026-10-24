/**
 * Identidade visual do veredito estruturado da fase (Rodada 3) — chip do
 * card de Tarefa (QA/Beta). Mesmo formato de `executors.tsx`: ícone + classe
 * de chip centralizados aqui, nenhum componente decide sozinho. O TEXTO vem
 * de `TASK_STAGE_OUTCOME_LABELS` (lib/tarefas/types.ts) — aqui só cor e
 * ícone, nunca duplica o label.
 */

import { Check, X, RotateCcw, Circle, type LucideIcon } from "lucide-react";
import type { TaskStageOutcome } from "@backend/lib/tarefas/types";

export interface TaskStageOutcomeMeta {
  icon: LucideIcon;
  /** Classe de chip (bg + texto) — mesmo padrão de PRIORITY_STYLES/EXECUTOR_META. */
  chip: string;
}

export const TASK_STAGE_OUTCOME_META: Record<
  TaskStageOutcome,
  TaskStageOutcomeMeta
> = {
  PENDING: { icon: Circle, chip: "bg-white/5 text-navy-100/60" },
  APPROVED: { icon: Check, chip: "bg-emerald-500/15 text-emerald-300" },
  REJECTED: { icon: X, chip: "bg-red-500/15 text-red-300" },
  CHANGES_REQUESTED: {
    icon: RotateCcw,
    chip: "bg-amber-500/15 text-amber-300",
  },
};
