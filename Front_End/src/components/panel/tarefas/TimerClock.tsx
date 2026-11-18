"use client";

import { useTimerSeconds } from "@backend/lib/tarefas/timer-context";
import { fmtClock } from "@backend/lib/tarefas/time";

/**
 * Tempo ao vivo de uma tarefa RODANDO. É o único pedaço que acompanha o tique
 * de 1 s (Feature-045.2): o cartão, o formulário e o Foco usam
 * `useTaskTimerActions` e só montam este relógio enquanto o timer roda —
 * parada, a tarefa mostra `fmtClock(total)` sem assinar o relógio.
 */
export function TimerClock({ taskId }: { taskId: string }) {
  return <>{fmtClock(useTimerSeconds(taskId))}</>;
}
