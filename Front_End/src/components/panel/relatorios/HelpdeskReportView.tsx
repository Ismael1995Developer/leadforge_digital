"use client";

/**
 * Relatórios do Help Desk (Tickets, 2E). Uma subaba por seção; cada uma
 * consulta só o que mostra. Valores aparecem apenas quando o servidor os
 * mandou (Financeiro/read); custo e margem, só com permissão sensível.
 */

import { useState } from "react";
import Link from "next/link";
import {
  AlarmClockOff,
  CheckCircle2,
  CircleDollarSign,
  Clock,
  Download,
  Inbox,
  ListChecks,
  MessageSquareWarning,
  ShieldCheck,
  Star,
  Timer,
  TriangleAlert,
  Users,
  X,
} from "lucide-react";
import { fmtDuration } from "@backend/lib/tarefas/time";
import { fmtMoneyCents } from "@backend/lib/relatorios/snapshot";
import type { HelpdeskSection } from "@backend/lib/relatorios/validation";
import type {
  HelpdeskFinanceCards,
  HelpdeskSectionData,
} from "@backend/lib/relatorios/helpdesk-report";
import type {
  ReopenSlaOutcome,
  SlaSummary,
} from "@backend/lib/relatorios/helpdesk-metrics";
import {
  BILLING_KIND_LABEL,
  EXCLUSION_LABEL,
} from "@backend/lib/faturamento-horas/labels";
import { ReportKpi } from "./ReportKpi";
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
import { TicketsReportView } from "./TicketsReportView";

type Payload = HelpdeskSectionData & {
  canSeeFinance: boolean;
  canSeeCost: boolean;
};

const SUBTABS: Array<{
  id: HelpdeskSection;
  label: string;
  finance?: boolean;
}> = [
  { id: "geral", label: "Visão geral" },
  { id: "sla", label: "SLA" },
  { id: "financeiro", label: "Horas e Financeiro", finance: true },
  { id: "encerramentos", label: "Encerramentos" },
  { id: "avaliacoes", label: "Avaliações" },
  { id: "clientes", label: "Clientes" },
  { id: "responsaveis", label: "Responsáveis" },
];

const OUTCOME_LABEL: Record<ReopenSlaOutcome, string> = {
  MET: "No prazo",
  BREACHED: "Fora do prazo",
  RUNNING: "Em andamento",
  OVERDUE: "Vencido",
  NO_SLA: "Sem prazo",
  CLOSED_BY_MANAGER: "Encerrado pelo gestor",
};

const NA = "Não disponível";
const fmtDateTime = (iso: string | null) =>
  iso
    ? new Date(iso).toLocaleString("pt-BR", {
        dateStyle: "short",
        timeStyle: "short",
      })
    : "—";
const pct = (v: number | null) => (v == null ? NA : `${v}%`);
const th = "py-2 text-left font-medium";
const td = "py-2 text-left text-navy-100/70";

function SlaBlock({
  title,
  s,
  hint,
}: {
  title: string;
  s: SlaSummary;
  hint: string;
}) {
  return (
    <ReportSection title={title} icon={ShieldCheck}>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <ReportKpi
          label="No prazo"
          value={pct(s.metPercent)}
          icon={ShieldCheck}
          hint={`${s.met} cumpridos`}
        />
        <ReportKpi
          label="Fora do prazo"
          value={String(s.breached + s.overdue)}
          icon={AlarmClockOff}
          accent={s.breached + s.overdue > 0 ? "text-amber-300" : "text-white"}
          hint={`${s.overdue} vencidos ainda em aberto`}
        />
        <ReportKpi
          label="Em andamento"
          value={String(s.running)}
          icon={Timer}
        />
        <ReportKpi
          label="Sem prazo registrado"
          value={String(s.noSla)}
          icon={Inbox}
          accent="text-navy-100/60"
        />
      </div>
      <p className="mt-2 text-[11px] text-navy-100/40">{hint}</p>
    </ReportSection>
  );
}

/**
 * Hora de chamado que o fechamento não pega, com o motivo — sem isto ela
 * aparecia em "Horas trabalhadas" e em nenhum dos cards de faturamento.
 */
function ExcludedHoursKpi({ cards }: { cards: HelpdeskFinanceCards }) {
  return (
    <ReportKpi
      label="Fora da cobrança (revisar)"
      value={fmtDuration(cards.excludedSeconds)}
      icon={TriangleAlert}
      accent={cards.excludedSeconds > 0 ? "text-amber-300" : "text-white"}
      hint={
        cards.excluded.length === 0 ? (
          "nada a revisar"
        ) : (
          <ul>
            {cards.excluded.map((e) => (
              <li key={e.reason}>
                {EXCLUSION_LABEL[e.reason] ?? e.reason}:{" "}
                {fmtDuration(e.seconds)}
              </li>
            ))}
          </ul>
        )
      }
    />
  );
}

export function HelpdeskReportView({
  filters,
  onFiltersChange,
}: {
  filters: ReportFiltersState;
  onFiltersChange: (next: ReportFiltersState) => void;
}) {
  const [sub, setSub] = useState<HelpdeskSection>("geral");
  const [client, setClient] = useState<{ id: string; name: string } | null>(
    null,
  );

  const query = reportFiltersQuery(filters, {
    clientId: client?.id,
    secao: sub,
  });
  const { data, loading, error, reload } = useReportData<Payload>(
    `/api/painel/relatorios/helpdesk?${query}`,
  );
  // O hook mantém a última resposta enquanto a próxima carrega.
  const canSeeFinance = data?.canSeeFinance ?? false;
  const shown = data && data.secao === sub ? data : null;

  const exportHref = (formato: "csv" | "xlsx") =>
    `/api/painel/relatorios/helpdesk/exportar?${query}&formato=${formato}`;

  return (
    <div className="space-y-4">
      <div className="print-hide flex flex-wrap items-center justify-between gap-2">
        <div
          role="tablist"
          aria-label="Relatórios do Help Desk"
          className="flex flex-wrap gap-1"
        >
          {SUBTABS.filter((t) => !t.finance || canSeeFinance).map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={sub === t.id}
              onClick={() => setSub(t.id)}
              className={`rounded-full border px-3 py-1 text-xs font-medium transition-colors ${
                sub === t.id
                  ? "border-orange-400/60 bg-orange-500/15 text-orange-100"
                  : "border-white/10 text-navy-100/60 hover:bg-white/5"
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
        <div className="flex gap-2">
          {(["csv", "xlsx"] as const).map((f) => (
            <a
              key={f}
              href={exportHref(f)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 px-3 py-1.5 text-xs font-medium text-navy-100/80 hover:bg-white/5"
            >
              <Download className="h-3.5 w-3.5" aria-hidden />
              {f.toUpperCase()}
            </a>
          ))}
        </div>
      </div>

      {client && (
        <p className="print-hide inline-flex items-center gap-2 rounded-full border border-orange-400/40 bg-orange-500/10 px-3 py-1 text-xs text-orange-100">
          Cliente: {client.name}
          <button
            type="button"
            aria-label="Remover filtro de cliente"
            onClick={() => setClient(null)}
            className="rounded-full p-0.5 hover:bg-white/10"
          >
            <X className="h-3 w-3" aria-hidden />
          </button>
        </p>
      )}

      <ReportFrame
        loading={loading}
        error={error}
        hasData={Boolean(shown)}
        onRetry={reload}
      >
        {shown?.secao === "geral" && (
          <div className="space-y-6">
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
              <ReportKpi
                label="Abertos"
                value={String(shown.data.tickets.open)}
                icon={Inbox}
                hint={`${shown.data.tickets.created} abertos no período`}
              />
              <ReportKpi
                label="Em andamento"
                value={String(shown.data.tickets.inProgress)}
                icon={ListChecks}
                accent="text-sky-300"
              />
              <ReportKpi
                label="Fechados"
                value={String(shown.data.tickets.closed)}
                icon={CheckCircle2}
                accent="text-emerald-300"
                hint={`${shown.data.tickets.resolved} aguardando confirmação`}
              />
              <ReportKpi
                label="Fora do SLA"
                value={String(shown.data.outsideSla)}
                icon={AlarmClockOff}
                accent={
                  shown.data.outsideSla > 0 ? "text-amber-300" : "text-white"
                }
                hint="início do atendimento"
              />
              <ReportKpi
                label="Horas trabalhadas"
                value={fmtDuration(shown.data.humanSeconds)}
                icon={Clock}
                hint="apontamentos de pessoas"
              />
              {shown.data.finance && (
                <>
                  <ReportKpi
                    label="Horas faturáveis"
                    value={fmtDuration(shown.data.finance.billableSeconds)}
                    icon={Timer}
                  />
                  <ReportKpi
                    label="Horas não faturáveis"
                    value={fmtDuration(shown.data.finance.nonBillableSeconds)}
                    icon={Timer}
                    accent="text-navy-100/60"
                  />
                  <ExcludedHoursKpi cards={shown.data.finance} />
                  <ReportKpi
                    label="Sem fechamento"
                    value={fmtMoneyCents(shown.data.finance.toBillAmountCents)}
                    icon={CircleDollarSign}
                  />
                  <ReportKpi
                    label="A faturar (fechado)"
                    value={fmtMoneyCents(
                      shown.data.finance.finalizedAmountCents,
                    )}
                    icon={CircleDollarSign}
                  />
                  <ReportKpi
                    label="Valor faturado"
                    value={fmtMoneyCents(shown.data.finance.billedAmountCents)}
                    icon={CircleDollarSign}
                    accent="text-emerald-300"
                  />
                </>
              )}
              <ReportKpi
                label="Avaliação média"
                value={
                  shown.data.ratings.average == null
                    ? NA
                    : `${shown.data.ratings.average}/5`
                }
                icon={Star}
                hint={`${shown.data.ratings.count} avaliações`}
              />
            </div>
            <TicketsReportView filters={filters} clientId={client?.id} />
          </div>
        )}

        {shown?.secao === "sla" && (
          <div className="space-y-6">
            <SlaBlock
              title="SLA de início (original)"
              s={shown.data.start}
              hint="Prazo congelado na entrada da fila (calendário da empresa) × início real do atendimento."
            />
            <SlaBlock
              title="SLA da reabertura"
              s={shown.data.reopen}
              hint="Depois de uma contestação: cumprido quando o novo parecer sai até o prazo de reabertura. Separado do SLA original."
            />
            <ReportSection title="Triagem e tempo até o parecer" icon={Timer}>
              <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                <ReportKpi
                  label="Triagem no prazo"
                  value={pct(shown.data.triage.withinPercent)}
                  icon={ShieldCheck}
                  hint={`${shown.data.triage.withinSla} de ${shown.data.triage.triagedWithSla}`}
                />
                <ReportKpi
                  label="Triagem vencida agora"
                  value={String(shown.data.triage.overdueNow)}
                  icon={AlarmClockOff}
                />
                <ReportKpi
                  label="Média até o parecer"
                  value={
                    shown.data.timeToReport.averageBusinessMinutes == null
                      ? NA
                      : fmtDuration(
                          shown.data.timeToReport.averageBusinessMinutes * 60,
                        )
                  }
                  icon={Clock}
                  hint="horas úteis, da fila ao 1º parecer"
                />
                <ReportKpi
                  label="Mediana até o parecer"
                  value={
                    shown.data.timeToReport.medianBusinessMinutes == null
                      ? NA
                      : fmtDuration(
                          shown.data.timeToReport.medianBusinessMinutes * 60,
                        )
                  }
                  icon={Clock}
                  hint={`${shown.data.timeToReport.withoutReport} na fila sem parecer`}
                />
              </div>
            </ReportSection>
            <ReportSection title="Prazos estourados" icon={AlarmClockOff}>
              {shown.data.breaches.length === 0 ? (
                <ReportEmpty>Nenhum prazo estourado no período.</ReportEmpty>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[720px] text-sm">
                    <thead className="text-xs uppercase tracking-wide text-navy-100/50">
                      <tr>
                        <th className={th}>Chamado</th>
                        <th className={th}>SLA</th>
                        <th className={th}>Prazo</th>
                        <th className={th}>Realizado</th>
                        <th className={th}>Situação</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-white/5">
                      {shown.data.breaches.map((b) => (
                        <tr key={`${b.kind}-${b.ticketId}-${b.dueAt}`}>
                          <td className="py-2">
                            <Link
                              href={`/dashboard/tickets?ticketId=${b.ticketId}`}
                              className="text-white hover:underline"
                            >
                              <span className="mr-2 font-mono text-xs text-navy-100/50">
                                {b.protocol}
                              </span>
                              {b.subject}
                            </Link>
                          </td>
                          <td className={td}>
                            {b.kind === "START" ? "Início" : "Reabertura"}
                          </td>
                          <td className={td}>{fmtDateTime(b.dueAt)}</td>
                          <td className={td}>{fmtDateTime(b.actualAt)}</td>
                          <td className={td}>{OUTCOME_LABEL[b.outcome]}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </ReportSection>
          </div>
        )}

        {shown?.secao === "financeiro" && (
          <div className="space-y-6">
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-3">
              <ReportKpi
                label="Horas faturáveis"
                value={fmtDuration(shown.data.cards.billableSeconds)}
                icon={Timer}
              />
              <ReportKpi
                label="Horas não faturáveis"
                value={fmtDuration(shown.data.cards.nonBillableSeconds)}
                icon={Timer}
                accent="text-navy-100/60"
              />
              <ExcludedHoursKpi cards={shown.data.cards} />
              <ReportKpi
                label="Sem fechamento"
                value={fmtMoneyCents(shown.data.cards.toBillAmountCents)}
                icon={CircleDollarSign}
              />
              <ReportKpi
                label="A faturar (fechado)"
                value={fmtMoneyCents(shown.data.cards.finalizedAmountCents)}
                icon={CircleDollarSign}
              />
              <ReportKpi
                label="Valor faturado"
                value={fmtMoneyCents(shown.data.cards.billedAmountCents)}
                icon={CircleDollarSign}
                accent="text-emerald-300"
              />
              {shown.canSeeCost && (
                <>
                  <ReportKpi
                    label="Custo"
                    value={
                      shown.data.cards.laborCostCents == null
                        ? NA
                        : fmtMoneyCents(shown.data.cards.laborCostCents)
                    }
                    icon={CircleDollarSign}
                  />
                  <ReportKpi
                    label="Margem"
                    value={
                      shown.data.cards.marginCents == null
                        ? NA
                        : fmtMoneyCents(shown.data.cards.marginCents)
                    }
                    icon={CircleDollarSign}
                    hint="só com custo/hora de todas as horas"
                  />
                </>
              )}
            </div>
            <ReportSection title="Por chamado" icon={ListChecks}>
              {shown.data.tickets.length === 0 ? (
                <ReportEmpty>Nenhuma hora de chamado no período.</ReportEmpty>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[760px] text-sm">
                    <thead className="text-xs uppercase tracking-wide text-navy-100/50">
                      <tr>
                        <th className={th}>Chamado</th>
                        <th className={th}>Cliente</th>
                        <th className={th}>Faturamento</th>
                        <th className={th}>Realizado</th>
                        <th className={th}>Faturável</th>
                        <th className="py-2 text-right font-medium">Valor</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-white/5">
                      {shown.data.tickets.map((r) => (
                        <tr key={r.ticketId}>
                          <td className="py-2">
                            <Link
                              href={`/dashboard/tickets?ticketId=${r.ticketId}`}
                              className="font-mono text-xs text-white hover:underline"
                            >
                              {r.label}
                            </Link>
                          </td>
                          <td className={td}>{r.clientName ?? "—"}</td>
                          <td className={td}>
                            {BILLING_KIND_LABEL[r.billingKind] ?? r.billingKind}
                          </td>
                          <td className={td}>{fmtDuration(r.actualSeconds)}</td>
                          <td className={td}>
                            {fmtDuration(r.billableSeconds)}
                          </td>
                          <td className="py-2 text-right text-white">
                            {fmtMoneyCents(r.amountCents)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
              <p className="mt-2 text-[11px] text-navy-100/40">
                Valores do fechamento por horas: faturado = snapshot dos
                fechamentos finalizados; a faturar = faturável ainda fora de
                fechamento.
              </p>
            </ReportSection>
          </div>
        )}

        {shown?.secao === "encerramentos" && (
          <div className="space-y-6">
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-3">
              <ReportKpi
                label="Confirmados pelo solicitante"
                value={String(shown.data.summary.accepted)}
                icon={CheckCircle2}
                accent="text-emerald-300"
              />
              <ReportKpi
                label="Encerrados sem resposta"
                value={String(shown.data.summary.noResponse)}
                icon={Clock}
                accent="text-navy-100/70"
                hint="prazo expirou — não é aceite"
              />
              <ReportKpi
                label="Encerrados pelo gestor"
                value={String(shown.data.summary.managerClosed)}
                icon={Users}
              />
              <ReportKpi
                label="Contestações"
                value={String(shown.data.summary.contested)}
                icon={MessageSquareWarning}
                accent="text-amber-300"
              />
              <ReportKpi
                label="Reaberturas confirmadas"
                value={String(shown.data.summary.managerConfirmedReopen)}
                icon={MessageSquareWarning}
              />
              <ReportKpi
                label="% de contestação"
                value={pct(shown.data.summary.contestPercent)}
                icon={MessageSquareWarning}
                hint="entre quem respondeu"
              />
            </div>
            <ReportSection
              title="Motivos de contestação"
              icon={MessageSquareWarning}
            >
              {shown.data.contestations.length === 0 ? (
                <ReportEmpty>Nenhuma contestação no período.</ReportEmpty>
              ) : (
                <ul className="divide-y divide-white/5">
                  {shown.data.contestations.map((c) => (
                    <li
                      key={`${c.ticketId}-${c.cycle}`}
                      className="py-2 text-sm"
                    >
                      <p className="text-xs text-navy-100/50">
                        <Link
                          href={`/dashboard/tickets?ticketId=${c.ticketId}`}
                          className="font-mono text-white hover:underline"
                        >
                          {c.protocol}
                        </Link>{" "}
                        · ciclo {c.cycle} · {fmtDateTime(c.respondedAt)} ·{" "}
                        {c.managerDecision === "CLOSE"
                          ? "encerrado pelo gestor"
                          : c.managerDecision === "CONFIRM_REOPEN"
                            ? "reabertura confirmada"
                            : "decisão pendente"}
                      </p>
                      <p className="whitespace-pre-wrap break-words text-navy-100/80">
                        {c.reason}
                      </p>
                    </li>
                  ))}
                </ul>
              )}
            </ReportSection>
          </div>
        )}

        {shown?.secao === "avaliacoes" && (
          <div className="space-y-6">
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-3">
              <ReportKpi
                label="Média"
                value={
                  shown.data.summary.average == null
                    ? NA
                    : `${shown.data.summary.average}/5`
                }
                icon={Star}
                accent="text-yellow-300"
              />
              <ReportKpi
                label="Avaliações recebidas"
                value={String(shown.data.summary.count)}
                icon={Star}
              />
              <ReportKpi
                label="Encerrados sem avaliação"
                value={String(shown.data.withoutRating)}
                icon={Inbox}
                accent="text-navy-100/60"
                hint="não entram na média"
              />
            </div>
            <ReportSection title="Distribuição das notas" icon={Star}>
              <ul className="space-y-1 text-sm">
                {([5, 4, 3, 2, 1] as const).map((n) => {
                  const count = shown.data.summary.distribution[n];
                  const width = shown.data.summary.count
                    ? Math.round((count / shown.data.summary.count) * 100)
                    : 0;
                  return (
                    <li key={n} className="flex items-center gap-2">
                      <span className="w-10 text-navy-100/60">{n} ★</span>
                      <span className="h-2 flex-1 rounded bg-white/5">
                        <span
                          className="block h-2 rounded bg-yellow-400/70"
                          style={{ width: `${width}%` }}
                        />
                      </span>
                      <span className="w-8 text-right text-white">{count}</span>
                    </li>
                  );
                })}
              </ul>
            </ReportSection>
            <ReportSection title="Comentários">
              {shown.data.comments.length === 0 ? (
                <ReportEmpty>Nenhum comentário no período.</ReportEmpty>
              ) : (
                <ul className="divide-y divide-white/5">
                  {shown.data.comments.map((c) => (
                    <li key={`${c.ticketId}-${c.at}`} className="py-2 text-sm">
                      <p className="text-xs text-navy-100/50">
                        <Link
                          href={`/dashboard/tickets?ticketId=${c.ticketId}`}
                          className="font-mono text-white hover:underline"
                        >
                          {c.protocol}
                        </Link>{" "}
                        · {c.rating}/5 · {fmtDateTime(c.at)}
                      </p>
                      <p className="whitespace-pre-wrap break-words text-navy-100/80">
                        {c.comment}
                      </p>
                    </li>
                  ))}
                </ul>
              )}
            </ReportSection>
          </div>
        )}

        {shown?.secao === "clientes" && (
          <ReportSection title="Por Cliente" icon={Users}>
            {shown.data.rows.length === 0 ? (
              <ReportEmpty>Nenhum chamado no período.</ReportEmpty>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[860px] text-sm">
                  <thead className="text-xs uppercase tracking-wide text-navy-100/50">
                    <tr>
                      <th className={th}>Cliente</th>
                      <th className={th}>Abertos</th>
                      <th className={th}>Em aberto</th>
                      <th className={th}>Fechados</th>
                      <th className={th}>Fora do SLA</th>
                      <th className={th}>Horas</th>
                      <th className={th}>Avaliação</th>
                      {shown.canSeeFinance && (
                        <th className="py-2 text-right font-medium">
                          Sem fechamento
                        </th>
                      )}
                      {shown.canSeeFinance && (
                        <th className="py-2 text-right font-medium">
                          A faturar
                        </th>
                      )}
                      {shown.canSeeFinance && (
                        <th className="py-2 text-right font-medium">
                          Faturado
                        </th>
                      )}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/5">
                    {shown.data.rows.map((r) => (
                      <tr key={r.clientId ?? "none"}>
                        <td className="py-2">
                          {r.clientId ? (
                            <button
                              type="button"
                              onClick={() => {
                                setClient({
                                  id: r.clientId as string,
                                  name: r.name,
                                });
                                setSub("geral");
                              }}
                              className="text-left text-white hover:underline"
                            >
                              {r.name}
                            </button>
                          ) : (
                            <span className="text-navy-100/60">{r.name}</span>
                          )}
                        </td>
                        <td className={td}>{r.created}</td>
                        <td className={td}>{r.open}</td>
                        <td className={td}>{r.closed}</td>
                        <td className={td}>{r.outsideSla}</td>
                        <td className={td}>{fmtDuration(r.humanSeconds)}</td>
                        <td className={td}>
                          {r.ratingAverage == null
                            ? NA
                            : `${r.ratingAverage}/5 (${r.ratingCount})`}
                        </td>
                        {shown.canSeeFinance && (
                          <td className="py-2 text-right text-white">
                            {fmtMoneyCents(r.toBillAmountCents ?? 0)}
                          </td>
                        )}
                        {shown.canSeeFinance && (
                          <td className="py-2 text-right text-white">
                            {fmtMoneyCents(r.finalizedAmountCents ?? 0)}
                          </td>
                        )}
                        {shown.canSeeFinance && (
                          <td className="py-2 text-right text-white">
                            {fmtMoneyCents(r.billedAmountCents ?? 0)}
                          </td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </ReportSection>
        )}

        {shown?.secao === "responsaveis" && (
          <ReportSection title="Por responsável" icon={Users}>
            {shown.data.rows.length === 0 ? (
              <ReportEmpty>Nenhum chamado no período.</ReportEmpty>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[720px] text-sm">
                  <thead className="text-xs uppercase tracking-wide text-navy-100/50">
                    <tr>
                      <th className={th}>Responsável</th>
                      <th className={th}>Atribuídos</th>
                      <th className={th}>Em aberto</th>
                      <th className={th}>Fechados</th>
                      <th className={th}>Tarefas concluídas</th>
                      <th className={th}>Horas apontadas</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/5">
                    {shown.data.rows.map((r) => (
                      <tr key={r.userId ?? "none"}>
                        <td className="py-2">
                          {r.userId ? (
                            <button
                              type="button"
                              onClick={() => {
                                onFiltersChange({
                                  ...filters,
                                  userId: r.userId as string,
                                });
                                setSub("geral");
                              }}
                              className="text-left text-white hover:underline"
                            >
                              {r.name}
                            </button>
                          ) : (
                            <span className="text-navy-100/60">{r.name}</span>
                          )}
                        </td>
                        <td className={td}>{r.assigned}</td>
                        <td className={td}>{r.open}</td>
                        <td className={td}>{r.closed}</td>
                        <td className={td}>{r.tasksCompleted}</td>
                        <td className={td}>{fmtDuration(r.humanSeconds)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            <p className="mt-2 text-[11px] text-navy-100/40">
              Horas reais apontadas por pessoas (nunca a estimativa). Ordem
              alfabética — não é ranking.
            </p>
          </ReportSection>
        )}
      </ReportFrame>
    </div>
  );
}
