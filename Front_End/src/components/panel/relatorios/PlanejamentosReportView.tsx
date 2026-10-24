"use client";

import { useCallback, useEffect, useState } from "react";
import { CalendarClock, ListChecks } from "lucide-react";
import { fmtDuration } from "@backend/lib/tarefas/time";
import type { PlanejamentosReportDTO } from "@backend/lib/relatorios/types";
import type { SpaceConfig } from "@backend/lib/spaces/config";
import { PROJECT_COMPLEXITY_LABELS } from "@backend/lib/planejamentos/complexity";
import { ReportKpi } from "./ReportKpi";
import { ReportPagination } from "./ReportPagination";
import { PlanejamentoDetalheModal } from "./PlanejamentoDetalheModal";

/** "2026-06-29" → "29/06/2026". */
function fmtDate(iso: string): string {
  const [y, m, d] = iso.slice(0, 10).split("-");
  return `${d}/${m}/${y}`;
}

/**
 * Relatório de Planejamentos (ProjectPlan) — sem período obrigatório (a
 * quantidade de planos é naturalmente pequena, um por reunião de
 * planejamento encerrada); filtro por período é opcional, sobre `startDate`.
 */
interface Props {
  space: SpaceConfig;
  currentUserId?: string;
  currentUserName?: string;
  isAdmin?: boolean;
}

export function PlanejamentosReportView({
  space,
  currentUserId,
  currentUserName,
  isAdmin,
}: Props) {
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [page, setPage] = useState(1);
  const [data, setData] = useState<PlanejamentosReportDTO | null>(null);
  const [loading, setLoading] = useState(true);
  const [selectedPlanId, setSelectedPlanId] = useState<string | null>(null);

  const load = useCallback(() => {
    setLoading(true);
    const params = new URLSearchParams({ page: String(page), pageSize: "20" });
    if (from) params.set("from", from);
    if (to) params.set("to", to);
    fetch(`/api/painel/relatorios/planejamentos?${params}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => setData(j?.report ?? null))
      .finally(() => setLoading(false));
  }, [from, to, page]);

  useEffect(() => {
    load();
  }, [load]);

  const totalPlans = data?.plans.total ?? 0;
  const totalTasks =
    data?.plans.items.reduce((acc, p) => acc + p.taskCount, 0) ?? 0;
  const totalTracked =
    data?.plans.items.reduce((acc, p) => acc + p.trackedSeconds, 0) ?? 0;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-xs text-navy-100/50">
          Início do planejamento entre
        </span>
        <input
          type="date"
          value={from}
          onChange={(e) => {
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
            setTo(e.target.value);
            setPage(1);
          }}
          className="rounded-lg border border-white/10 bg-navy-950/60 px-2.5 py-1.5 text-xs text-white focus:border-orange-400/60 focus:outline-none"
        />
        {(from || to) && (
          <button
            type="button"
            onClick={() => {
              setFrom("");
              setTo("");
              setPage(1);
            }}
            className="text-xs text-navy-100/50 underline hover:text-white"
          >
            limpar período
          </button>
        )}
      </div>

      {loading && !data ? (
        <p className="text-sm text-navy-100/40">Carregando relatório…</p>
      ) : !data ? (
        <p className="text-sm text-navy-100/40">Não foi possível carregar.</p>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-3">
            <ReportKpi
              label="Planejamentos"
              value={String(totalPlans)}
              icon={CalendarClock}
              hint="nesta página"
            />
            <ReportKpi
              label="Tarefas vinculadas"
              value={String(totalTasks)}
              icon={ListChecks}
              hint="nesta página"
            />
            <ReportKpi
              label="Tempo executado"
              value={fmtDuration(totalTracked)}
              icon={ListChecks}
              hint="nesta página"
            />
          </div>

          <div className="rounded-2xl border border-white/10 bg-white/5 p-5">
            <h2 className="mb-3 inline-flex items-center gap-2 text-sm font-semibold text-white">
              <CalendarClock className="h-4 w-4 text-orange-300" />
              Planejamentos
            </h2>
            {data.plans.items.length === 0 ? (
              <p className="py-4 text-center text-xs text-navy-100/30">
                Nenhum planejamento encontrado.
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[900px] text-sm">
                  <thead className="text-xs uppercase tracking-wide text-navy-100/50">
                    <tr>
                      <th className="py-2 text-left">Planejamento</th>
                      <th className="py-2 text-left">Complexidade</th>
                      <th className="py-2 text-left">Início</th>
                      <th className="py-2 text-left">Término</th>
                      <th className="py-2 text-right">Duração</th>
                      <th className="py-2 text-right">Tarefas</th>
                      <th className="py-2 text-right">Concluídas</th>
                      <th className="py-2 text-right">Pendentes</th>
                      <th className="py-2 text-right">Atrasadas</th>
                      <th className="py-2 text-right">Progresso</th>
                      <th className="py-2 text-right">Est. × exec.</th>
                      <th className="py-2 text-left pl-4">Reunião de origem</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/5">
                    {data.plans.items.map((p) => (
                      <tr key={p.id}>
                        <td className="py-2 text-left">
                          <button
                            type="button"
                            onClick={() => setSelectedPlanId(p.id)}
                            className="font-medium text-white hover:underline"
                            title="Ver detalhe do planejamento"
                          >
                            {p.name}
                          </button>
                        </td>
                        <td className="py-2 text-left text-navy-100/60">
                          {p.complexity
                            ? `${PROJECT_COMPLEXITY_LABELS[p.complexity]}${
                                p.plannedEstimatedMinutes != null
                                  ? ` · ${fmtDuration(p.plannedEstimatedMinutes * 60)}`
                                  : ""
                              }`
                            : "—"}
                        </td>
                        <td className="py-2 text-left text-navy-100/60">
                          {fmtDate(p.startDate)}
                        </td>
                        <td className="py-2 text-left text-navy-100/60">
                          {fmtDate(p.endDate)}
                        </td>
                        <td className="py-2 text-right text-navy-100/60">
                          {p.durationDays} dia(s)
                        </td>
                        <td className="py-2 text-right text-navy-100/60">
                          {p.taskCount}
                        </td>
                        <td className="py-2 text-right text-emerald-300">
                          {p.doneCount}
                        </td>
                        <td className="py-2 text-right text-navy-100/60">
                          {p.pendingCount}
                        </td>
                        <td
                          className={`py-2 text-right ${p.overdueCount > 0 ? "text-red-300" : "text-navy-100/60"}`}
                        >
                          {p.overdueCount}
                        </td>
                        <td className="py-2 text-right text-white">
                          {p.progressPercent == null
                            ? "—"
                            : `${p.progressPercent}%`}
                        </td>
                        <td className="py-2 text-right text-navy-100/60">
                          {p.estimatedMinutes > 0
                            ? `${fmtDuration(p.trackedSeconds)} / ${fmtDuration(p.estimatedMinutes * 60)}`
                            : fmtDuration(p.trackedSeconds)}
                        </td>
                        <td className="py-2 pl-4 text-left text-navy-100/60">
                          {p.meetingTitle ?? "—"}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            <ReportPagination
              page={data.plans.page}
              pageSize={data.plans.pageSize}
              total={data.plans.total}
              onPageChange={setPage}
            />
          </div>
        </>
      )}

      {selectedPlanId && (
        <PlanejamentoDetalheModal
          planId={selectedPlanId}
          space={space}
          currentUserId={currentUserId}
          currentUserName={currentUserName}
          isAdmin={isAdmin}
          onClose={() => setSelectedPlanId(null)}
        />
      )}
    </div>
  );
}
