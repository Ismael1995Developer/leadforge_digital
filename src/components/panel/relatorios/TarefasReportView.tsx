"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  ListChecks,
  CheckCircle2,
  Loader2,
  AlarmClockOff,
  XCircle,
  Gauge,
} from "lucide-react";
import { fmtDuration } from "@/lib/tarefas/time";
import {
  TASK_STATUS_LABELS,
  PRIORITY_LABELS,
  PRIORITIES,
  type TaskStatus,
  type Priority,
} from "@/lib/tarefas/types";
import type { TarefasReportDTO } from "@/lib/relatorios/types";
import type { SpaceConfig } from "@/lib/spaces/config";
import { ReportKpi } from "./ReportKpi";
import { ReportPagination } from "./ReportPagination";
import { reportPresetRange, type ReportPeriodPreset } from "./periodPresets";

interface Props {
  space: SpaceConfig;
  team: { id: string; name: string }[];
  plans: { id: string; name: string }[];
}

/** "2026-06-29" → "29/06/2026". */
function fmtDate(iso: string | null): string {
  if (!iso) return "—";
  const [y, m, d] = iso.slice(0, 10).split("-");
  return `${d}/${m}/${y}`;
}

export function TarefasReportView({ space, team, plans }: Props) {
  const initial = useMemo(() => reportPresetRange("semana"), []);
  const [preset, setPreset] = useState<ReportPeriodPreset>("semana");
  const [from, setFrom] = useState(initial.from);
  const [to, setTo] = useState(initial.to);
  const [status, setStatus] = useState<TaskStatus | "">("");
  const [assigneeId, setAssigneeId] = useState("");
  const [priority, setPriority] = useState<Priority | "">("");
  const [projectPlanId, setProjectPlanId] = useState("");
  const [page, setPage] = useState(1);
  const [data, setData] = useState<TarefasReportDTO | null>(null);
  const [loading, setLoading] = useState(true);

  const statusOptions: TaskStatus[] = useMemo(() => {
    const fromBoard = space.board.columns.map((c) => c.status);
    return [...new Set([...fromBoard, "CANCELLED" as TaskStatus])];
  }, [space]);

  const applyPreset = (p: Exclude<ReportPeriodPreset, "custom">) => {
    const r = reportPresetRange(p);
    setPreset(p);
    setFrom(r.from);
    setTo(r.to);
    setPage(1);
  };

  const load = useCallback(() => {
    setLoading(true);
    const params = new URLSearchParams({
      from,
      to,
      page: String(page),
      pageSize: "20",
    });
    if (status) params.set("status", status);
    if (assigneeId) params.set("assigneeId", assigneeId);
    if (priority) params.set("priority", priority);
    if (projectPlanId) params.set("projectPlanId", projectPlanId);
    fetch(`/api/painel/relatorios/tarefas?${params}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => setData(j?.report ?? null))
      .finally(() => setLoading(false));
  }, [from, to, status, assigneeId, priority, projectPlanId, page]);

  useEffect(() => {
    load();
  }, [load]);

  const adherence = data?.adherencePercent;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex rounded-lg border border-white/10 p-0.5">
          {(["semana", "mes"] as const).map((p) => (
            <button
              key={p}
              type="button"
              onClick={() => applyPreset(p)}
              className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
                preset === p
                  ? "bg-white/10 text-white"
                  : "text-navy-100/60 hover:text-white"
              }`}
            >
              {p === "semana" ? "Semana" : "Mês"}
            </button>
          ))}
        </div>
        <input
          type="date"
          value={from}
          onChange={(e) => {
            setPreset("custom");
            setFrom(e.target.value);
            setPage(1);
          }}
          className="rounded-lg border border-white/10 bg-navy-950/60 px-2.5 py-1.5 text-xs text-white focus:border-orange-400/60 focus:outline-none"
        />
        <span className="text-navy-100/30">–</span>
        <input
          type="date"
          value={to}
          onChange={(e) => {
            setPreset("custom");
            setTo(e.target.value);
            setPage(1);
          }}
          className="rounded-lg border border-white/10 bg-navy-950/60 px-2.5 py-1.5 text-xs text-white focus:border-orange-400/60 focus:outline-none"
        />

        <select
          value={status}
          onChange={(e) => {
            setStatus(e.target.value as TaskStatus | "");
            setPage(1);
          }}
          className="rounded-lg border border-white/10 bg-navy-950/60 px-2.5 py-1.5 text-xs text-white focus:outline-none"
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

        <select
          value={assigneeId}
          onChange={(e) => {
            setAssigneeId(e.target.value);
            setPage(1);
          }}
          className="rounded-lg border border-white/10 bg-navy-950/60 px-2.5 py-1.5 text-xs text-white focus:outline-none"
        >
          <option value="" className="bg-navy-950">
            Todos os responsáveis
          </option>
          {team.map((t) => (
            <option key={t.id} value={t.id} className="bg-navy-950">
              {t.name}
            </option>
          ))}
        </select>

        <select
          value={priority}
          onChange={(e) => {
            setPriority(e.target.value as Priority | "");
            setPage(1);
          }}
          className="rounded-lg border border-white/10 bg-navy-950/60 px-2.5 py-1.5 text-xs text-white focus:outline-none"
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

        {plans.length > 0 && (
          <select
            value={projectPlanId}
            onChange={(e) => {
              setProjectPlanId(e.target.value);
              setPage(1);
            }}
            className="rounded-lg border border-white/10 bg-navy-950/60 px-2.5 py-1.5 text-xs text-white focus:outline-none"
          >
            <option value="" className="bg-navy-950">
              Todos os planejamentos
            </option>
            {plans.map((p) => (
              <option key={p.id} value={p.id} className="bg-navy-950">
                {p.name}
              </option>
            ))}
          </select>
        )}
      </div>

      {loading && !data ? (
        <p className="text-sm text-navy-100/40">Carregando relatório…</p>
      ) : !data ? (
        <p className="text-sm text-navy-100/40">Não foi possível carregar.</p>
      ) : (
        <>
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
            />
            <ReportKpi
              label="Em andamento"
              value={String(data.inProgress)}
              icon={Loader2}
              accent="text-sky-300"
            />
            <ReportKpi
              label="Atrasadas"
              value={String(data.overdue)}
              icon={AlarmClockOff}
              accent={data.overdue > 0 ? "text-red-300" : "text-white"}
            />
            <ReportKpi
              label="Canceladas"
              value={String(data.cancelled)}
              icon={XCircle}
              accent="text-navy-100/60"
            />
            <ReportKpi
              label="Tempo total executado"
              value={fmtDuration(data.trackedSeconds)}
              icon={ListChecks}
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
                  ? `estimado ${fmtDuration(data.estimatedSeconds)}`
                  : "sem estimativas"
              }
            />
          </div>

          <div className="rounded-2xl border border-white/10 bg-white/5 p-5">
            <h2 className="mb-3 inline-flex items-center gap-2 text-sm font-semibold text-white">
              <ListChecks className="h-4 w-4 text-orange-300" />
              Tarefas do período
            </h2>
            {data.tasks.items.length === 0 ? (
              <p className="py-4 text-center text-xs text-navy-100/30">
                Nenhuma tarefa criada com esses filtros.
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[820px] text-sm">
                  <thead className="text-xs uppercase tracking-wide text-navy-100/50">
                    <tr>
                      <th className="py-2 text-left">Tarefa</th>
                      <th className="py-2 text-left">Responsável</th>
                      <th className="py-2 text-left">Prioridade</th>
                      <th className="py-2 text-left">Prazo</th>
                      <th className="py-2 text-right">Executado</th>
                      <th className="py-2 text-left pl-4">Origem</th>
                      <th className="py-2 text-left">Planejamento</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/5">
                    {data.tasks.items.map((t) => (
                      <tr key={t.id}>
                        <td className="py-2 text-left">
                          <span className="font-medium text-white">
                            {t.title}
                          </span>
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
                          {fmtDuration(t.trackedSeconds)}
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
          </div>
        </>
      )}
    </div>
  );
}
