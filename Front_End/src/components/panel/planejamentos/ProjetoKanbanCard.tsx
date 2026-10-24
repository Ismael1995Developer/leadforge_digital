"use client";

/**
 * Card compacto do Kanban. Mesmo read-model do card da lista — nenhum número
 * é recalculado aqui. No Beta mostra a reserva restante; na Garantia, os dias
 * que faltam; com obrigatória aberta, o cadeado do gate.
 */

import Link from "next/link";
import { AlertTriangle, ArrowUpRight, Lock } from "lucide-react";
import type { ProjectCardDTO } from "@backend/lib/planejamentos/workspace";
import { fmtDuration } from "@backend/lib/tarefas/time";
import { formatMinutes } from "@backend/lib/tickets/triage";
import { OVERALL_STATUS_VIEW, fmtDateOnly } from "./labels";
import { ProgressBar } from "./ProjetoPlanoCard";

export function ProjetoKanbanCard({ project }: { project: ProjectCardDTO }) {
  const status = OVERALL_STATUS_VIEW[project.overallStatus];
  const atBeta = project.currentStage?.code === "BETA";
  const atWarranty = project.currentStage?.code === "WARRANTY";
  const locked = (project.stageGate?.requiredOpen ?? 0) > 0;

  return (
    <article className="rounded-lg border border-white/10 bg-navy-950/60 p-3">
      <div className="flex items-start justify-between gap-2">
        <h4 className="min-w-0 truncate text-sm font-semibold text-white">
          {project.name}
        </h4>
        <Link
          href={`/dashboard/planejamentos/${project.id}`}
          aria-label={`Abrir ${project.name}`}
          className="shrink-0 text-navy-100/50 hover:text-white"
        >
          <ArrowUpRight className="h-4 w-4" aria-hidden />
        </Link>
      </div>

      <span
        className={`mt-1 inline-block rounded-full border px-2 py-0.5 text-[10px] font-medium ${status.className}`}
      >
        {status.label}
      </span>

      <div className="mt-2">
        <div className="mb-1 flex items-center justify-between text-[11px] text-navy-100/50">
          <span>Progresso</span>
          <span className="font-medium text-white">
            {project.progress.progressPercent == null
              ? "—"
              : `${project.progress.progressPercent}%`}
          </span>
        </div>
        <ProgressBar percent={project.progress.progressPercent} />
      </div>

      <dl className="mt-2 space-y-0.5 text-[11px]">
        <div className="flex justify-between gap-2">
          <dt className="text-navy-100/50">Tarefas</dt>
          <dd className="text-white">
            {project.progress.doneTaskCount} /{" "}
            {project.progress.plannedTaskCount}
          </dd>
        </div>
        <div className="flex justify-between gap-2">
          <dt className="text-navy-100/50">Horas</dt>
          <dd className="text-white">
            {fmtDuration(project.hours.executedSeconds)} /{" "}
            {fmtDuration(project.hours.estimatedMinutes * 60)}
          </dd>
        </div>
        <div className="flex justify-between gap-2">
          <dt className="text-navy-100/50">Tickets</dt>
          <dd className="text-white">{project.tickets.total}</dd>
        </div>
        {atBeta && (
          <div className="flex justify-between gap-2">
            <dt className="text-navy-100/50">Reserva Beta</dt>
            <dd className="text-white">
              {project.betaReserve.exhausted
                ? "Esgotada"
                : `${formatMinutes(project.betaReserve.remainingMinutes)} restante`}
            </dd>
          </div>
        )}
        {atWarranty && (
          <div className="flex justify-between gap-2">
            <dt className="text-navy-100/50">Garantia</dt>
            <dd className="text-white">
              {project.warranty.daysRemaining == null
                ? "—"
                : `${project.warranty.daysRemaining} dia(s)`}
            </dd>
          </div>
        )}
        <div className="flex justify-between gap-2">
          <dt className="text-navy-100/50">Prazo</dt>
          <dd
            className={`inline-flex items-center gap-1 ${project.overdue ? "text-red-300" : "text-white"}`}
          >
            {project.overdue && (
              <AlertTriangle className="h-3 w-3" aria-hidden />
            )}
            {fmtDateOnly(project.endDate)}
          </dd>
        </div>
      </dl>

      {locked && (
        <p className="mt-2 inline-flex items-center gap-1 rounded bg-amber-400/10 px-1.5 py-0.5 text-[10px] text-amber-100">
          <Lock className="h-3 w-3" aria-hidden />
          {project.stageGate!.requiredOpen === 1
            ? "1 obrigatória aberta"
            : `${project.stageGate!.requiredOpen} obrigatórias abertas`}
        </p>
      )}
      {project.stageCount === 0 && (
        <p className="mt-2 text-[10px] text-amber-100">
          Sem etapas — abra o projeto para inicializar.
        </p>
      )}
    </article>
  );
}
