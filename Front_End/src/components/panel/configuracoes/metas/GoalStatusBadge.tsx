import {
  AlertTriangle,
  Archive,
  CheckCircle2,
  Clock,
  TrendingDown,
  TrendingUp,
  Trophy,
  XCircle,
  type LucideIcon,
} from "lucide-react";
import type { GoalStatus } from "@backend/lib/goals/engine";

/**
 * Selo de status da meta — sempre texto + ícone, nunca só cor. Paleta das
 * pílulas do painel (`bg-*-500/15 text-*-300`), no vocabulário da meta
 * semanal da Jornada: "no ritmo" laranja, atingida verde, superada azul.
 */
export const GOAL_STATUS_META: Record<
  GoalStatus,
  { label: string; className: string; Icon: LucideIcon }
> = {
  START: {
    label: "Início",
    className: "bg-white/10 text-navy-100/70",
    Icon: Clock,
  },
  ON_TRACK: {
    label: "No ritmo",
    className: "bg-orange-500/15 text-orange-300",
    Icon: TrendingUp,
  },
  ATTENTION: {
    label: "Atenção",
    className: "bg-amber-500/15 text-amber-300",
    Icon: AlertTriangle,
  },
  OFF_TRACK: {
    label: "Fora do ritmo",
    className: "bg-red-500/15 text-red-300",
    Icon: TrendingDown,
  },
  ACHIEVED: {
    label: "Meta atingida",
    className: "bg-emerald-500/15 text-emerald-300",
    Icon: CheckCircle2,
  },
  EXCEEDED: {
    label: "Meta superada",
    className: "bg-sky-500/15 text-sky-300",
    Icon: Trophy,
  },
  NOT_ACHIEVED: {
    label: "Não atingida",
    className: "bg-red-500/15 text-red-300",
    Icon: XCircle,
  },
};

const pill =
  "inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium";

export function GoalStatusBadge({ status }: { status: GoalStatus }) {
  const { label, className, Icon } = GOAL_STATUS_META[status];
  return (
    <span className={`${pill} ${className}`}>
      <Icon className="h-3 w-3" aria-hidden="true" />
      {label}
    </span>
  );
}

export function ArchivedBadge() {
  return (
    <span className={`${pill} bg-white/10 text-navy-100/60`}>
      <Archive className="h-3 w-3" aria-hidden="true" />
      Arquivada
    </span>
  );
}
