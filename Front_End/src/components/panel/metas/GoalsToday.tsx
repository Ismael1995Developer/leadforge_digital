import { CheckCircle2, Crosshair, Info } from "lucide-react";
import type { GoalOverviewItem } from "@backend/lib/goals/overview";
import { todayLine } from "./goal-copy";

const TONE = {
  action: { Icon: Crosshair, className: "text-orange-300" },
  done: { Icon: CheckCircle2, className: "text-emerald-300" },
  info: { Icon: Info, className: "text-navy-100/60" },
} as const;

/**
 * "Metas de hoje" no Meu Dia: o que fazer hoje para seguir no ritmo. Cálculo
 * de meta — complementa as tarefas, nunca vira tarefa.
 */
export function GoalsToday({ goals }: { goals: GoalOverviewItem[] }) {
  const lines = goals.flatMap((item) => {
    const line = todayLine(item);
    return line ? [{ item, line }] : [];
  });
  if (lines.length === 0) return null;
  return (
    <div
      className="rounded-2xl border border-white/10 bg-white/5 p-5"
      aria-labelledby="goals-today-title"
      role="region"
    >
      <div className="mb-3 flex items-center gap-2">
        <Crosshair className="h-4 w-4 text-orange-300" aria-hidden="true" />
        <h2 id="goals-today-title" className="text-sm font-semibold text-white">
          Metas de hoje
        </h2>
      </div>
      <p className="mb-2 text-xs text-navy-100/50">
        Hoje, para manter o ritmo:
      </p>
      <ul className="space-y-2">
        {lines.map(({ item, line }) => {
          const { Icon, className } = TONE[line.tone];
          return (
            <li key={item.goalId} className="flex items-start gap-2 text-sm">
              <Icon
                className={`mt-0.5 h-4 w-4 shrink-0 ${className}`}
                aria-hidden="true"
              />
              <span className="min-w-0 text-white">{line.text}</span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
