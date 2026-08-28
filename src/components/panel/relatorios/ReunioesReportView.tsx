"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Presentation, ListChecks, CalendarClock } from "lucide-react";
import { fmtDuration } from "@/lib/tarefas/time";
import {
  MEETING_STATUS_LABELS,
  type MeetingStatus,
} from "@/lib/reunioes/types";
import type { ReunioesReportDTO } from "@/lib/relatorios/types";
import { ReportKpi } from "./ReportKpi";
import { ReportPagination } from "./ReportPagination";
import { reportPresetRange, type ReportPeriodPreset } from "./periodPresets";

interface Props {
  team: { id: string; name: string }[];
}

const MEETING_STATUSES: MeetingStatus[] = ["IN_PROGRESS", "ENDED", "CANCELLED"];

/** ISO → "29/06 14:30". */
function fmtDateTime(iso: string): string {
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${pad(d.getDate())}/${pad(d.getMonth() + 1)} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function ReunioesReportView({ team }: Props) {
  const initial = useMemo(() => reportPresetRange("mes"), []);
  const [preset, setPreset] = useState<ReportPeriodPreset>("mes");
  const [from, setFrom] = useState(initial.from);
  const [to, setTo] = useState(initial.to);
  const [status, setStatus] = useState<MeetingStatus | "">("");
  const [responsavelId, setResponsavelId] = useState("");
  const [page, setPage] = useState(1);
  const [data, setData] = useState<ReunioesReportDTO | null>(null);
  const [loading, setLoading] = useState(true);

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
    if (responsavelId) params.set("responsavelId", responsavelId);
    fetch(`/api/painel/relatorios/reunioes?${params}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => setData(j?.report ?? null))
      .finally(() => setLoading(false));
  }, [from, to, status, responsavelId, page]);

  useEffect(() => {
    load();
  }, [load]);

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
            setStatus(e.target.value as MeetingStatus | "");
            setPage(1);
          }}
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

        <select
          value={responsavelId}
          onChange={(e) => {
            setResponsavelId(e.target.value);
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
      </div>

      {loading && !data ? (
        <p className="text-sm text-navy-100/40">Carregando relatório…</p>
      ) : !data ? (
        <p className="text-sm text-navy-100/40">Não foi possível carregar.</p>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <ReportKpi
              label="Reuniões"
              value={String(data.totalMeetings)}
              icon={Presentation}
              hint="no período"
            />
            <ReportKpi
              label="Duração total"
              value={fmtDuration(data.totalDurationSeconds)}
              icon={CalendarClock}
            />
            <ReportKpi
              label="Encerradas"
              value={String(data.byStatus.ENDED)}
              icon={Presentation}
              accent="text-emerald-300"
            />
            <ReportKpi
              label="Em andamento"
              value={String(data.byStatus.IN_PROGRESS)}
              icon={Presentation}
              accent="text-sky-300"
            />
          </div>

          <div className="rounded-2xl border border-white/10 bg-white/5 p-5">
            <h2 className="mb-3 inline-flex items-center gap-2 text-sm font-semibold text-white">
              <ListChecks className="h-4 w-4 text-orange-300" />
              Reuniões do período
            </h2>
            {data.meetings.items.length === 0 ? (
              <p className="py-4 text-center text-xs text-navy-100/30">
                Nenhuma reunião no período.
              </p>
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
                      <th className="py-2 text-left pl-4">Planejamento</th>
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
          </div>
        </>
      )}
    </div>
  );
}
