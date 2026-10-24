/**
 * Rótulos e formatação da área Projetos (MyFamily C2). Só apresentação: a
 * lógica compara sempre por code (ver `lib/planejamentos/workspace.ts`).
 */

import type { ProjectPlanStageStatus } from "@prisma/client";
import type {
  ProjectOverallStatus,
  ProjectStageFilter,
} from "@backend/lib/planejamentos/workspace";

export const FILTER_LABELS: Record<ProjectStageFilter, string> = {
  ALL: "Todos",
  PLANNING: "Planejamento",
  DEVELOPMENT: "Desenvolvimento",
  QA: "QA",
  BETA: "Beta",
  WARRANTY: "Garantia",
  COMPLETED: "Concluídos",
  CANCELLED: "Cancelados",
};

export const OVERALL_STATUS_VIEW: Record<
  ProjectOverallStatus,
  { label: string; className: string }
> = {
  IN_PROGRESS: {
    label: "Em execução",
    className: "border-sky-400/30 bg-sky-400/10 text-sky-200",
  },
  IN_WARRANTY: {
    label: "Em garantia",
    className: "border-emerald-400/30 bg-emerald-400/10 text-emerald-200",
  },
  WARRANTY_ENDED: {
    label: "Garantia encerrada",
    className: "border-amber-400/30 bg-amber-400/10 text-amber-200",
  },
  COMPLETED: {
    label: "Concluído",
    className: "border-white/15 bg-white/5 text-navy-100/70",
  },
  CANCELLED: {
    label: "Cancelado",
    className: "border-red-400/30 bg-red-400/10 text-red-200",
  },
};

export const STAGE_STATUS_LABELS: Record<ProjectPlanStageStatus, string> = {
  PENDING: "Pendente",
  IN_PROGRESS: "Em andamento",
  DONE: "Concluída",
  SKIPPED: "Dispensada",
};

/** "2026-09-15" → "15/09/2026". */
export function fmtDateOnly(isoDate: string | null | undefined): string {
  if (!isoDate) return "—";
  const [y, m, d] = isoDate.slice(0, 10).split("-");
  return `${d}/${m}/${y}`;
}

/** Instante ISO → data no fuso de quem vê. */
export function fmtInstantDate(iso: string | null | undefined): string {
  if (!iso) return "—";
  return new Date(iso).toLocaleDateString("pt-BR");
}
