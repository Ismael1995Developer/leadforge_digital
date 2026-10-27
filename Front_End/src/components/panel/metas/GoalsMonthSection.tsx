import Link from "next/link";
import { Target } from "lucide-react";
import type { GoalsOverviewResponse } from "./useGoalsOverview";
import { FunnelHint } from "./FunnelHint";
import { GoalCard } from "./GoalCard";

/**
 * "Metas do mês" do Dashboard. Sem meta visível não há seção vazia: o dono
 * ganha só um atalho discreto para Configurações; colaborador, nada.
 */
export function GoalsMonthSection({
  overview,
}: {
  overview: GoalsOverviewResponse | null;
}) {
  if (!overview) return null;
  if (overview.goals.length === 0) {
    if (!overview.canManage) return null;
    return (
      <p className="text-xs text-navy-100/50">
        <Link
          href="/dashboard/configuracoes"
          className="inline-flex items-center gap-1 underline-offset-2 hover:text-white hover:underline"
        >
          <Target className="h-3.5 w-3.5" aria-hidden="true" />
          Definir metas
        </Link>
      </p>
    );
  }
  return (
    <section aria-labelledby="goals-month-title" className="space-y-4">
      <h2
        id="goals-month-title"
        className="text-sm font-semibold uppercase tracking-wide text-navy-100/40"
      >
        Metas do mês
      </h2>
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
        {overview.goals.map((item) => (
          <GoalCard key={item.goalId} item={item} />
        ))}
      </div>
      {overview.funnel && <FunnelHint funnel={overview.funnel} />}
    </section>
  );
}
