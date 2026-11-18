"use client";

/**
 * Aba Projetos (Fase C3) — indicadores do mesmo read-model da área Projetos.
 * Horas no formato baseline + adicional aprovado = autorizado × executado:
 * o adicional fica em 0 até a Fase D existir.
 */

import Link from "next/link";
import {
  Bug,
  CheckCircle2,
  CircleDollarSign,
  FolderKanban,
  Gauge,
  ShieldCheck,
  Timer,
} from "lucide-react";
import { fmtDuration } from "@backend/lib/tarefas/time";
import { fmtMinutes, fmtMoneyCents } from "@backend/lib/relatorios/snapshot";
import type { ProjectsReportDTO } from "@backend/lib/relatorios/types";
import { ReportKpi } from "./ReportKpi";
import { hoursTick } from "./chart-format";
import { ReportBarChart } from "./LazyReportCharts";
import {
  ReportEmpty,
  ReportFrame,
  ReportSection,
  useReportData,
} from "./ReportFrame";
import {
  reportFiltersQuery,
  type ReportFiltersState,
} from "./ReportFiltersBar";

const STATUS_LABELS: Record<string, string> = {
  IN_PROGRESS: "Em execução",
  IN_WARRANTY: "Em garantia",
  WARRANTY_ENDED: "Garantia encerrada",
  COMPLETED: "Concluído",
};

const hoursFmt = (m: number) => fmtMinutes(m);

export function ProjetosReportView({
  filters,
}: {
  filters: ReportFiltersState;
}) {
  const { data, loading, error, reload } = useReportData<ProjectsReportDTO>(
    `/api/painel/relatorios/projetos?${reportFiltersQuery(filters)}`,
  );

  return (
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
              label="Projetos no período"
              value={String(data.totals.listed)}
              icon={FolderKanban}
              hint={`${data.totals.createdInPeriod} criados · ${data.totals.completedInPeriod} concluídos`}
            />
            <ReportKpi
              label="Ativos"
              value={String(data.totals.active)}
              icon={Gauge}
              accent="text-sky-300"
            />
            <ReportKpi
              label="Em Beta"
              value={String(data.totals.inBeta)}
              icon={Bug}
              accent="text-orange-300"
            />
            <ReportKpi
              label="Em garantia"
              value={String(data.totals.inWarranty)}
              icon={ShieldCheck}
              accent="text-emerald-300"
              hint={`${data.totals.warrantyEnded} com garantia encerrada`}
            />
          </div>

          <ReportSection title="Horas" icon={Timer}>
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
              <ReportKpi
                label="Baseline"
                value={fmtMinutes(data.hours.baselineMinutes)}
                icon={Timer}
              />
              <ReportKpi
                label="Adicional aprovado"
                value={fmtMinutes(data.hours.approvedAdditionalMinutes)}
                icon={Timer}
                accent="text-navy-100/60"
                hint="aprovação de horas complementares ainda não existe"
              />
              <ReportKpi
                label="Autorizado"
                value={fmtMinutes(data.hours.authorizedMinutes)}
                icon={CheckCircle2}
              />
              <ReportKpi
                label="Executado"
                value={fmtMinutes(data.hours.executedMinutes)}
                icon={Timer}
              />
              <ReportKpi
                label="Desvio"
                value={fmtMinutes(data.hours.deviationMinutes)}
                icon={Gauge}
                accent={
                  data.hours.deviationMinutes > 0
                    ? "text-red-300"
                    : "text-emerald-300"
                }
                hint={
                  data.hours.deviationPercent == null
                    ? "sem baseline"
                    : `${data.hours.deviationPercent}% do autorizado`
                }
              />
            </div>
          </ReportSection>

          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <ReportKpi
              label="Reserva do Beta"
              value={fmtMinutes(data.beta.reserveMinutes)}
              icon={Bug}
              hint={`consumido ${fmtMinutes(data.beta.usedMinutes)}`}
            />
            <ReportKpi
              label="Reserva restante"
              value={fmtMinutes(data.beta.remainingMinutes)}
              icon={Bug}
              accent={
                data.beta.overflowMinutes > 0 ? "text-red-300" : "text-white"
              }
              hint={
                data.beta.overflowMinutes > 0
                  ? `excedente ${fmtMinutes(data.beta.overflowMinutes)}`
                  : undefined
              }
            />
            <ReportKpi
              label="Garantias"
              value={`${data.warranty.active} ativas`}
              icon={ShieldCheck}
              hint={`${data.warranty.ended} encerradas`}
            />
            <ReportKpi
              label="Chamados em garantia"
              value={String(data.warranty.tickets)}
              icon={ShieldCheck}
              hint={`${fmtDuration(data.warranty.trackedSeconds)} executadas`}
            />
          </div>

          {data.projects.length === 0 ? (
            <ReportSection title="Projetos" icon={FolderKanban}>
              <ReportEmpty>
                Nenhum projeto existia no período com esses filtros.
              </ReportEmpty>
            </ReportSection>
          ) : (
            <>
              <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
                <ReportSection title="Por etapa">
                  <ReportBarChart
                    ariaLabel="Projetos por etapa"
                    series={["Projetos"]}
                    rows={data.byStage.map((s) => ({
                      label: s.label,
                      values: [s.count],
                      href: "/dashboard/planejamentos",
                    }))}
                  />
                </ReportSection>
                <ReportSection title="Autorizado × executado">
                  <ReportBarChart
                    ariaLabel="Horas autorizadas e executadas por projeto"
                    series={["Autorizado", "Executado"]}
                    format={hoursFmt}
                    axisFormat={(m) => hoursTick(m * 60)}
                    rows={data.projects.map((p) => ({
                      label: p.name,
                      values: [
                        p.hours.authorizedMinutes,
                        p.hours.executedMinutes,
                      ],
                      href: `/dashboard/planejamentos/${p.id}`,
                    }))}
                  />
                </ReportSection>
                <ReportSection title="Chamados de correção no período">
                  <ReportBarChart
                    ariaLabel="Chamados de correção por projeto"
                    series={["Chamados"]}
                    emptyText="Nenhum chamado de correção no período."
                    rows={data.projects.map((p) => ({
                      label: p.name,
                      values: [p.tickets.inPeriod],
                      href: `/dashboard/planejamentos/${p.id}`,
                    }))}
                  />
                </ReportSection>
                <ReportSection title="Bugs do Beta no período">
                  <ReportBarChart
                    ariaLabel="Bugs do Beta por projeto"
                    series={["Bugs"]}
                    emptyText="Nenhum bug do Beta no período."
                    rows={data.projects.map((p) => ({
                      label: p.name,
                      values: [p.tickets.betaBugsInPeriod],
                      href: `/dashboard/planejamentos/${p.id}`,
                    }))}
                  />
                </ReportSection>
                <ReportSection
                  title="Consumo da reserva do Beta"
                  className="xl:col-span-2"
                >
                  <ReportBarChart
                    ariaLabel="Consumo da reserva do Beta por projeto"
                    series={["Consumido", "Restante"]}
                    format={hoursFmt}
                    axisFormat={(m) => hoursTick(m * 60)}
                    emptyText="Nenhum projeto com reserva de Beta."
                    rows={data.projects
                      .filter((p) => p.betaReserve.reserveMinutes > 0)
                      .map((p) => ({
                        label: p.name,
                        values: [
                          p.betaReserve.usedMinutes,
                          p.betaReserve.remainingMinutes,
                        ],
                        href: `/dashboard/planejamentos/${p.id}`,
                      }))}
                  />
                </ReportSection>
              </div>

              <ReportSection
                title="Projetos"
                icon={FolderKanban}
                action={
                  <Link
                    href="/dashboard/planejamentos"
                    className="print-hide text-xs text-orange-300 hover:underline"
                  >
                    Abrir Projetos
                  </Link>
                }
              >
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[900px] text-sm">
                    <thead className="text-xs uppercase tracking-wide text-navy-100/50">
                      <tr>
                        <th className="py-2 text-left">Projeto</th>
                        <th className="py-2 text-left">Situação</th>
                        <th className="py-2 text-right">Progresso</th>
                        <th className="py-2 text-right">Autorizado</th>
                        <th className="py-2 text-right">Executado</th>
                        <th className="py-2 text-right">Chamados no período</th>
                        <th className="py-2 text-right">Reserva restante</th>
                        {data.financialVisible && (
                          <th className="py-2 text-right">
                            Estimado faturável (chamados)
                          </th>
                        )}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-white/5">
                      {data.projects.map((p) => (
                        <tr key={p.id}>
                          <td className="py-2 text-left">
                            <Link
                              href={`/dashboard/planejamentos/${p.id}`}
                              className="font-medium text-white hover:underline"
                            >
                              {p.name}
                            </Link>
                          </td>
                          <td className="py-2 text-left text-navy-100/60">
                            {p.overallStatus === "COMPLETED"
                              ? STATUS_LABELS.COMPLETED
                              : (p.currentStageLabel ??
                                STATUS_LABELS[p.overallStatus])}
                          </td>
                          <td className="py-2 text-right text-navy-100/60">
                            {p.progress.progressPercent == null
                              ? "—"
                              : `${p.progress.progressPercent}%`}
                          </td>
                          <td className="py-2 text-right text-navy-100/60">
                            {fmtMinutes(p.hours.authorizedMinutes)}
                          </td>
                          <td
                            className={`py-2 text-right ${
                              p.hours.deviationMinutes > 0
                                ? "text-red-300"
                                : "text-white"
                            }`}
                          >
                            {fmtMinutes(p.hours.executedMinutes)}
                          </td>
                          <td className="py-2 text-right text-navy-100/60">
                            {p.tickets.inPeriod}
                          </td>
                          <td className="py-2 text-right text-navy-100/60">
                            {p.betaReserve.reserveMinutes > 0
                              ? fmtMinutes(p.betaReserve.remainingMinutes)
                              : "—"}
                          </td>
                          {data.financialVisible && (
                            <td className="py-2 text-right text-white">
                              <span className="inline-flex items-center gap-1">
                                <CircleDollarSign className="h-3 w-3 text-emerald-300" />
                                {fmtMoneyCents(p.billableAmountInPeriodCents)}
                              </span>
                            </td>
                          )}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <p className="mt-3 text-[11px] text-navy-100/40">
                  Etapa, reserva e garantia mostram a situação atual. Chamados
                  contam só correções com vínculo aprovado — nunca o chamado que
                  originou o projeto.
                </p>
              </ReportSection>
            </>
          )}
        </div>
      )}
    </ReportFrame>
  );
}
