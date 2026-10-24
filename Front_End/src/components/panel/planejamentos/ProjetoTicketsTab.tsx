"use client";

/**
 * Aba Tickets — chamados com vínculo APROVADO ao projeto, separados das
 * tarefas planejadas. Faturabilidade e etapa no vínculo são as que o backend
 * gravou; nada é reclassificado aqui.
 */

import Link from "next/link";
import { AlertTriangle, ArrowUpRight } from "lucide-react";
import type { ProjectTicketRowDTO } from "@backend/lib/planejamentos/workspace";
import { fmtDuration } from "@backend/lib/tarefas/time";
import {
  BILLING_KIND_LABELS,
  TICKET_STATUS_LABELS,
  WORK_KIND_LABELS,
} from "@backend/lib/tickets/types";

const STAGE_AT_LINK_LABELS: Record<string, string> = {
  BETA: "Beta",
  WARRANTY: "Garantia",
};

export function ProjetoTicketsTab({
  tickets,
}: {
  tickets: ProjectTicketRowDTO[];
}) {
  if (tickets.length === 0) {
    return (
      <p className="rounded-xl border border-dashed border-white/10 p-6 text-center text-sm text-navy-100/50">
        Nenhum chamado relacionado ao projeto.
      </p>
    );
  }

  return (
    <ul className="space-y-2">
      {tickets.map((t) => (
        <li
          key={t.id}
          className="rounded-xl border border-white/10 bg-white/5 p-3"
        >
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="min-w-0">
              <p className="text-sm font-semibold text-white">
                <span className="font-mono text-emerald-300">{t.code}</span>{" "}
                {t.subject ?? "Chamado"}
              </p>
              <p className="text-xs text-navy-100/50">{t.requesterName}</p>
            </div>
            <span className="rounded-full border border-white/10 px-2 py-0.5 text-[11px] text-navy-100/70">
              {TICKET_STATUS_LABELS[t.status]}
            </span>
          </div>
          <dl className="mt-2 grid grid-cols-2 gap-x-4 gap-y-1 text-xs sm:grid-cols-5">
            <div>
              <dt className="text-navy-100/40">Etapa no vínculo</dt>
              <dd className="text-white">
                {t.projectStageCodeAtLink
                  ? (STAGE_AT_LINK_LABELS[t.projectStageCodeAtLink] ??
                    t.projectStageCodeAtLink)
                  : "—"}
              </dd>
            </div>
            <div>
              <dt className="text-navy-100/40">Tipo</dt>
              <dd className="text-white">
                {t.workKind ? WORK_KIND_LABELS[t.workKind] : "—"}
              </dd>
            </div>
            <div>
              <dt className="text-navy-100/40">Cobrança</dt>
              <dd className="text-white">
                {BILLING_KIND_LABELS[t.billingKind]}
              </dd>
            </div>
            <div>
              <dt className="text-navy-100/40">Executado</dt>
              <dd className="text-white">{fmtDuration(t.trackedSeconds)}</dd>
            </div>
            <div>
              <dt className="text-navy-100/40">Estimativa</dt>
              <dd className="text-white">
                {t.estimatedMinutes != null
                  ? fmtDuration(t.estimatedMinutes * 60)
                  : "—"}
              </dd>
            </div>
          </dl>
          <div className="mt-2 flex flex-wrap items-center gap-3">
            {t.complementaryHoursRequired && (
              <span className="inline-flex items-center gap-1 text-xs text-amber-200">
                <AlertTriangle className="h-3.5 w-3.5" aria-hidden />
                Horas complementares necessárias
              </span>
            )}
            {t.taskId && (
              <Link
                href={`/dashboard/tarefas?taskId=${t.taskId}`}
                className="inline-flex items-center gap-1 text-xs text-navy-100/60 hover:text-white"
              >
                <ArrowUpRight className="h-3.5 w-3.5" aria-hidden />
                Abrir tarefa do chamado
              </Link>
            )}
          </div>
        </li>
      ))}
    </ul>
  );
}
