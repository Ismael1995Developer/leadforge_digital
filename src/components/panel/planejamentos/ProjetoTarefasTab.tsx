"use client";

/**
 * Aba Tarefas — só tarefas PLANEJADAS do projeto, agrupadas por etapa.
 *
 * Tarefa existente abre no Kanban (`?taskId=`), com o editor de sempre.
 * Tarefa nova usa o mesmo `TarefaForm`, já no projeto e na etapa; o backend
 * valida que a etapa é deste projeto. A tarefa de um chamado nunca aparece
 * aqui — ela está na aba Tickets.
 */

import Link from "next/link";
import { Plus } from "lucide-react";
import type {
  ProjectTaskRowDTO,
  StageWorkloadDTO,
} from "@/lib/planejamentos/workspace";
import { TASK_STATUS_LABELS } from "@/lib/tarefas/types";
import { fmtDuration } from "@/lib/tarefas/time";
import { fmtDateOnly } from "./labels";

function TaskRow({ task }: { task: ProjectTaskRowDTO }) {
  return (
    <li className="grid gap-1 rounded-lg border border-white/5 bg-navy-950/40 px-3 py-2 text-sm sm:grid-cols-[minmax(0,2fr)_1fr_1fr_1fr_auto] sm:items-center sm:gap-3">
      <Link
        href={`/dashboard/tarefas?taskId=${task.id}`}
        className="truncate font-medium text-white hover:underline"
      >
        {task.title}
      </Link>
      <span className="text-xs text-navy-100/60">
        {task.assigneeName ?? "Sem responsável"}
      </span>
      <span className="text-xs text-navy-100/60">
        {TASK_STATUS_LABELS[task.status]}
      </span>
      <span className="text-xs text-navy-100/60">
        {fmtDuration(task.trackedSeconds)}
        {task.estimatedMinutes
          ? ` / ${fmtDuration(task.estimatedMinutes * 60)}`
          : ""}
      </span>
      <span className="text-xs text-navy-100/60">
        Prazo {fmtDateOnly(task.dueDate)}
      </span>
    </li>
  );
}

export function ProjetoTarefasTab({
  stages,
  tasks,
  canCreate,
  onCreateInStage,
}: {
  stages: StageWorkloadDTO[];
  tasks: ProjectTaskRowDTO[];
  /** Tarefa nova só entra em projeto com planejamento em andamento. */
  canCreate: boolean;
  onCreateInStage: (stageId: string | null, stageLabel: string) => void;
}) {
  const stageIds = new Set(stages.map((s) => s.id));
  const unstaged = tasks.filter(
    (t) => !t.projectPlanStageId || !stageIds.has(t.projectPlanStageId),
  );

  const groups = [
    ...stages.map((s) => ({
      key: s.id,
      stageId: s.id as string | null,
      label: s.label,
      tasks: tasks.filter((t) => t.projectPlanStageId === s.id),
    })),
    ...(unstaged.length > 0
      ? [
          {
            key: "sem-etapa",
            stageId: null,
            label: "Sem etapa",
            tasks: unstaged,
          },
        ]
      : []),
  ];

  return (
    <div className="space-y-4">
      <p className="text-xs text-navy-100/50">
        Só tarefas planejadas contam no progresso. Chamados relacionados ficam
        na aba Tickets.
      </p>
      {groups.map((g) => (
        <section key={g.key} aria-label={g.label} className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-navy-100/50">
              {g.label}
              <span className="ml-2 text-navy-100/30">{g.tasks.length}</span>
            </h3>
            {canCreate && (
              <button
                type="button"
                onClick={() => onCreateInStage(g.stageId, g.label)}
                className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium text-navy-100/60 hover:bg-white/5 hover:text-white"
              >
                <Plus className="h-3.5 w-3.5" aria-hidden />
                Nova tarefa
              </button>
            )}
          </div>
          {g.tasks.length === 0 ? (
            <p className="rounded-lg border border-dashed border-white/10 px-3 py-2 text-xs text-navy-100/40">
              Nenhuma tarefa planejada nesta etapa.
            </p>
          ) : (
            <ul className="space-y-1.5">
              {g.tasks.map((t) => (
                <TaskRow key={t.id} task={t} />
              ))}
            </ul>
          )}
        </section>
      ))}
    </div>
  );
}
