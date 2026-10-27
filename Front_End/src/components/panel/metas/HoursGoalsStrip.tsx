"use client";

import type { ExclusionReason } from "@backend/lib/faturamento-horas/types";
import type { GoalOverviewItem } from "@backend/lib/goals/overview";
import { GoalCard } from "./GoalCard";

/**
 * Faixa de metas no Financeiro › Horas (GOALS.5): HOURS_BILLABLE e
 * BILLABLE_VALUE. "Aguardando encerramento" é PROJETADO (nunca somado ao
 * realizado), vindo do mesmo `excluded` dos cards de horas.
 */
export function HoursGoalsStrip({
  goals,
  awaitingCloseSeconds,
}: {
  goals: GoalOverviewItem[];
  awaitingCloseSeconds?: number;
}) {
  const hoursGoals = goals.filter(
    (g) => g.metric === "HOURS_BILLABLE" || g.metric === "BILLABLE_VALUE",
  );
  if (
    hoursGoals.length === 0 &&
    !(awaitingCloseSeconds && awaitingCloseSeconds > 0)
  ) {
    return null;
  }

  const awaitingMinutes =
    awaitingCloseSeconds && awaitingCloseSeconds > 0
      ? Math.floor(awaitingCloseSeconds / 60)
      : 0;

  return (
    <section aria-labelledby="hours-goals-title" className="space-y-3">
      <h2
        id="hours-goals-title"
        className="text-sm font-semibold uppercase tracking-wide text-navy-100/40"
      >
        Metas de horas
      </h2>
      {hoursGoals.length > 0 && (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {hoursGoals.map((item) => (
            <GoalCard key={item.goalId} item={item} />
          ))}
        </div>
      )}
      {awaitingMinutes > 0 && (
        <p className="text-xs text-amber-200/80">
          Aguardando encerramento: {formatAwaiting(awaitingMinutes)} (projetado
          — entra no realizado ao fechar o chamado)
        </p>
      )}
    </section>
  );
}

function formatAwaiting(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (h === 0) return `${m}min`;
  if (m === 0) return `${h}h`;
  return `${h}h${String(m).padStart(2, "0")}`;
}

/** Soma segundos excluídos por `TICKET_NOT_CLOSED` no relatório de horas. */
export function awaitingCloseFromExcluded(
  excluded: ReadonlyArray<{ reason: ExclusionReason; seconds: number }>,
): number {
  return excluded
    .filter((e) => e.reason === "TICKET_NOT_CLOSED")
    .reduce((acc, e) => acc + e.seconds, 0);
}
