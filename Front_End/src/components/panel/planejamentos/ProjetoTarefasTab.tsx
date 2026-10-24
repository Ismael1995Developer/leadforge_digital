"use client";

/**
 * Aba Tarefas — só tarefas PLANEJADAS do projeto, agrupadas por etapa.
 *
 * Tarefa existente abre no Kanban (`?taskId=`), com o editor de sempre.
 * Tarefa nova usa o mesmo `TarefaForm`, já no projeto e na etapa; o backend
 * valida que a etapa é deste projeto. A tarefa de um chamado nunca aparece
 * aqui — ela está na aba Tickets.
 *
 * C2.2: "Obrigatória" marca a tarefa que trava a conclusão da etapa. O admin
 * classifica cada tarefa (etapa e obrigatoriedade) — é assim que as tarefas
 * antigas saem de "Sem etapa"; nada é deduzido pelo título.
 *
 * Rodada 4: QA/Beta mostram o veredito e a cadeia de reteste. "Criar
 * reteste" só abre o formulário normal pré-preenchido — nada é gravado até o
 * usuário salvar, e o backend reconfere a elegibilidade sob o lock do
 * projeto (esta tela nunca decide sozinha).
 */

import { useState } from "react";
import Link from "next/link";
import { Plus, RotateCcw } from "lucide-react";
import type {
  ProjectTaskRowDTO,
  StageWorkloadDTO,
} from "@backend/lib/planejamentos/workspace";
import {
  isStageVerdictFrozen,
  retestEligibilityError,
} from "@backend/lib/planejamentos/stages";
import {
  TASK_STAGE_OUTCOME_LABELS,
  TASK_STATUS_LABELS,
  type TaskStatus,
} from "@backend/lib/tarefas/types";
import { TASK_STAGE_OUTCOME_META } from "@frontend/components/panel/tarefas/stage-outcome";
import { fmtDuration } from "@backend/lib/tarefas/time";
import { fmtDateOnly } from "./labels";

export type ClassifyTask = (
  taskId: string,
  patch: {
    projectPlanStageId?: string | null;
    requiredForStageCompletion?: boolean;
  },
) => Promise<string | null>;

export type CreateRetest = (
  task: ProjectTaskRowDTO,
  stage: StageWorkloadDTO,
) => void;

function TaskRow({
  task,
  stages,
  canClassify,
  onClassify,
  doneStatuses,
  onCreateRetest,
}: {
  task: ProjectTaskRowDTO;
  stages: StageWorkloadDTO[];
  canClassify: boolean;
  onClassify?: ClassifyTask;
  doneStatuses: readonly TaskStatus[];
  /** Ausente = projeto não aceita tarefa nova agora (fora de andamento). */
  onCreateRetest?: CreateRetest;
}) {
  const stage = stages.find((s) => s.id === task.projectPlanStageId);
  const frozen = isStageVerdictFrozen({
    stageCode: stage?.code,
    isDone: doneStatuses.includes(task.status),
    stageOutcome: task.stageOutcome,
    required: task.requiredForStageCompletion,
  });
  const canRetest =
    Boolean(onCreateRetest && stage) &&
    retestEligibilityError({
      stageCode: stage?.code,
      isDone: doneStatuses.includes(task.status),
      stageOutcome: task.stageOutcome,
      ticketId: null,
      hasActiveRetest: Boolean(task.activeRetestTaskId),
    }) === null;
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function patch(p: Parameters<ClassifyTask>[1]) {
    if (!onClassify) return;
    setSaving(true);
    setError(null);
    const message = await onClassify(task.id, p);
    setSaving(false);
    if (message) setError(message);
  }

  return (
    <li className="rounded-lg border border-white/5 bg-navy-950/40 px-3 py-2 text-sm">
      <div className="grid gap-1 sm:grid-cols-[minmax(0,2fr)_1fr_1fr_1fr_auto] sm:items-center sm:gap-3">
        <span className="flex min-w-0 items-center gap-2">
          <Link
            href={`/dashboard/tarefas?taskId=${task.id}`}
            className="truncate font-medium text-white hover:underline"
          >
            {task.title}
          </Link>
          {task.requiredForStageCompletion && (
            <span className="shrink-0 rounded-full border border-amber-400/40 bg-amber-400/10 px-1.5 py-0.5 text-[10px] font-medium text-amber-100">
              Obrigatória
            </span>
          )}
          {task.stageOutcome && (
            <span
              className={`inline-flex shrink-0 items-center gap-1 rounded-full px-1.5 py-0.5 text-[10px] font-medium ${TASK_STAGE_OUTCOME_META[task.stageOutcome].chip}`}
            >
              {(() => {
                const Icon = TASK_STAGE_OUTCOME_META[task.stageOutcome].icon;
                return <Icon className="h-3 w-3" aria-hidden />;
              })()}
              {TASK_STAGE_OUTCOME_LABELS[task.stageOutcome]}
            </span>
          )}
        </span>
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
      </div>
      {(task.activeRetestTaskId || task.retestOfTaskId || canRetest) && (
        <div className="mt-1 flex flex-wrap items-center gap-3 text-xs">
          {task.activeRetestTaskId && (
            <span className="text-navy-100/60">
              {stage?.code === "BETA"
                ? "Nova homologação criada"
                : "Substituído por reteste"}
              {" · "}
              <Link
                href={`/dashboard/tarefas?taskId=${task.activeRetestTaskId}`}
                className="text-sky-300 hover:underline"
              >
                ver tentativa vigente
              </Link>
            </span>
          )}
          {task.retestOfTaskId && (
            <Link
              href={`/dashboard/tarefas?taskId=${task.retestOfTaskId}`}
              className="text-sky-300 hover:underline"
            >
              Tentativa anterior
            </Link>
          )}
          {canRetest && stage && onCreateRetest && (
            <button
              type="button"
              onClick={() => onCreateRetest(task, stage)}
              className="inline-flex items-center gap-1 rounded-md border border-white/10 px-2 py-0.5 font-medium text-navy-100/80 hover:bg-white/5 hover:text-white"
            >
              <RotateCcw className="h-3 w-3" aria-hidden />
              Criar reteste
            </button>
          )}
        </div>
      )}
      {canClassify && stages.length > 0 && (
        <div className="mt-2 flex flex-wrap items-center gap-3 border-t border-white/5 pt-2 text-xs">
          <label className="inline-flex items-center gap-1.5 text-navy-100/60">
            Etapa
            <select
              aria-label={`Etapa de ${task.title}`}
              value={task.projectPlanStageId ?? ""}
              disabled={saving || frozen}
              onChange={(e) =>
                patch({ projectPlanStageId: e.target.value || null })
              }
              className="rounded-md border border-white/10 bg-navy-950/60 px-2 py-1 text-xs text-white"
            >
              <option value="">Sem etapa</option>
              {stages.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.label}
                </option>
              ))}
            </select>
          </label>
          <label className="inline-flex items-center gap-1.5 text-navy-100/60">
            <input
              type="checkbox"
              className="h-3.5 w-3.5 accent-amber-500"
              checked={task.requiredForStageCompletion}
              disabled={saving || frozen || !task.projectPlanStageId}
              onChange={(e) =>
                patch({ requiredForStageCompletion: e.target.checked })
              }
            />
            Obrigatória para concluir a etapa
          </label>
          {error && (
            <span role="alert" className="text-red-300">
              {error}
            </span>
          )}
        </div>
      )}
    </li>
  );
}

export function ProjetoTarefasTab({
  stages,
  tasks,
  canCreate,
  onCreateInStage,
  canClassify = false,
  onClassify,
  doneStatuses = [],
  onCreateRetest,
}: {
  stages: StageWorkloadDTO[];
  tasks: ProjectTaskRowDTO[];
  /** Tarefa nova só entra em projeto com planejamento em andamento. */
  canCreate: boolean;
  onCreateInStage: (stageId: string | null, stageLabel: string) => void;
  /** Admin: classificar etapa e obrigatoriedade. */
  canClassify?: boolean;
  onClassify?: ClassifyTask;
  /** Status "concluído" do espaço — decide quem pode ganhar reteste. */
  doneStatuses?: readonly TaskStatus[];
  /** Reteste de QA/Beta (Rodada 4) — só quando tarefa nova é aceita. */
  onCreateRetest?: CreateRetest;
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
        Só tarefas planejadas contam no progresso. Tarefas obrigatórias travam o
        avanço da etapa enquanto abertas; em QA/Beta, também até a aprovação da
        tentativa vigente. Chamados relacionados ficam na aba Tickets.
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
                <TaskRow
                  key={t.id}
                  task={t}
                  stages={stages}
                  canClassify={canClassify}
                  onClassify={onClassify}
                  doneStatuses={doneStatuses}
                  onCreateRetest={canCreate ? onCreateRetest : undefined}
                />
              ))}
            </ul>
          )}
        </section>
      ))}
    </div>
  );
}
