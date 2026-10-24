import { notFound, redirect } from "next/navigation";
import { getActiveSpace } from "@backend/lib/spaces/server";
import { requireTicketsUser } from "@backend/lib/tickets/scope";
import { canReadFinance } from "@backend/lib/financeiro/authz";
import { getTicketTimeline } from "@backend/lib/tickets/timeline-repository";
import type { TimelineDetail } from "@backend/lib/tickets/timeline";
import {
  TICKET_STATUS_LABELS,
  type TicketStatus,
} from "@backend/lib/tickets/types";
import { PRIORITY_LABELS } from "@backend/lib/tarefas/types";
import { BILLING_KIND_LABEL } from "@backend/lib/faturamento-horas/labels";
import { CLOSURE_REASON_LABELS } from "@backend/lib/tickets/closure";
import { DEFAULT_DECISION_TIMEZONE } from "@backend/lib/tickets/approval-decision";
import { fmtDuration } from "@backend/lib/tarefas/time";
import { fmtMoneyCents } from "@backend/lib/relatorios/snapshot";
import { TicketReportPrintButton } from "@frontend/components/panel/tickets/TicketReportPrintButton";

export const dynamic = "force-dynamic";

/**
 * Relatório detalhado do chamado — HTML para imprimir (sem motor de PDF).
 * Mesmo read-model e mesmas regras da aba Histórico: valores só com
 * Financeiro/read; escopo tenant + espaço ativo no repositório.
 */

function fmt(iso: string | null): string {
  if (!iso) return "Não disponível";
  return new Date(iso).toLocaleString("pt-BR", {
    timeZone: DEFAULT_DECISION_TIMEZONE,
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function detailText(d: TimelineDetail): string {
  if (d.kind === "datetime") return fmt(String(d.value));
  if (d.kind === "money") return fmtMoneyCents(Number(d.value));
  if (d.kind === "seconds") return fmtDuration(Number(d.value));
  return String(d.value);
}

export default async function TicketReportPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const space = await getActiveSpace();
  if (!space.showTickets) redirect("/dashboard");
  try {
    await requireTicketsUser();
  } catch {
    redirect("/dashboard");
  }
  const { id } = await params;
  const canSeeFinance = await canReadFinance();
  const result = await getTicketTimeline(id, { canSeeFinance });
  if (!result) notFound();
  const { header: h, items } = result;

  const rows: Array<[string, string]> = [
    ["Protocolo", h.protocol],
    ["Assunto", h.subject || "—"],
    ["Cliente", h.clientName ?? "Sem cliente vinculado"],
    ["Solicitante", h.requesterName],
    ["Status", TICKET_STATUS_LABELS[h.status as TicketStatus] ?? h.status],
    [
      "Prioridade",
      (PRIORITY_LABELS as Record<string, string>)[h.priority] ?? h.priority,
    ],
    ["Aberto em", fmt(h.createdAt)],
    ["Prazo de triagem", fmt(h.triageDueAt)],
    ["Triado em", fmt(h.triagedAt)],
    ["Prazo para início", fmt(h.slaStartDueAt)],
    ["Encerrado em", fmt(h.closedAt)],
    [
      "Motivo do encerramento",
      h.closureReason
        ? ((CLOSURE_REASON_LABELS as Record<string, string>)[h.closureReason] ??
          h.closureReason)
        : "Não disponível",
    ],
    ["Classificação", BILLING_KIND_LABEL[h.billingKind] ?? h.billingKind],
    ["Horas trabalhadas (pessoas)", fmtDuration(h.humanSeconds)],
  ];

  return (
    <div className="reports-print mx-auto max-w-4xl space-y-6 p-4 sm:p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-xs uppercase tracking-wider text-navy-100/50">
            {space.name} · Relatório do chamado
          </p>
          <h1 className="text-xl font-semibold text-white">
            {h.protocol} — {h.subject || "Sem assunto"}
          </h1>
        </div>
        <TicketReportPrintButton />
      </div>

      <section className="report-block rounded-xl border border-white/10 bg-white/5 p-4">
        <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
          {rows.map(([label, value]) => (
            <div
              key={label}
              className="flex justify-between gap-3 border-b border-white/5 pb-1"
            >
              <dt className="text-navy-100/50">{label}</dt>
              <dd className="text-right text-white">{value}</dd>
            </div>
          ))}
        </dl>
      </section>

      {h.completionReports.length > 0 && (
        <section className="report-block space-y-3">
          <h2 className="text-sm font-semibold uppercase tracking-wider text-navy-100/60">
            Parecer técnico
          </h2>
          {h.completionReports.map((r, i) => (
            <div
              key={i}
              className="rounded-lg border border-white/10 bg-white/5 p-3 text-sm"
            >
              <p className="mb-1 font-medium text-white">{r.taskTitle}</p>
              <p className="whitespace-pre-wrap break-words text-navy-100/80">
                {r.report}
              </p>
            </div>
          ))}
        </section>
      )}

      <section className="space-y-2">
        <h2 className="text-sm font-semibold uppercase tracking-wider text-navy-100/60">
          Histórico
        </h2>
        <ol className="space-y-2">
          {items.map((item) => (
            <li
              key={item.id}
              className="report-block border-l-2 border-white/10 pl-3 text-sm"
            >
              <p className="text-white">
                <span className="text-navy-100/50">
                  {fmt(item.occurredAt)} ·{" "}
                </span>
                {item.title}
                {item.actor ? (
                  <span className="text-navy-100/50"> · {item.actor}</span>
                ) : null}
                {item.visibility === "INTERNAL" ? (
                  <span className="text-navy-100/40"> · interno</span>
                ) : null}
              </p>
              {item.description && (
                <p className="whitespace-pre-wrap break-words text-xs text-navy-100/70">
                  {item.description}
                </p>
              )}
              {item.details.map((d) => (
                <p key={d.label} className="text-xs text-navy-100/70">
                  <span className="text-navy-100/50">{d.label}: </span>
                  {detailText(d)}
                </p>
              ))}
            </li>
          ))}
        </ol>
      </section>
      {!canSeeFinance && (
        <p className="text-xs text-navy-100/40">
          Valores financeiros omitidos: exigem acesso ao Financeiro deste
          espaço.
        </p>
      )}
    </div>
  );
}
