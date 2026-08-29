"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { ListChecks } from "lucide-react";
import { Modal } from "@/components/panel/Modal";
import { fmtDuration } from "@/lib/tarefas/time";
import { TASK_STATUS_LABELS } from "@/lib/tarefas/types";
import type {
  PlanejamentoReportRow,
  TarefaReportRow,
  PaginatedResult,
} from "@/lib/relatorios/types";
import type { SpaceConfig } from "@/lib/spaces/config";
import { ReportKpi } from "./ReportKpi";
import { ReportPagination } from "./ReportPagination";

/** "2026-06-29" → "29/06/2026". */
function fmtDate(iso: string): string {
  const [y, m, d] = iso.slice(0, 10).split("-");
  return `${d}/${m}/${y}`;
}

// `getTarefasReport` filtra por período de CRIAÇÃO da tarefa; aqui queremos
// TODAS as tarefas do plano, independente de quando foram criadas — mesmo
// endpoint/filtro `projectPlanId` já existente, sem mudança de API: um range
// largo o bastante pra nunca cortar nada na prática.
const WIDE_FROM = "2000-01-01";
const WIDE_TO = "2099-12-31";

interface Props {
  planId: string;
  space: SpaceConfig;
  onClose: () => void;
}

/**
 * Detalhe de um Planejamento (ProjectPlan) — reaproveita `getPlanejamentosReport`
 * (filtrado a 1 plano via `planId`) para o cabeçalho/progresso e
 * `getTarefasReport({ projectPlanId })` para a lista de tarefas vinculadas.
 * Tarefas abrem pelo fluxo existente do Kanban (`?taskId=`, já usado pelo
 * botão "Abrir tarefa" de Tickets) — nenhum modal/visualização de tarefa novo.
 */
export function PlanejamentoDetalheModal({ planId, space, onClose }: Props) {
  const [plan, setPlan] = useState<PlanejamentoReportRow | null>(null);
  const [planLoading, setPlanLoading] = useState(true);

  const [tasksPage, setTasksPage] = useState(1);
  const [tasks, setTasks] = useState<PaginatedResult<TarefaReportRow> | null>(
    null,
  );
  const [tasksLoading, setTasksLoading] = useState(true);

  useEffect(() => {
    setPlanLoading(true);
    fetch(
      `/api/painel/relatorios/planejamentos?planId=${planId}&page=1&pageSize=1`,
    )
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => setPlan(j?.report?.plans?.items?.[0] ?? null))
      .finally(() => setPlanLoading(false));
  }, [planId]);

  useEffect(() => {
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

  const boardHref = space.showProjects
    ? "/dashboard/projetos"
    : "/dashboard/tarefas";

  return (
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
            <h3 className="text-lg font-bold text-white">{plan.name}</h3>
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
                ? `${fmtDuration(plan.trackedSeconds)} executado / ${fmtDuration(plan.estimatedMinutes * 60)} estimado`
                : `${fmtDuration(plan.trackedSeconds)} executado`}
            </p>
          </div>

          <div>
            <h4 className="mb-2 text-sm font-semibold text-white">
              Tarefas do planejamento
            </h4>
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
  );
}
