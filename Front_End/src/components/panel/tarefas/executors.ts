/**
 * Identidade visual dos executores de cronômetro (humano, IA, sistema,
 * monitoramento). Bloco único reutilizado no formulário, nos cards, no dock de
 * timers e na análise de Jornada — para manter cores/ícones consistentes.
 */

import { User, Bot, Cpu, Activity, type LucideIcon } from "lucide-react";
import { EXECUTOR_LABELS, type Executor } from "@backend/lib/tarefas/types";

export interface ExecutorMeta {
  label: string;
  short: string;
  icon: LucideIcon;
  /** Classe de texto. */
  text: string;
  /** Classe de chip (bg + texto). */
  chip: string;
  /** Cor sólida (hex) para gráficos/inline. */
  hex: string;
}

export const EXECUTOR_META: Record<Executor, ExecutorMeta> = {
  HUMAN: {
    label: EXECUTOR_LABELS.HUMAN,
    short: "Eu",
    icon: User,
    text: "text-emerald-300",
    chip: "bg-emerald-500/15 text-emerald-300",
    hex: "#34d399",
  },
  AI: {
    label: EXECUTOR_LABELS.AI,
    short: "IA",
    icon: Bot,
    text: "text-violet-300",
    chip: "bg-violet-500/15 text-violet-300",
    hex: "#a78bfa",
  },
  SYSTEM: {
    label: EXECUTOR_LABELS.SYSTEM,
    short: "Sistema",
    icon: Cpu,
    text: "text-cyan-300",
    chip: "bg-cyan-500/15 text-cyan-300",
    hex: "#22d3ee",
  },
  MONITORING: {
    label: EXECUTOR_LABELS.MONITORING,
    short: "Monit.",
    icon: Activity,
    text: "text-amber-300",
    chip: "bg-amber-500/15 text-amber-300",
    hex: "#fbbf24",
  },
};
