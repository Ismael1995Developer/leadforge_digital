/**
 * Lógica pura dos relatórios (Tarefas/Planejamentos/Reuniões) — sem Prisma,
 * sem `next/headers`, sem auth, sem `server-only`. Separado dos módulos
 * `*-report.ts` (que fazem I/O) pelo mesmo motivo de `jornada/report.ts` vs
 * `jornada/repository.ts`: um arquivo com import de `prisma`/`getActiveSpace`
 * carrega `next-auth` (via `@/auth`) na cadeia de módulos, o que quebra teste
 * unitário puro (precisa do runtime completo do Next.js). Mantendo estas
 * funções aqui, elas são testáveis isoladamente.
 */

import type { TaskStatus } from "@prisma/client";
import type { MeetingAnswer } from "@/lib/reunioes/types";

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Reparte o `groupBy(status)` do conjunto filtrado em concluídas/canceladas/
 * em andamento. `inProgress` é o resto (`total - done - cancelled`) em vez de
 * somar os status "ativos" do board: cobre qualquer status fora da lista de
 * colunas do espaço sem precisar listá-los aqui.
 */
export function summarizeTaskStatuses(
  statusGroups: { status: TaskStatus; _count: { _all: number } }[],
  doneStatuses: TaskStatus[],
  total: number,
): { done: number; cancelled: number; inProgress: number } {
  const done = statusGroups
    .filter((g) => doneStatuses.includes(g.status))
    .reduce((sum, g) => sum + g._count._all, 0);
  const cancelled =
    statusGroups.find((g) => g.status === "CANCELLED")?._count._all ?? 0;
  return { done, cancelled, inProgress: total - done - cancelled };
}

/** `executado / estimado * 100`, arredondado — null sem estimativas (nunca
 *  divide por zero). */
export function computeAdherencePercent(
  estimatedSeconds: number,
  trackedSeconds: number,
): number | null {
  return estimatedSeconds > 0
    ? Math.round((trackedSeconds / estimatedSeconds) * 100)
    : null;
}

/** Duração em dias corridos, inclusive (fim - início + 1 dia). */
export function planDurationDays(startDate: Date, endDate: Date): number {
  return Math.round((endDate.getTime() - startDate.getTime()) / DAY_MS) + 1;
}

/** `concluídas / total * 100`, arredondado — null sem tarefas (nunca divide
 *  por zero). */
export function planProgressPercent(
  doneCount: number,
  taskCount: number,
): number | null {
  return taskCount > 0 ? Math.round((doneCount / taskCount) * 100) : null;
}

/** "Pendentes" = tudo que não é concluído nem cancelado — nunca negativo
 *  mesmo se os contadores de origem chegarem inconsistentes entre si. */
export function planPendingCount(
  taskCount: number,
  doneCount: number,
  cancelledCount: number,
): number {
  return Math.max(0, taskCount - doneCount - cancelledCount);
}

/** Extrai a resposta à pergunta "Participantes" (ver reunioes/templates.ts —
 *  presente nos 3 templates built-in). */
export function participantesFrom(answers: unknown): string | null {
  if (!Array.isArray(answers)) return null;
  const found = (answers as MeetingAnswer[]).find(
    (a) => a?.id === "participantes",
  );
  return found?.value.trim() || null;
}
