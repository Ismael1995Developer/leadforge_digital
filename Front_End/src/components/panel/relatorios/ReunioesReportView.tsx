"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import {
  Presentation,
  ListChecks,
  CalendarClock,
  FolderKanban,
  TrendingUp,
} from "lucide-react";
import { fmtDuration } from "@backend/lib/tarefas/time";
import {
  MEETING_STATUS_LABELS,
  type MeetingStatus,
} from "@backend/lib/reunioes/types";
import type { ReunioesReportDTO } from "@backend/lib/relatorios/types";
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

const MEETING_STATUSES: MeetingStatus[] = ["IN_PROGRESS", "ENDED", "CANCELLED"];

/** ISO → "29/06 14:30". */
function fmtDateTime(iso: string): string {
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${pad(d.getDate())}/${pad(d.getMonth() + 1)} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/**
 * Aba Reuniões — período, colaborador (quem conduziu) e projeto vêm dos
 * filtros globais; status continua como refinamento desta aba.
 */
export function ReunioesReportView({
  filters,
}: {
  filters: ReportFiltersState;
}) {
  const [status, setStatus] = useState<MeetingStatus | "">("");

  const query = useMemo(() => {
    const params = new URLSearchParams({ from: filters.from, to: filters.to });
    if (filters.userId) params.set("responsavelId", filters.userId);
    if (filters.projectPlanId)
      params.set("projectPlanId", filters.projectPlanId);
    if (status) params.set("status", status);
    return params.toString();
  }, [filters, status]);
  const [page, setPage] = usePageForQuery(query);
  const { data, loading, error, reload } = useReportData<ReunioesReportDTO>(
    `/api/painel/relatorios/reunioes?${query}&page=${page}&pageSize=20`,
  );

  return (
    <div className="space-y-4">
      <div className="print-hide flex flex-wrap items-center gap-2">
        <label className="sr-only" htmlFor="reunioes-status">
          Status
        </label>
        <select
          id="reunioes-status"
          value={status}
          onChange={(e) => setStatus(e.target.value as MeetingStatus | "")}
          className="rounded-lg border border-white/10 bg-navy-950/60 px-2.5 py-1.5 text-xs text-white focus:outline-none"
        >
          <option value="" className="bg-navy-950">
            Todos os status
          </option>
          {MEETING_STATUSES.map((s) => (
            <option key={s} value={s} className="bg-navy-950">
              {MEETING_STATUS_LABELS[s]}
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
                label="Reuniões"
                value={String(data.totalMeetings)}
                icon={Presentation}
                hint={`${data.byStatus.ENDED} encerradas · ${data.byStatus.IN_PROGRESS} em andamento`}
              />
              <ReportKpi
                label="Duração total"
                value={fmtDuration(data.totalDurationSeconds)}
                icon={CalendarClock}
              />
              <ReportKpi
                label="Tarefas geradas"
                value={String(data.tasksGenerated)}
                icon={ListChecks}
                hint={`${data.tasksGeneratedPending} pendentes`}
              />
              <ReportKpi
                label="Projetos"
                value={`${data.relatedProjects} relacionados`}
                icon={FolderKanban}
                hint={`${data.originatedProjects} originados das reuniões`}
              />
            </div>

            <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
              <ReportSection title="Reuniões por período" icon={TrendingUp}>
                <ReportEvolutionChart
                  ariaLabel="Reuniões por período"
                  series={["Reuniões"]}
                  points={data.evolution.map((p) => ({
                    label: p.label,
                    values: [p.count],
                  }))}
                />
              </ReportSection>
              <ReportSection title="Por projeto">
                <ReportBarChart
                  ariaLabel="Reuniões por projeto"
                  series={["Reuniões"]}
                  rows={data.byProject.map((p) => ({
                    label: p.label,
                    values: [p.count],
                    href: p.key ? `/dashboard/planejamentos/${p.key}` : null,
                  }))}
                />
              </ReportSection>
            </div>

            <ReportSection
              title="Reuniões do período"
              icon={ListChecks}
              action={
                <Link
                  href="/dashboard/reunioes"
                  className="print-hide text-xs text-orange-300 hover:underline"
                >
                  Abrir Reuniões
                </Link>
              }
            >
              {data.meetings.items.length === 0 ? (
                <ReportEmpty>Nenhuma reunião no período.</ReportEmpty>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[920px] text-sm">
                    <thead className="text-xs uppercase tracking-wide text-navy-100/50">
                      <tr>
                        <th className="py-2 text-left">Assunto</th>
                        <th className="py-2 text-left">Quando</th>
                        <th className="py-2 text-right">Duração</th>
                        <th className="py-2 text-left">Responsável</th>
                        <th className="py-2 text-left">Participantes</th>
                        <th className="py-2 text-right">Tarefas geradas</th>
                        <th className="py-2 text-right">Pendências</th>
                        <th className="py-2 pl-4 text-left">Planejamento</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-white/5">
                      {data.meetings.items.map((m) => (
                        <tr key={m.id}>
                          <td className="py-2 text-left">
                            <span className="font-medium text-white">
                              {m.title}
                            </span>
                            <span className="ml-2 rounded bg-white/5 px-1.5 py-0.5 text-[10px] text-navy-100/50">
                              {MEETING_STATUS_LABELS[m.status]}
                            </span>
                          </td>
                          <td className="py-2 text-left text-navy-100/60">
                            {fmtDateTime(m.startedAt)}
                          </td>
                          <td className="py-2 text-right text-navy-100/60">
                            {fmtDuration(m.durationSeconds)}
                          </td>
                          <td className="py-2 text-left text-navy-100/60">
                            {m.responsavelName ?? "—"}
                          </td>
                          <td className="py-2 text-left text-navy-100/60">
                            {m.participantes ?? "—"}
                          </td>
                          <td className="py-2 text-right text-navy-100/60">
                            {m.tasksGenerated}
                          </td>
                          <td
                            className={`py-2 text-right ${m.pendingTasks > 0 ? "text-amber-300" : "text-navy-100/60"}`}
                          >
                            {m.pendingTasks}
                          </td>
                          <td className="py-2 pl-4 text-left text-navy-100/60">
                            {m.planGenerated ? "Sim" : "—"}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
              <ReportPagination
                page={data.meetings.page}
                pageSize={data.meetings.pageSize}
                total={data.meetings.total}
                onPageChange={setPage}
              />
            </ReportSection>
          </div>
        )}
      </ReportFrame>
    </div>
  );
}
