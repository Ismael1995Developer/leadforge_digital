"use client";

/**
 * Card de um projeto na listagem. Só exibe o que o read-model do servidor
 * calculou — progresso (tarefas planejadas), horas, chamados, reserva do
 * Beta e garantia. Nenhum número é recalculado aqui.
 */

import Link from "next/link";
import { AlertTriangle, ArrowUpRight } from "lucide-react";
import type { ProjectCardDTO } from "@backend/lib/planejamentos/workspace";
import { fmtDuration } from "@backend/lib/tarefas/time";
import { formatMinutes } from "@backend/lib/tickets/triage";
import { OVERALL_STATUS_VIEW, fmtDateOnly, fmtInstantDate } from "./labels";

export function ProgressBar({ percent }: { percent: number | null }) {
  return (
    <div
      className="h-2 w-full overflow-hidden rounded-full bg-white/10"
      role="progressbar"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={percent ?? undefined}
      aria-label="Progresso das tarefas planejadas"
    >
      <div
        className="h-full rounded-full bg-emerald-400"
        style={{ width: `${percent ?? 0}%` }}
      />
    </div>
  );
}

function Linha({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-baseline justify-between gap-3 text-sm">
      <span className="text-navy-100/50">{label}</span>
      <span className="text-right font-medium text-white">{value}</span>
    </div>
  );
}

export function ProjetoPlanoCard({ project }: { project: ProjectCardDTO }) {
  const status = OVERALL_STATUS_VIEW[project.overallStatus];
  const atBeta = project.currentStage?.code === "BETA";

  return (
    <article className="flex flex-col rounded-xl border border-white/10 bg-white/5 p-4">
      <div className="min-w-0">
        <h3 className="truncate text-base font-semibold text-white">
          {project.name}
        </h3>
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <span
            className={`rounded-full border px-2 py-0.5 text-[11px] font-medium ${status.className}`}
          >
            <span aria-hidden>● </span>
            {status.label}
          </span>
          {project.currentStage && (
            <span className="text-xs text-navy-100/60">
              {project.currentStage.label}
            </span>
          )}
        </div>
      </div>

      <div className="mt-4">
        <div className="mb-1 flex items-center justify-between text-xs">
          <span className="text-navy-100/50">Progresso</span>
          <span className="font-medium text-white">
            {project.progress.progressPercent == null
              ? "—"
              : `${project.progress.progressPercent}%`}
          </span>
        </div>
        <ProgressBar percent={project.progress.progressPercent} />
      </div>

      <div className="mt-4 space-y-1.5">
        <Linha
          label="Horas"
          value={`${fmtDuration(project.hours.executedSeconds)} / ${fmtDuration(project.hours.estimatedMinutes * 60)}`}
        />
        <Linha
          label="Tarefas"
          value={`${project.progress.doneTaskCount} / ${project.progress.plannedTaskCount}`}
        />
        <Linha label="Tickets" value={String(project.tickets.total)} />
        {project.tickets.complementaryHoursRequired > 0 && (
          <p className="flex items-center gap-1 text-xs text-amber-200">
            <AlertTriangle className="h-3.5 w-3.5" aria-hidden />
            Horas complementares necessárias
          </p>
        )}
        {atBeta && (
          <Linha
            label="Reserva Beta"
            value={
              project.betaReserve.exhausted
                ? "Esgotada"
                : `${formatMinutes(project.betaReserve.remainingMinutes)} restante`
            }
          />
        )}
        {project.warranty.status !== "NOT_STARTED" && (
          <Linha
            label="Garantia"
            value={
              project.warranty.status === "ACTIVE"
                ? `Até ${fmtInstantDate(project.warranty.endAt)}`
                : "Encerrada"
            }
          />
        )}
        <div className="flex items-baseline justify-between gap-3 text-sm">
          <span className="text-navy-100/50">Prazo</span>
          <span
            className={`inline-flex items-center gap-1 font-medium ${project.overdue ? "text-red-300" : "text-white"}`}
          >
            {project.overdue && (
              <AlertTriangle className="h-3.5 w-3.5" aria-hidden />
            )}
            {fmtDateOnly(project.endDate)}
            {project.overdue && <span className="sr-only"> — atrasado</span>}
          </span>
        </div>
      </div>

      <Link
        href={`/dashboard/planejamentos/${project.id}`}
        className="mt-4 inline-flex items-center justify-center gap-1.5 rounded-lg border border-white/10 px-3 py-2 text-sm font-medium text-navy-100/80 transition-colors hover:bg-white/5 hover:text-white"
      >
        Abrir projeto
        <ArrowUpRight className="h-4 w-4" aria-hidden />
      </Link>
    </article>
  );
}
