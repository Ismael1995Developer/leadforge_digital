"use client";

/**
 * Aba Jornada (Fase C3): indicadores do período em cima da tela de Jornada
 * de sempre. Os dois leem o MESMO `JornadaDTO` (uma requisição só, feita
 * pela JornadaView) — os indicadores só dobram dias e executores em
 * semana/mês e médias, sem reler sessões nem somar horas de tarefa.
 * Colaborador vê a própria jornada: o servidor trava, o filtro só informa.
 */

import { useCallback, useMemo, useState } from "react";
import {
  Bot,
  Clock,
  Cpu,
  Gauge,
  Radar,
  Sigma,
  Timer,
  User,
} from "lucide-react";
import { JornadaView } from "@frontend/components/panel/jornada/JornadaView";
import { fmtDuration } from "@backend/lib/tarefas/time";
import type { JornadaDTO } from "@backend/lib/jornada/types";
import type { SpaceConfig } from "@backend/lib/spaces/config";
import { summarizeJornada } from "@backend/lib/relatorios/indicators";
import { ReportKpi } from "./ReportKpi";
import { hoursTick } from "./chart-format";
import { ReportBarChart, ReportEvolutionChart } from "./LazyReportCharts";
import { ReportSection, ReportSkeleton } from "./ReportFrame";
import type { ReportFiltersState } from "./ReportFiltersBar";

const hours = (seconds: number) => fmtDuration(seconds);

export function JornadaReportTab({
  space,
  filters,
  currentUserId,
  currentUserName,
  currentUserEmail,
  isAdmin,
}: {
  space: SpaceConfig;
  filters: ReportFiltersState;
  currentUserId: string;
  currentUserName: string;
  currentUserEmail: string;
  isAdmin: boolean;
}) {
  const [dto, setDto] = useState<JornadaDTO | null>(null);
  const onData = useCallback((d: JornadaDTO | null) => setDto(d), []);
  const controlled = useMemo(
    () => ({
      from: filters.from <= filters.to ? filters.from : filters.to,
      to: filters.from <= filters.to ? filters.to : filters.from,
      userId: isAdmin ? filters.userId : "",
    }),
    [filters.from, filters.to, filters.userId, isAdmin],
  );
  const ind = useMemo(() => (dto ? summarizeJornada(dto) : null), [dto]);

  return (
    <div className="space-y-6">
      {!ind ? (
        <ReportSkeleton />
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <ReportKpi
              label="Humano"
              value={hours(ind.humanSeconds)}
              icon={User}
              hint={`${hours(ind.regularSeconds)} regulares`}
            />
            <ReportKpi
              label="Horas extras"
              value={hours(ind.overtimeSeconds)}
              icon={Clock}
              accent={ind.overtimeSeconds > 0 ? "text-amber-300" : "text-white"}
              hint={
                ind.unclassifiedSeconds > 0
                  ? `${hours(ind.unclassifiedSeconds)} não classificadas`
                  : undefined
              }
            />
            <ReportKpi label="IA" value={hours(ind.aiSeconds)} icon={Bot} />
            <ReportKpi
              label="Sistema"
              value={hours(ind.systemSeconds)}
              icon={Cpu}
            />
            <ReportKpi
              label="Monitoramento"
              value={hours(ind.monitoringSeconds)}
              icon={Radar}
            />
            <ReportKpi
              label="Total"
              value={hours(ind.totalSeconds)}
              icon={Sigma}
              hint={`${ind.sessionCount} sessões · ${ind.taskCount} tarefas`}
            />
            <ReportKpi
              label="Média por dia trabalhado"
              value={
                ind.avgHumanPerWorkedDaySeconds == null
                  ? "—"
                  : hours(ind.avgHumanPerWorkedDaySeconds)
              }
              icon={Gauge}
              hint={`${ind.daysWithWork} dias com trabalho`}
            />
            <ReportKpi
              label="Média por colaborador"
              value={
                ind.avgHumanPerCollaboratorSeconds == null
                  ? "—"
                  : hours(ind.avgHumanPerCollaboratorSeconds)
              }
              icon={Timer}
              hint={`${ind.byUser.length} com apontamento`}
            />
          </div>

          <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
            <ReportSection
              title={
                ind.granularity === "day"
                  ? "Por dia"
                  : ind.granularity === "week"
                    ? "Por semana"
                    : "Por mês"
              }
            >
              <ReportEvolutionChart
                ariaLabel="Jornada por período"
                series={["Humano", "Assistido"]}
                format={hours}
                axisFormat={hoursTick}
                points={ind.byBucket.map((b) => ({
                  label: b.label,
                  values: [b.humanSeconds, b.assistedSeconds],
                }))}
              />
            </ReportSection>
            <ReportSection title="Por colaborador">
              <ReportBarChart
                ariaLabel="Jornada por colaborador"
                series={["Regulares", "Extras"]}
                format={hours}
                axisFormat={hoursTick}
                emptyText="Nenhum apontamento atribuído no período."
                rows={ind.byUser.map((u) => ({
                  label: u.name,
                  values: [u.regularSeconds, u.overtimeSeconds],
                }))}
              />
            </ReportSection>
          </div>
        </>
      )}

      <JornadaView
        space={space}
        currentUserId={currentUserId}
        currentUserName={currentUserName}
        currentUserEmail={currentUserEmail}
        isAdmin={isAdmin}
        controlled={controlled}
        onData={onData}
      />
    </div>
  );
}
