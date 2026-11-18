"use client";

/**
 * Aba Executivo (Fase C3) — o resumo do período em uma tela. Os números são
 * os mesmos das abas (o servidor compõe as mesmas funções); cada bloco leva
 * à aba ou à área com o detalhe.
 */

import Link from "next/link";
import {
  AlarmClockOff,
  Bug,
  CheckCircle2,
  FolderKanban,
  Gauge,
  Inbox,
  ListChecks,
  Presentation,
  ShieldCheck,
  Timer,
} from "lucide-react";
import { fmtDuration } from "@backend/lib/tarefas/time";
import type { ExecutiveReportDTO } from "@backend/lib/relatorios/types";
import { ReportKpi } from "./ReportKpi";
import { ReportBarChart } from "./LazyReportCharts";
import { ReportFrame, ReportSection, useReportData } from "./ReportFrame";
import {
  reportFiltersQuery,
  type ReportFiltersState,
} from "./ReportFiltersBar";

function signed(seconds: number) {
  if (seconds === 0) return "0min";
  return `${seconds > 0 ? "+" : "-"}${fmtDuration(Math.abs(seconds))}`;
}

function OpenLink({
  onClick,
  href,
  children,
}: {
  onClick?: () => void;
  href?: string;
  children: React.ReactNode;
}) {
  const cls = "print-hide text-xs text-orange-300 hover:underline";
  return href ? (
    <Link href={href} className={cls}>
      {children}
    </Link>
  ) : (
    <button type="button" onClick={onClick} className={cls}>
      {children}
    </button>
  );
}

export function ExecutivoReportView({
  filters,
  onOpenTab,
}: {
  filters: ReportFiltersState;
  onOpenTab: (
    tab: "tarefas" | "projetos" | "tickets" | "reunioes" | "jornada",
  ) => void;
}) {
  const { data, loading, error, reload } = useReportData<ExecutiveReportDTO>(
    `/api/painel/relatorios/executivo?${reportFiltersQuery(filters)}`,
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
          {data.projects && (
            <ReportSection
              title="Projetos"
              icon={FolderKanban}
              action={
                <OpenLink onClick={() => onOpenTab("projetos")}>
                  Ver relatório de Projetos
                </OpenLink>
              }
            >
              <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                <div className="grid grid-cols-2 gap-3">
                  <ReportKpi
                    label="Ativos"
                    value={String(data.projects.active)}
                    icon={Gauge}
                    accent="text-sky-300"
                  />
                  <ReportKpi
                    label="Em Beta"
                    value={String(data.projects.inBeta)}
                    icon={Bug}
                    accent="text-orange-300"
                  />
                  <ReportKpi
                    label="Em garantia"
                    value={String(data.projects.inWarranty)}
                    icon={ShieldCheck}
                    accent="text-emerald-300"
                  />
                  <ReportKpi
                    label="Criados / concluídos"
                    value={`${data.projects.createdInPeriod} / ${data.projects.completedInPeriod}`}
                    icon={CheckCircle2}
                    hint="no período"
                  />
                </div>
                <ReportBarChart
                  ariaLabel="Projetos por etapa"
                  series={["Projetos"]}
                  emptyText="Nenhum projeto no período."
                  rows={data.projects.byStage.map((s) => ({
                    label: s.label,
                    values: [s.count],
                    href: "/dashboard/planejamentos",
                  }))}
                />
              </div>
            </ReportSection>
          )}

          <ReportSection
            title="Tarefas"
            icon={ListChecks}
            action={
              <OpenLink onClick={() => onOpenTab("tarefas")}>
                Ver relatório de Tarefas
              </OpenLink>
            }
          >
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
              <ReportKpi
                label="Criadas"
                value={String(data.tasks.created)}
                icon={ListChecks}
              />
              <ReportKpi
                label="Concluídas"
                value={String(data.tasks.done)}
                icon={CheckCircle2}
                accent="text-emerald-300"
              />
              <ReportKpi
                label="Pendentes"
                value={String(data.tasks.pending)}
                icon={Inbox}
                accent="text-sky-300"
              />
              <ReportKpi
                label="Atrasadas"
                value={String(data.tasks.overdue)}
                icon={AlarmClockOff}
                accent={data.tasks.overdue > 0 ? "text-red-300" : "text-white"}
              />
              <ReportKpi
                label="Taxa de conclusão"
                value={
                  data.tasks.completionRatePercent == null
                    ? "—"
                    : `${data.tasks.completionRatePercent}%`
                }
                icon={Gauge}
              />
            </div>
          </ReportSection>

          {data.tickets && (
            <ReportSection
              title="Tickets"
              icon={Inbox}
              action={
                <OpenLink onClick={() => onOpenTab("tickets")}>
                  Ver Tickets e SLA
                </OpenLink>
              }
            >
              <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
                <ReportKpi
                  label="Criados"
                  value={String(data.tickets.created)}
                  icon={Inbox}
                />
                <ReportKpi
                  label="Concluídos"
                  value={String(data.tickets.concluded)}
                  icon={CheckCircle2}
                  accent="text-emerald-300"
                />
                <ReportKpi
                  label="Em aberto"
                  value={String(data.tickets.open)}
                  icon={ListChecks}
                  accent="text-sky-300"
                />
                <ReportKpi
                  label="SLA de triagem"
                  value={
                    data.tickets.slaWithinPercent == null
                      ? "—"
                      : `${data.tickets.slaWithinPercent}%`
                  }
                  icon={ShieldCheck}
                  hint="dentro do prazo"
                />
                <ReportKpi
                  label="Triagem vencida"
                  value={String(data.tickets.overdueNow)}
                  icon={AlarmClockOff}
                  accent={
                    data.tickets.overdueNow > 0 ? "text-red-300" : "text-white"
                  }
                />
              </div>
            </ReportSection>
          )}

          <ReportSection
            title="Horas"
            icon={Timer}
            action={
              <OpenLink onClick={() => onOpenTab("jornada")}>
                Ver Jornada
              </OpenLink>
            }
          >
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              <ReportKpi
                label="Planejadas"
                value={fmtDuration(data.hours.plannedSeconds)}
                icon={Timer}
                hint="estimativa das tarefas concluídas no período"
              />
              <ReportKpi
                label="Executadas"
                value={fmtDuration(data.hours.executedSeconds)}
                icon={Timer}
                hint="nessas mesmas tarefas"
              />
              <ReportKpi
                label="Desvio"
                value={signed(data.hours.deviationSeconds)}
                icon={Gauge}
                accent={
                  data.hours.deviationSeconds > 0
                    ? "text-red-300"
                    : "text-emerald-300"
                }
                hint={
                  data.hours.deviationPercent == null
                    ? "sem estimativa"
                    : `${data.hours.deviationPercent > 0 ? "+" : ""}${data.hours.deviationPercent}%`
                }
              />
              <ReportKpi
                label="Apontado no período"
                value={fmtDuration(data.hours.registeredSeconds)}
                icon={Timer}
                hint="sessões da Jornada, qualquer tarefa"
              />
            </div>
          </ReportSection>

          <ReportSection
            title="Reuniões"
            icon={Presentation}
            action={
              <OpenLink onClick={() => onOpenTab("reunioes")}>
                Ver relatório de Reuniões
              </OpenLink>
            }
          >
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-3">
              <ReportKpi
                label="Reuniões"
                value={String(data.meetings.count)}
                icon={Presentation}
              />
              <ReportKpi
                label="Tempo total"
                value={fmtDuration(data.meetings.durationSeconds)}
                icon={Timer}
              />
              <ReportKpi
                label="Tarefas geradas"
                value={String(data.meetings.tasksGenerated)}
                icon={ListChecks}
              />
            </div>
          </ReportSection>
        </div>
      )}
    </ReportFrame>
  );
}
