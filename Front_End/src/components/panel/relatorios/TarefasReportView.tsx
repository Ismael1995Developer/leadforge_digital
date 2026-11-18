"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import {
  ListChecks,
  CheckCircle2,
  Loader2,
  AlarmClockOff,
  XCircle,
  Gauge,
  TrendingUp,
  Users,
} from "lucide-react";
import { fmtDuration } from "@backend/lib/tarefas/time";
import {
  TASK_STATUS_LABELS,
  PRIORITY_LABELS,
  PRIORITIES,
  type TaskStatus,
  type Priority,
} from "@backend/lib/tarefas/types";
import type { TarefasReportDTO } from "@backend/lib/relatorios/types";
import type { SpaceConfig } from "@backend/lib/spaces/config";
import { ReportKpi } from "./ReportKpi";
import { ReportPagination } from "./ReportPagination";
import { ReportBarChart, ReportEvolutionChart } from "./LazyReportCharts";
import {
  ReportEmpty,
  ReportFrame,
  ReportSection,
  usePageForQuery,
  useReportData,
} from "./ReportFrame";
import type { ReportFiltersState } from "./ReportFiltersBar";

interface Props {
  space: SpaceConfig;
  filters: ReportFiltersState;
}

/** "2026-06-29" → "29/06/2026". */
function fmtDate(iso: string | null): string {
  if (!iso) return "—";
  const [y, m, d] = iso.slice(0, 10).split("-");
  return `${d}/${m}/${y}`;
}

const selectCls =
  "rounded-lg border border-white/10 bg-navy-950/60 px-2.5 py-1.5 text-xs text-white focus:outline-none";

/**
 * Aba Tarefas — período, colaborador (responsável) e projeto vêm dos filtros
 * globais; status e prioridade continuam como refinamento desta aba.
 */
export function TarefasReportView({ space, filters }: Props) {
  const [status, setStatus] = useState<TaskStatus | "">("");
  const [priority, setPriority] = useState<Priority | "">("");

  const statusOptions: TaskStatus[] = useMemo(() => {
    const fromBoard = space.board.columns.map((c) => c.status);
    return [...new Set([...fromBoard, "CANCELLED" as TaskStatus])];
  }, [space]);

  const query = useMemo(() => {
    const params = new URLSearchParams({ from: filters.from, to: filters.to });
    if (filters.userId) params.set("assigneeId", filters.userId);
    if (filters.projectPlanId)
      params.set("projectPlanId", filters.projectPlanId);
    if (status) params.set("status", status);
    if (priority) params.set("priority", priority);
    return params.toString();
  }, [filters, status, priority]);
  const [page, setPage] = usePageForQuery(query);
  const { data, loading, error, reload } = useReportData<TarefasReportDTO>(
    `/api/painel/relatorios/tarefas?${query}&page=${page}&pageSize=20`,
  );

  const adherence = data?.adherencePercent;

  return (
    <div className="space-y-4">
      <div className="print-hide flex flex-wrap items-center gap-2">
        <label className="sr-only" htmlFor="tarefas-status">
          Status
        </label>
        <select
          id="tarefas-status"
          value={status}
          onChange={(e) => setStatus(e.target.value as TaskStatus | "")}
          className={selectCls}
        >
          <option value="" className="bg-navy-950">
            Todos os status
          </option>
          {statusOptions.map((s) => (
            <option key={s} value={s} className="bg-navy-950">
              {TASK_STATUS_LABELS[s]}
            </option>
          ))}
        </select>
        <label className="sr-only" htmlFor="tarefas-prioridade">
          Prioridade
        </label>
        <select
          id="tarefas-prioridade"
          value={priority}
          onChange={(e) => setPriority(e.target.value as Priority | "")}
          className={selectCls}
        >
          <option value="" className="bg-navy-950">
            Todas as prioridades
          </option>
          {PRIORITIES.map((p) => (
            <option key={p} value={p} className="bg-navy-950">
              {PRIORITY_LABELS[p]}
            </option>
          ))}
        </select>
      </div>

      <ReportFrame
        loading={loading}
        error={error}
        hasData={Boolean(data)}
        onRetry={reload}
      >
        {data && (
          <div className="space-y-6">
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              <ReportKpi
                label="Total criado"
                value={String(data.totalCreated)}
                icon={ListChecks}
                hint="no período"
              />
              <ReportKpi
                label="Concluídas"
                value={String(data.done)}
                icon={CheckCircle2}
                accent="text-emerald-300"
                hint={
                  data.completionRatePercent == null
                    ? undefined
                    : `taxa de conclusão ${data.completionRatePercent}%`
                }
              />
              <ReportKpi
                label="Pendentes"
                value={String(data.inProgress)}
                icon={Loader2}
                accent="text-sky-300"
                hint="em aberto hoje"
              />
              <ReportKpi
                label="Atrasadas"
                value={String(data.overdue)}
                icon={AlarmClockOff}
                accent={data.overdue > 0 ? "text-red-300" : "text-white"}
                hint="em aberto com prazo vencido"
              />
              <ReportKpi
                label="Canceladas"
                value={String(data.cancelled)}
                icon={XCircle}
                accent="text-navy-100/60"
                hint="no período"
              />
              <ReportKpi
                label="Tempo total executado"
                value={fmtDuration(data.trackedSeconds)}
                icon={ListChecks}
                hint="apontado no período"
              />
              <ReportKpi
                label="Estimado × executado"
                value={adherence == null ? "—" : `${adherence}%`}
                icon={Gauge}
                accent={
                  adherence == null
                    ? "text-white"
                    : adherence > 110
                      ? "text-red-300"
                      : "text-emerald-300"
                }
                hint={
                  data.estimatedSeconds > 0
                    ? `concluídas: ${fmtDuration(data.doneTrackedSeconds)} de ${fmtDuration(data.estimatedSeconds)} estimadas`
                    : "concluídas sem estimativa"
                }
              />
            </div>

            <ReportSection title="Criadas × concluídas" icon={TrendingUp}>
              <ReportEvolutionChart
                ariaLabel="Evolução de tarefas criadas e concluídas"
                series={["Criadas", "Concluídas"]}
                points={data.evolution.map((p) => ({
                  label: p.label,
                  values: [p.created, p.completed],
                }))}
              />
              <p className="mt-2 text-[11px] text-navy-100/40">
                Criadas pela data de criação; concluídas pela data de conclusão.
              </p>
            </ReportSection>

            <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
              <ReportSection title="Por status">
                <ReportBarChart
                  ariaLabel="Tarefas por status"
                  series={["Tarefas"]}
                  rows={data.byStatus.map((s) => ({
                    label: s.label,
                    values: [s.count],
                  }))}
                />
              </ReportSection>
              <ReportSection title="Por projeto">
                <ReportBarChart
                  ariaLabel="Tarefas por projeto"
                  series={["Criadas", "Concluídas"]}
                  rows={data.byProject.map((p) => ({
                    label: p.label,
                    values: [p.total, p.done],
                    href: p.key ? `/dashboard/planejamentos/${p.key}` : null,
                  }))}
                />
              </ReportSection>
            </div>

            <ReportSection title="Por responsável" icon={Users}>
              {data.byAssignee.length === 0 ? (
                <ReportEmpty>Nenhuma tarefa com esses filtros.</ReportEmpty>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[640px] text-sm">
                    <thead className="text-xs uppercase tracking-wide text-navy-100/50">
                      <tr>
                        <th className="py-2 text-left">Responsável</th>
                        <th className="py-2 text-right">Criadas</th>
                        <th className="py-2 text-right">Concluídas</th>
                        <th className="py-2 text-right">Pendentes</th>
                        <th className="py-2 text-right">
                          Estimado (concluídas)
                        </th>
                        <th className="py-2 text-right">Apontado</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-white/5">
                      {data.byAssignee.map((a) => (
                        <tr key={a.key ?? "none"}>
                          <td className="py-2 text-left text-white">
                            {a.label}
                          </td>
                          <td className="py-2 text-right text-navy-100/60">
                            {a.total}
                          </td>
                          <td className="py-2 text-right text-emerald-300">
                            {a.done}
                          </td>
                          <td className="py-2 text-right text-navy-100/60">
                            {a.pending}
                          </td>
                          <td className="py-2 text-right text-navy-100/60">
                            {fmtDuration(a.estimatedSeconds)}
                          </td>
                          <td className="py-2 text-right text-white">
                            {fmtDuration(a.trackedSeconds)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </ReportSection>

            <ReportSection title="Tarefas do período" icon={ListChecks}>
              {data.tasks.items.length === 0 ? (
                <ReportEmpty>
                  Nenhuma tarefa criada, concluída, cancelada ou com tempo
                  apontado no período.
                </ReportEmpty>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[820px] text-sm">
                    <thead className="text-xs uppercase tracking-wide text-navy-100/50">
                      <tr>
                        <th className="py-2 text-left">Tarefa</th>
                        <th className="py-2 text-left">Responsável</th>
                        <th className="py-2 text-left">Prioridade</th>
                        <th className="py-2 text-left">Prazo</th>
                        <th className="py-2 text-right">No período</th>
                        <th className="py-2 pl-4 text-left">Origem</th>
                        <th className="py-2 text-left">Projeto</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-white/5">
                      {data.tasks.items.map((t) => (
                        <tr key={t.id}>
                          <td className="py-2 text-left">
                            <Link
                              href={`/dashboard/tarefas?taskId=${t.id}`}
                              className="font-medium text-white hover:underline"
                            >
                              {t.title}
                            </Link>
                            <span className="ml-2 rounded bg-white/5 px-1.5 py-0.5 text-[10px] text-navy-100/50">
                              {TASK_STATUS_LABELS[t.status]}
                            </span>
                          </td>
                          <td className="py-2 text-left text-navy-100/60">
                            {t.assigneeName ?? "—"}
                          </td>
                          <td className="py-2 text-left text-navy-100/60">
                            {PRIORITY_LABELS[t.priority]}
                          </td>
                          <td className="py-2 text-left text-navy-100/60">
                            {fmtDate(t.dueDate)}
                          </td>
                          <td className="py-2 text-right font-medium text-white">
                            {fmtDuration(t.periodSeconds)}
                          </td>
                          <td className="py-2 pl-4 text-left text-navy-100/60">
                            {t.meetingTitle ?? "Manual"}
                          </td>
                          <td className="py-2 text-left text-navy-100/60">
                            {t.projectPlanName ?? "—"}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
              <ReportPagination
                page={data.tasks.page}
                pageSize={data.tasks.pageSize}
                total={data.tasks.total}
                onPageChange={setPage}
              />
            </ReportSection>
          </div>
        )}
      </ReportFrame>
    </div>
  );
}
