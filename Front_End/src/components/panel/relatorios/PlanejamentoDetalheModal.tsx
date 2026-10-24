"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { toast } from "sonner";
import { ListChecks, Lock, Plus, ShieldAlert } from "lucide-react";
import { Modal } from "@frontend/components/panel/Modal";
import { TarefaForm } from "@frontend/components/panel/tarefas/TarefaForm";
import { fmtDuration } from "@backend/lib/tarefas/time";
import { TASK_STATUS_LABELS } from "@backend/lib/tarefas/types";
import type {
  PlanejamentoReportRow,
  TarefaReportRow,
  PaginatedResult,
} from "@backend/lib/relatorios/types";
import type { SpaceConfig } from "@backend/lib/spaces/config";
import { PROJECT_COMPLEXITY_LABELS } from "@backend/lib/planejamentos/complexity";
import { ReportKpi } from "./ReportKpi";
import { ReportPagination } from "./ReportPagination";

/** "2026-06-29" → "29/06/2026". */
function fmtDate(iso: string): string {
  const [y, m, d] = iso.slice(0, 10).split("-");
  return `${d}/${m}/${y}`;
}

/** Ciclo de vida do plano (Fase "Lifecycle operacional", MyFamily). */
const STATUS_LABELS: Record<
  PlanejamentoReportRow["status"],
  { label: string; className: string }
> = {
  IN_PROGRESS: { label: "Em andamento", className: "bg-white/10 text-white" },
  IN_REVIEW: {
    label: "Em revisão",
    className: "bg-amber-400/15 text-amber-300",
  },
  APPROVED: {
    label: "Aprovado",
    className: "bg-emerald-400/15 text-emerald-300",
  },
};

// `getTarefasReport` filtra por período de CRIAÇÃO da tarefa; aqui queremos
// TODAS as tarefas do plano, independente de quando foram criadas — mesmo
// endpoint/filtro `projectPlanId` já existente, sem mudança de API: um range
// largo o bastante pra nunca cortar nada na prática.
const WIDE_FROM = "2000-01-01";
const WIDE_TO = "2099-12-31";

interface Props {
  planId: string;
  space: SpaceConfig;
  currentUserId?: string;
  currentUserName?: string;
  isAdmin?: boolean;
  onClose: () => void;
}

/**
 * Detalhe de um Planejamento (ProjectPlan) — reaproveita `getPlanejamentosReport`
 * (filtrado a 1 plano via `planId`) para o cabeçalho/progresso e
 * `getTarefasReport({ projectPlanId })` para a lista de tarefas vinculadas.
 * Tarefas existentes abrem pelo fluxo do Kanban (`?taskId=`, já usado pelo
 * botão "Abrir tarefa" de Tickets); tarefa NOVA reaproveita o mesmo
 * `TarefaForm` do Kanban num Modal próprio (botão "+ Nova tarefa",
 * IN_PROGRESS apenas) — nenhum formulário/fluxo de tarefa paralelo.
 */
export function PlanejamentoDetalheModal({
  planId,
  space,
  currentUserId,
  currentUserName,
  isAdmin,
  onClose,
}: Props) {
  const [plan, setPlan] = useState<PlanejamentoReportRow | null>(null);
  const [planLoading, setPlanLoading] = useState(true);

  const [tasksPage, setTasksPage] = useState(1);
  const [tasks, setTasks] = useState<PaginatedResult<TarefaReportRow> | null>(
    null,
  );
  const [tasksLoading, setTasksLoading] = useState(true);
  const [showCreateTask, setShowCreateTask] = useState(false);

  const loadPlan = useCallback(() => {
    setPlanLoading(true);
    fetch(
      `/api/painel/relatorios/planejamentos?planId=${planId}&page=1&pageSize=1`,
    )
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => setPlan(j?.report?.plans?.items?.[0] ?? null))
      .finally(() => setPlanLoading(false));
  }, [planId]);

  useEffect(() => {
    loadPlan();
  }, [loadPlan]);

  const loadTasks = useCallback(() => {
    setTasksLoading(true);
    const params = new URLSearchParams({
      from: WIDE_FROM,
      to: WIDE_TO,
      projectPlanId: planId,
      page: String(tasksPage),
      pageSize: "20",
    });
    fetch(`/api/painel/relatorios/tarefas?${params}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => setTasks(j?.report?.tasks ?? null))
      .finally(() => setTasksLoading(false));
  }, [planId, tasksPage]);

  useEffect(() => {
    loadTasks();
  }, [loadTasks]);

  const [actionLoading, setActionLoading] = useState<
    "aprovar" | "faltou-algo" | null
  >(null);

  /**
   * Aprovar/"Faltou algo" só mudam status/reviewedAt/completedAt — mescla
   * isso no `plan` já carregado em vez de refazer o fetch agregado inteiro
   * (progresso/horas/tarefas não mudam com esta ação).
   */
  async function runAction(action: "aprovar" | "faltou-algo") {
    setActionLoading(action);
    try {
      const res = await fetch(`/api/painel/planejamentos/${planId}/${action}`, {
        method: "POST",
      });
      const json = await res.json().catch(() => null);
      if (!res.ok) {
        toast.error(json?.error || "Não foi possível concluir a ação.");
        return;
      }
      setPlan((prev) =>
        prev
          ? {
              ...prev,
              status: json.plan.status,
              reviewedAt: json.plan.reviewedAt,
              completedAt: json.plan.completedAt,
            }
          : prev,
      );
    } finally {
      setActionLoading(null);
    }
  }

  const boardHref = space.showProjects
    ? "/dashboard/projetos"
    : "/dashboard/tarefas";

  return (
    <>
      <Modal title="Planejamento" onClose={onClose}>
        {planLoading ? (
          <p className="text-sm text-navy-100/40">Carregando…</p>
        ) : !plan ? (
          <p className="text-sm text-navy-100/40">
            Planejamento não encontrado — pode ter sido removido, ou pertence a
            outro espaço/tenant.
          </p>
        ) : (
          <div className="space-y-5">
            <div>
              <div className="flex items-center gap-2">
                <h3 className="text-lg font-bold text-white">{plan.name}</h3>
                <span
                  className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${STATUS_LABELS[plan.status].className}`}
                >
                  {STATUS_LABELS[plan.status].label}
                </span>
              </div>
              <p className="mt-1 text-xs text-navy-100/50">
                {fmtDate(plan.startDate)} a {fmtDate(plan.endDate)} ·{" "}
                {plan.durationDays} dia(s)
              </p>
              {plan.meetingTitle && (
                <p className="mt-1 text-xs text-navy-100/50">
                  Reunião de origem:{" "}
                  <span className="text-white">{plan.meetingTitle}</span>
                </p>
              )}
              <p className="mt-1 text-xs text-navy-100/50">
                Complexidade:{" "}
                <span className="text-white">
                  {plan.complexity
                    ? PROJECT_COMPLEXITY_LABELS[plan.complexity]
                    : "—"}
                </span>
                {plan.plannedEstimatedMinutes != null && (
                  <>
                    {" "}
                    · Baseline inicial:{" "}
                    <span className="text-white">
                      {fmtDuration(plan.plannedEstimatedMinutes * 60)}
                    </span>
                  </>
                )}
              </p>
            </div>

            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <ReportKpi
                label="Tarefas"
                value={String(plan.taskCount)}
                icon={ListChecks}
              />
              <ReportKpi
                label="Concluídas"
                value={String(plan.doneCount)}
                icon={ListChecks}
                accent="text-emerald-300"
              />
              <ReportKpi
                label="Pendentes"
                value={String(plan.pendingCount)}
                icon={ListChecks}
              />
              <ReportKpi
                label="Atrasadas"
                value={String(plan.overdueCount)}
                icon={ListChecks}
                accent={plan.overdueCount > 0 ? "text-red-300" : "text-white"}
              />
            </div>

            <div>
              <div className="mb-2 flex items-center justify-between">
                <span className="text-xs uppercase tracking-wide text-navy-100/50">
                  Progresso
                </span>
                <span className="text-xs text-white">
                  {plan.progressPercent == null
                    ? "—"
                    : `${plan.progressPercent}%`}
                </span>
              </div>
              <div className="h-2 w-full overflow-hidden rounded-full bg-white/10">
                <div
                  className="h-full rounded-full bg-emerald-400"
                  style={{ width: `${plan.progressPercent ?? 0}%` }}
                />
              </div>
              <p className="mt-1 text-[11px] text-navy-100/40">
                {plan.estimatedMinutes > 0
                  ? `${fmtDuration(plan.trackedSeconds)} executado / ${fmtDuration(plan.estimatedMinutes * 60)} estimativa das tarefas`
                  : `${fmtDuration(plan.trackedSeconds)} executado`}
              </p>
            </div>

            {plan.status === "IN_REVIEW" && (
              <div className="rounded-xl border border-amber-400/30 bg-amber-400/10 p-4">
                <div className="flex items-start gap-2">
                  <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-300" />
                  <p className="text-sm text-amber-100">
                    Todas as tarefas foram concluídas. Revise o planejamento.
                  </p>
                </div>
                <div className="mt-3 flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => runAction("aprovar")}
                    disabled={actionLoading !== null}
                    className="rounded-lg bg-emerald-500/90 px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-emerald-500 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {actionLoading === "aprovar"
                      ? "Aprovando…"
                      : "Aprovar planejamento"}
                  </button>
                  <button
                    type="button"
                    onClick={() => runAction("faltou-algo")}
                    disabled={actionLoading !== null}
                    className="rounded-lg border border-white/15 px-4 py-2 text-sm font-medium text-navy-100/70 transition-colors hover:bg-white/5 hover:text-white disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {actionLoading === "faltou-algo"
                      ? "Reabrindo…"
                      : "Faltou algo"}
                  </button>
                </div>
              </div>
            )}

            {plan.status === "APPROVED" && (
              <div className="flex items-center gap-2 rounded-lg border border-emerald-400/30 bg-emerald-400/10 px-3 py-2 text-sm text-emerald-200">
                <Lock className="h-4 w-4 shrink-0" />
                <span>
                  Planejamento aprovado
                  {plan.completedAt ? ` em ${fmtDate(plan.completedAt)}` : ""} —
                  ciclo encerrado, somente leitura.
                </span>
              </div>
            )}

            <div>
              <div className="mb-2 flex items-center justify-between">
                <h4 className="text-sm font-semibold text-white">
                  Tarefas do planejamento
                </h4>
                {/* Só em IN_PROGRESS: em revisão, o aviso acima já pede
                 *  "Faltou algo" antes de liberar tarefa nova; aprovado é
                 *  somente leitura — nenhum dos dois mostra este botão. */}
                {plan.status === "IN_PROGRESS" && (
                  <button
                    type="button"
                    onClick={() => setShowCreateTask(true)}
                    className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium text-navy-100/60 transition-colors hover:bg-white/5 hover:text-white"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    Nova tarefa
                  </button>
                )}
              </div>
              {tasksLoading && !tasks ? (
                <p className="text-xs text-navy-100/40">Carregando tarefas…</p>
              ) : !tasks || tasks.items.length === 0 ? (
                <p className="py-3 text-center text-xs text-navy-100/30">
                  Nenhuma tarefa vinculada a este planejamento.
                </p>
              ) : (
                <>
                  <div className="overflow-x-auto">
                    <table className="w-full min-w-[520px] text-sm">
                      <thead className="text-xs uppercase tracking-wide text-navy-100/50">
                        <tr>
                          <th className="py-1.5 text-left">Tarefa</th>
                          <th className="py-1.5 text-left">Responsável</th>
                          <th className="py-1.5 text-left">Prazo</th>
                          <th className="py-1.5 text-right">Executado</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-white/5">
                        {tasks.items.map((t) => (
                          <tr key={t.id}>
                            <td className="py-1.5 text-left">
                              <Link
                                href={`${boardHref}?taskId=${t.id}`}
                                className="font-medium text-white hover:underline"
                              >
                                {t.title}
                              </Link>
                              <span className="ml-2 rounded bg-white/5 px-1.5 py-0.5 text-[10px] text-navy-100/50">
                                {TASK_STATUS_LABELS[t.status]}
                              </span>
                            </td>
                            <td className="py-1.5 text-left text-navy-100/60">
                              {t.assigneeName ?? "—"}
                            </td>
                            <td className="py-1.5 text-left text-navy-100/60">
                              {t.dueDate ? fmtDate(t.dueDate) : "—"}
                            </td>
                            <td className="py-1.5 text-right text-navy-100/60">
                              {t.estimatedMinutes
                                ? `${fmtDuration(t.trackedSeconds)} / ${fmtDuration(t.estimatedMinutes * 60)}`
                                : fmtDuration(t.trackedSeconds)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  <ReportPagination
                    page={tasks.page}
                    pageSize={tasks.pageSize}
                    total={tasks.total}
                    onPageChange={setTasksPage}
                  />
                </>
              )}
            </div>
          </div>
        )}
      </Modal>

      {showCreateTask && plan && (
        <Modal title="Nova tarefa" onClose={() => setShowCreateTask(false)}>
          <TarefaForm
            defaultStatus={space.board.defaultStatus}
            statusOptions={space.board.columns}
            showClients={space.showClients}
            showAssignee={space.showAssignee}
            showTaskCategoryFields={space.showTaskCategoryFields}
            showTaskDateShortcuts={space.showTaskDateShortcuts}
            currentUserId={currentUserId}
            currentUserName={currentUserName}
            space={space.id}
            doneStatuses={space.board.doneStatuses}
            projectPlanId={planId}
            projectPlanName={plan.name}
            isAdmin={isAdmin}
            accent={space.accent}
            onCancel={() => setShowCreateTask(false)}
            onSuccess={() => {
              setShowCreateTask(false);
              // Tarefa nova pendente muda taskCount/pendingCount/progressPercent
              // exibidos no cabeçalho — recarrega os dois agregados, nenhum
              // cálculo novo (mesma fonte, getPlanejamentosReport/getTarefasReport).
              loadPlan();
              loadTasks();
            }}
          />
        </Modal>
      )}
    </>
  );
}
