"use client";

import {
  CalendarClock,
  CheckSquare,
  Building2,
  Lock,
  UserRound,
  Play,
  Pause,
  Tag,
  FolderKanban,
} from "lucide-react";
import {
  PRIORITY_LABELS,
  TASK_CATEGORY_LABELS,
  type Priority,
  type TaskDTO,
} from "@/lib/tarefas/types";
import { useTaskTimer } from "@/lib/tarefas/timer-context";
import { fmtClock } from "@/lib/tarefas/time";
import {
  checklistProgress,
  isDueThisWeek,
  isTaskOverdue,
} from "@/lib/tarefas/board-filters";
import { EXECUTOR_META } from "./executors";

const PRIORITY_STYLES: Record<Priority, string> = {
  LOW: "bg-navy-100/10 text-navy-100/60",
  MEDIUM: "bg-cyan-500/15 text-cyan-300",
  HIGH: "bg-orange-500/15 text-orange-300",
  URGENT: "bg-red-500/20 text-red-300",
};

function formatDueLabel(iso: string): string {
  // Lida com a data como "pura" (sem fuso) — mesma leitura de
  // lib/tarefas/board-filters:dueDateOnly, pra bater com o destaque de atraso.
  const [y, m, d] = iso.slice(0, 10).split("-").map(Number);
  return new Date(y, m - 1, d).toLocaleDateString("pt-BR", {
    day: "2-digit",
    month: "2-digit",
  });
}

/** Card visual de uma tarefa (usado dentro do Kanban). */
export function TarefaCard({
  task,
  onClick,
}: {
  task: TaskDTO;
  onClick?: () => void;
}) {
  const timer = useTaskTimer();
  const isRunning = timer.isRunning(task.id);
  const executor = timer.executorOf(task.id);
  const meta = executor ? EXECUTOR_META[executor] : null;

  // Total mostrado: ao vivo se rodando; senão o acumulado conhecido nesta sessão
  // (após pausar) e, na falta dele, o valor do banco.
  const liveTotal = timer.totalOf(task.id);
  const shownSeconds = isRunning
    ? timer.secondsOf(task.id)
    : (liveTotal ?? task.trackedSeconds);

  const { done, total, complete } = checklistProgress(task);
  const overdue = isTaskOverdue(task);
  const dueSoon = !overdue && isDueThisWeek(task);

  const handleTimerClick = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (isRunning) {
      void timer.stop(task.id);
    } else {
      // Início rápido pelo card = "eu trabalhando". Para IA/sistema, use o form.
      timer.start(task.id, task.trackedSeconds, "HUMAN", task.title);
    }
  };

  return (
    <div
      onClick={onClick}
      className={`cursor-pointer rounded-lg border p-3 shadow-sm transition-colors ${
        overdue
          ? "border-red-500/40 bg-red-950/20 hover:border-red-400/60"
          : dueSoon
            ? "border-amber-500/30 bg-navy-900/80 hover:border-amber-400/50"
            : "border-white/10 bg-navy-900/80 hover:border-orange-400/40"
      }`}
    >
      <div className="mb-2 flex items-start justify-between gap-2">
        <p className="text-sm font-medium leading-snug text-white">
          {task.title}
        </p>
        <span
          className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-semibold ${PRIORITY_STYLES[task.priority]}`}
        >
          {PRIORITY_LABELS[task.priority]}
        </span>
      </div>

      {(task.category || task.projectName) && (
        <div className="mb-2 flex flex-wrap items-center gap-1.5 text-[11px] text-navy-100/50">
          {task.category && (
            <span className="rounded-full bg-white/5 px-2 py-0.5">
              {TASK_CATEGORY_LABELS[task.category]}
            </span>
          )}
          {task.projectName && (
            <span className="inline-flex items-center gap-1">
              <FolderKanban className="h-3 w-3" />
              {task.projectName}
            </span>
          )}
        </div>
      )}

      {task.clientName && (
        <div className="mb-2 flex items-center gap-1.5 text-xs text-navy-100/50">
          <Building2 className="h-3 w-3" />
          {task.clientName}
        </div>
      )}

      {task.assigneeName && (
        <div className="mb-2 inline-flex items-center gap-1.5 rounded-full bg-white/5 px-2 py-0.5 text-[11px] text-navy-100/60">
          <UserRound className="h-3 w-3" />
          {task.assigneeName}
        </div>
      )}

      {!task.assigneeName && task.teamRoleName && (
        <div className="mb-2 inline-flex items-center gap-1.5 rounded-full bg-cyan-500/10 px-2 py-0.5 text-[11px] text-cyan-300">
          <UserRound className="h-3 w-3" />
          {task.teamRoleName}
          {task.teamRoleCurrentUserName && (
            <span className="text-cyan-300/60">
              ({task.teamRoleCurrentUserName})
            </span>
          )}
        </div>
      )}

      {task.blockedByDependency && (
        <div className="mb-2 inline-flex items-center gap-1.5 rounded-full bg-amber-500/10 px-2 py-0.5 text-[11px] text-amber-300">
          <Lock className="h-3 w-3" />
          Bloqueada: {task.dependsOnTitle}
        </div>
      )}

      {task.tags.length > 0 && (
        <div className="mb-2 flex flex-wrap gap-1">
          {task.tags.map((tag) => (
            <span
              key={tag}
              className="inline-flex items-center gap-1 rounded-full bg-white/5 px-1.5 py-0.5 text-[10px] text-navy-100/50"
            >
              <Tag className="h-2.5 w-2.5" />
              {tag}
            </span>
          ))}
        </div>
      )}

      {total > 0 && (
        <div className="mb-2">
          <div className="h-1 w-full overflow-hidden rounded-full bg-white/5">
            <div
              className={`h-full rounded-full transition-all ${complete ? "bg-emerald-400" : "bg-cyan-400/70"}`}
              style={{ width: `${(done / total) * 100}%` }}
            />
          </div>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-3 text-[11px] text-navy-100/50">
        {task.dueDate && (
          <span
            className={`inline-flex items-center gap-1 ${
              overdue
                ? "font-semibold text-red-300"
                : dueSoon
                  ? "text-amber-300"
                  : ""
            }`}
          >
            <CalendarClock className="h-3 w-3" />
            {formatDueLabel(task.dueDate)}
          </span>
        )}
        {total > 0 && (
          <span
            className={`inline-flex items-center gap-1 ${complete ? "text-emerald-300" : ""}`}
          >
            <CheckSquare className="h-3 w-3" />
            {done}/{total}
          </span>
        )}

        {/* Chip do executor enquanto roda */}
        {isRunning && meta && (
          <span
            className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[9px] font-semibold ${meta.chip}`}
          >
            <meta.icon className="h-2.5 w-2.5" />
            {meta.short}
          </span>
        )}

        {/* Botão de timer */}
        <button
          type="button"
          onClick={handleTimerClick}
          className={`ml-auto inline-flex items-center gap-1 rounded px-1.5 py-0.5 transition-colors ${
            isRunning
              ? "text-emerald-400 hover:text-emerald-300"
              : "text-navy-100/30 hover:text-navy-100/60"
          }`}
          title={isRunning ? "Parar cronômetro" : "Iniciar cronômetro"}
        >
          {isRunning ? (
            <Pause className="h-3 w-3" />
          ) : (
            <Play className="h-3 w-3" />
          )}
          {(isRunning || shownSeconds > 0) && (
            <span
              className={`font-mono text-[10px] tabular-nums${isRunning ? " animate-pulse" : ""}`}
            >
              {fmtClock(shownSeconds)}
            </span>
          )}
        </button>
      </div>
    </div>
  );
}
