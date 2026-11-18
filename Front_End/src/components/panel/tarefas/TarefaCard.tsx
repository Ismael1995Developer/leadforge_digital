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
  LifeBuoy,
} from "lucide-react";
import { stripTicketTaskPrefix } from "@backend/lib/tickets/task-title";
import {
  PRIORITY_LABELS,
  TASK_CATEGORY_LABELS,
  TASK_STAGE_OUTCOME_LABELS,
  type Priority,
  type TaskDTO,
} from "@backend/lib/tarefas/types";
import { useTaskTimerActions } from "@backend/lib/tarefas/timer-context";
import { fmtClock } from "@backend/lib/tarefas/time";
import { TimerClock } from "./TimerClock";
import {
  checklistProgress,
  isDueThisWeek,
  isTaskOverdue,
} from "@backend/lib/tarefas/board-filters";
import { EXECUTOR_META } from "./executors";
import { TASK_STAGE_OUTCOME_META } from "./stage-outcome";
import type { SpaceId } from "@backend/lib/spaces/config";
import { PROJECT_PLAN_STAGE_VISUAL } from "@backend/lib/planejamentos/stages";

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
  spaceId,
  tagColors = {},
  onClick,
}: {
  task: TaskDTO;
  /** MyFamily prioriza o título — não mostra a linha "Projeto" no card (a
   *  vinculação com ProjectPlan continua existindo, só não aparece aqui). */
  spaceId?: SpaceId;
  /** Nome→cor do catálogo de etiquetas (TaskTag), carregado uma vez junto do
   *  board — nunca um fetch por card (ver `/api/painel/tarefas`). Etiqueta
   *  antiga sem entrada no catálogo cai no estilo neutro de sempre. */
  tagColors?: Record<string, string>;
  onClick?: () => void;
}) {
  const timer = useTaskTimerActions();
  const isRunning = timer.isRunning(task.id);
  const executor = timer.executorOf(task.id);
  const meta = executor ? EXECUTOR_META[executor] : null;

  // Total mostrado: ao vivo se rodando; senão o acumulado conhecido nesta sessão
  // (após pausar) e, na falta dele, o valor do banco.
  const liveTotal = timer.totalOf(task.id);
  const stoppedSeconds = liveTotal ?? task.trackedSeconds;

  const { done, total, complete } = checklistProgress(task);
  const overdue = isTaskOverdue(task);
  const dueSoon = !overdue && isDueThisWeek(task);
  // Destaque de cor (§11) = a PRIMEIRA etiqueta selecionada, só como faixa
  // lateral fina — nunca pinta o card inteiro, nunca substitui o aviso de
  // atraso/vencimento acima (overdue/dueSoon continuam donos da borda toda).
  // SÓ pra Task avulsa: Task de projeto usa a faixa pra fase (ver abaixo) —
  // as duas nunca disputam o mesmo pixel (Rodada 2, §5).
  const accentColor =
    !task.projectPlanId && task.tags[0] ? tagColors[task.tags[0]] : undefined;
  // Task de projeto SEM etapa classificada ainda ("Sem etapa" em
  // ProjetoTarefasTab) não tem cor de fase pra mostrar — sem fallback pra
  // etiqueta: a precedência é por TIPO de Task (projeto vs. avulsa), não por
  // etapa presente ou não.
  const stageVisual = task.projectPlanStageCode
    ? PROJECT_PLAN_STAGE_VISUAL[task.projectPlanStageCode]
    : null;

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
      data-project-linked={task.projectPlanId ? "true" : undefined}
      className={`relative cursor-pointer overflow-hidden rounded-lg border p-3 shadow-sm transition-colors ${
        overdue
          ? "border-red-500/40 bg-red-950/20 hover:border-red-400/60"
          : dueSoon
            ? "border-amber-500/30 bg-navy-900/80 hover:border-amber-400/50"
            : "border-white/10 bg-navy-900/80 hover:border-orange-400/40"
      } ${task.projectPlanId ? "ring-1 ring-violet-400/60" : ""}`}
    >
      {stageVisual ? (
        <span
          className={`absolute inset-y-0 left-0 w-1 ${stageVisual.railClassName}`}
          aria-hidden="true"
        />
      ) : (
        accentColor && (
          <span
            className="absolute inset-y-0 left-0 w-1"
            style={{ backgroundColor: accentColor }}
            aria-hidden="true"
          />
        )
      )}
      {/* Origem do chamado: badge + código (MF-0001). Fica ACIMA do título
          porque é o primeiro filtro de leitura de quem triage — "isto veio
          de fora" muda o tratamento antes mesmo do assunto importar. */}
      {task.ticketCode && (
        <div className="mb-1.5 flex items-center gap-1.5">
          <span className="inline-flex items-center gap-1 rounded bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide text-emerald-300">
            <LifeBuoy className="h-2.5 w-2.5" />
            Chamado
          </span>
          <span className="font-mono text-[11px] font-semibold text-navy-100/60">
            {task.ticketCode}
          </span>
        </div>
      )}

      <div className="mb-2 flex items-start justify-between gap-2">
        <p className="text-sm font-medium leading-snug text-white">
          {stripTicketTaskPrefix(task.title, task.ticketCode)}
        </p>
        <span
          className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-semibold ${PRIORITY_STYLES[task.priority]}`}
        >
          {PRIORITY_LABELS[task.priority]}
        </span>
      </div>

      {(task.category ||
        (task.projectName && spaceId !== "myfamily") ||
        (stageVisual && task.projectPlanStageLabel) ||
        task.stageOutcome ||
        task.activeRetestTaskId) && (
        <div className="mb-2 flex flex-wrap items-center gap-1.5 text-[11px] text-navy-100/50">
          {task.category && (
            <span className="rounded-full bg-white/5 px-2 py-0.5">
              {TASK_CATEGORY_LABELS[task.category]}
            </span>
          )}
          {task.projectName && spaceId !== "myfamily" && (
            <span className="inline-flex items-center gap-1">
              <FolderKanban className="h-3 w-3" />
              {task.projectName}
            </span>
          )}
          {/* Badge da etapa — aparece em QUALQUER Space, inclusive MyFamily:
              é onde o ProjectPlan de verdade existe hoje. Mostra o label
              ATUAL da etapa (editável por projeto), a cor é só reforço —
              nunca a única informação (Rodada 2, §5). */}
          {stageVisual && task.projectPlanStageLabel && (
            <span
              className={`rounded-full px-2 py-0.5 font-medium ${stageVisual.badgeClassName}`}
            >
              {task.projectPlanStageLabel}
            </span>
          )}
          {/* Chip do veredito estruturado (Rodada 3, §10) — só QA/Beta têm
              `stageOutcome` não-nulo (validado no backend). Não substitui o
              badge da fase acima: os dois convivem, um diz A FASE, o outro
              diz O RESULTADO dela. Cor nunca é a única informação — o texto
              (label) sempre acompanha. */}
          {task.stageOutcome && (
            <span
              className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 font-medium ${TASK_STAGE_OUTCOME_META[task.stageOutcome].chip}`}
            >
              {(() => {
                const Icon = TASK_STAGE_OUTCOME_META[task.stageOutcome].icon;
                return <Icon className="h-3 w-3" aria-hidden />;
              })()}
              {TASK_STAGE_OUTCOME_LABELS[task.stageOutcome]}
            </span>
          )}
          {/* Rodada 4, §9: tentativa com reteste vigente continua visível
              como evidência — só avisa que não representa mais o critério. */}
          {task.activeRetestTaskId && (
            <span className="rounded-full bg-white/5 px-2 py-0.5 text-navy-100/60">
              {task.projectPlanStageCode === "BETA"
                ? "Nova homologação criada"
                : "Substituído por reteste"}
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
          {task.tags.map((tag) => {
            // Sem cor no catálogo (etiqueta legada/texto livre antigo) — cai
            // no estilo neutro de sempre; cor nunca vem de CSS do usuário,
            // só do hex já validado guardado em TaskTag.
            const color = tagColors[tag];
            return (
              <span
                key={tag}
                className={
                  color
                    ? "inline-flex items-center gap-1 rounded-full px-1.5 py-0.5 text-[10px]"
                    : "inline-flex items-center gap-1 rounded-full bg-white/5 px-1.5 py-0.5 text-[10px] text-navy-100/50"
                }
                style={
                  color ? { backgroundColor: `${color}26`, color } : undefined
                }
              >
                <Tag className="h-2.5 w-2.5" />
                {tag}
              </span>
            );
          })}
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
          {(isRunning || stoppedSeconds > 0) && (
            <span
              className={`font-mono text-[10px] tabular-nums${isRunning ? " animate-pulse" : ""}`}
            >
              {isRunning ? (
                <TimerClock taskId={task.id} />
              ) : (
                fmtClock(stoppedSeconds)
              )}
            </span>
          )}
        </button>
      </div>
    </div>
  );
}
