"use client";

/**
 * Aba Relatórios — consolidado de leitura do projeto, com os mesmos números
 * das outras abas (nenhum cálculo novo), e o atalho para o relatório de
 * planejamentos já existente. Relatório automático por e-mail não é desta
 * fase.
 */

import Link from "next/link";
import { FileBarChart2 } from "lucide-react";
import type { ProjectWorkspaceDetailDTO } from "@backend/lib/planejamentos/workspace";
import { fmtDuration } from "@backend/lib/tarefas/time";
import {
  OVERALL_STATUS_VIEW,
  STAGE_STATUS_LABELS,
  fmtDateOnly,
  fmtInstantDate,
} from "./labels";

export function ProjetoRelatoriosTab({
  detail,
}: {
  detail: ProjectWorkspaceDetailDTO;
}) {
  const p = detail.project;
  const concluidas = detail.stages.filter((s) => s.status === "DONE").length;

  return (
    <div className="space-y-4">
      <section className="rounded-xl border border-white/10 bg-white/5 p-4">
        <h3 className="mb-3 text-xs font-semibold uppercase tracking-wider text-navy-100/50">
          Resumo do projeto
        </h3>
        <dl className="grid gap-x-8 gap-y-1.5 text-sm sm:grid-cols-2">
          <div className="flex justify-between gap-3">
            <dt className="text-navy-100/50">Status</dt>
            <dd className="text-white">
              {OVERALL_STATUS_VIEW[p.overallStatus].label}
            </dd>
          </div>
          <div className="flex justify-between gap-3">
            <dt className="text-navy-100/50">Período</dt>
            <dd className="text-white">
              {fmtDateOnly(p.startDate)} a {fmtDateOnly(p.endDate)}
            </dd>
          </div>
          <div className="flex justify-between gap-3">
            <dt className="text-navy-100/50">Etapas concluídas</dt>
            <dd className="text-white">
              {concluidas} / {detail.stages.length}
            </dd>
          </div>
          <div className="flex justify-between gap-3">
            <dt className="text-navy-100/50">Progresso (tarefas planejadas)</dt>
            <dd className="text-white">
              {p.progress.progressPercent == null
                ? "—"
                : `${p.progress.progressPercent}%`}
            </dd>
          </div>
          <div className="flex justify-between gap-3">
            <dt className="text-navy-100/50">Planejado × executado</dt>
            <dd className="text-white">
              {fmtDuration(p.hours.estimatedMinutes * 60)} ×{" "}
              {fmtDuration(p.hours.executedSeconds)}
            </dd>
          </div>
          <div className="flex justify-between gap-3">
            <dt className="text-navy-100/50">Chamados relacionados</dt>
            <dd className="text-white">{p.tickets.total}</dd>
          </div>
        </dl>
      </section>

      <section className="rounded-xl border border-white/10 bg-white/5 p-4">
        <h3 className="mb-3 text-xs font-semibold uppercase tracking-wider text-navy-100/50">
          Histórico de etapas
        </h3>
        <ul className="space-y-1 text-sm">
          {detail.stages.map((s) => (
            <li key={s.id} className="flex flex-wrap justify-between gap-2">
              <span className="text-white">{s.label}</span>
              <span className="text-navy-100/60">
                {STAGE_STATUS_LABELS[s.status]} · {fmtInstantDate(s.startedAt)}{" "}
                → {fmtInstantDate(s.completedAt)}
              </span>
            </li>
          ))}
        </ul>
      </section>

      <Link
        href="/dashboard/relatorios"
        className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 px-3 py-2 text-sm text-navy-100/70 hover:bg-white/5 hover:text-white"
      >
        <FileBarChart2 className="h-4 w-4" aria-hidden />
        Abrir Relatórios → Planejamentos
      </Link>
    </div>
  );
}
