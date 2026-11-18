"use client";

/**
 * Aba Tickets / SLA (Fase C3). Tudo vem agregado do servidor; valores
 * financeiros só aparecem quando o servidor os mandou (admin).
 */

import Link from "next/link";
import {
  AlarmClockOff,
  Bug,
  CheckCircle2,
  CircleDollarSign,
  Inbox,
  ListChecks,
  ShieldCheck,
  Timer,
  TrendingUp,
  Wrench,
  XCircle,
} from "lucide-react";
import { fmtDuration } from "@backend/lib/tarefas/time";
import { PRIORITY_LABELS } from "@backend/lib/tarefas/types";
import { TICKET_STATUS_LABELS } from "@backend/lib/tickets/types";
import { fmtMinutes, fmtMoneyCents } from "@backend/lib/relatorios/snapshot";
import type {
  ReportCountRow,
  TicketSlaState,
  TicketsReportDTO,
} from "@backend/lib/relatorios/types";
import { ReportKpi } from "./ReportKpi";
import { ReportPagination } from "./ReportPagination";
import { ReportBarChart, ReportEvolutionChart } from "./LazyReportCharts";
import {
  ReportEmpty,
  ReportFrame,
  ReportSection,
  usePageForQuery,
  useReportData,
} from "./ReportFrame";
import {
  reportFiltersQuery,
  type ReportFiltersState,
} from "./ReportFiltersBar";

const SLA_VIEW: Record<TicketSlaState, { label: string; cls: string }> = {
  WITHIN: { label: "No prazo", cls: "bg-emerald-500/10 text-emerald-300" },
  OUTSIDE: { label: "Fora do prazo", cls: "bg-amber-500/10 text-amber-300" },
  OVERDUE: { label: "Vencido", cls: "bg-red-500/10 text-red-300" },
  PENDING: { label: "Aguardando", cls: "bg-sky-500/10 text-sky-300" },
  NO_SLA: { label: "Sem prazo", cls: "bg-white/5 text-navy-100/50" },
};

function rows(
  list: readonly ReportCountRow[],
  href?: (key: string | null) => string | null,
) {
  return list.map((r) => ({
    label: r.label,
    values: [r.count],
    href: href ? href(r.key) : null,
  }));
}

function fmtDate(iso: string) {
  return new Date(iso).toLocaleDateString("pt-BR");
}

export function TicketsReportView({
  filters,
  clientId,
}: {
  filters: ReportFiltersState;
  clientId?: string;
}) {
  const query = reportFiltersQuery(filters, { clientId });
  const [page, setPage] = usePageForQuery(query);
  const { data, loading, error, reload } = useReportData<TicketsReportDTO>(
    `/api/painel/relatorios/tickets?${query}&page=${page}&pageSize=20`,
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
              label="Criados"
              value={String(data.totals.created)}
              icon={Inbox}
              hint="abertos no período"
            />
            <ReportKpi
              label="Concluídos"
              value={String(data.totals.concluded)}
              icon={CheckCircle2}
              accent="text-emerald-300"
              hint="resolvidos ou fechados"
            />
            <ReportKpi
              label="Em aberto"
              value={String(data.totals.open)}
              icon={ListChecks}
              accent="text-sky-300"
            />
            <ReportKpi
              label="Cancelados"
              value={String(data.totals.cancelled)}
              icon={XCircle}
              accent="text-navy-100/60"
            />
          </div>

          <ReportSection title="SLA de triagem" icon={ShieldCheck}>
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-3">
              <ReportKpi
                label="Dentro do prazo"
                value={
                  data.sla.withinPercent == null
                    ? "—"
                    : `${data.sla.withinPercent}%`
                }
                icon={ShieldCheck}
                accent={
                  data.sla.withinPercent == null
                    ? "text-white"
                    : data.sla.withinPercent >= 80
                      ? "text-emerald-300"
                      : "text-amber-300"
                }
                hint={`${data.sla.withinSla} de ${data.sla.triagedWithSla} triados com prazo`}
              />
              <ReportKpi
                label="Fora do prazo"
                value={String(data.sla.outsideSla)}
                icon={AlarmClockOff}
                accent={
                  data.sla.outsideSla > 0 ? "text-amber-300" : "text-white"
                }
              />
              <ReportKpi
                label="Triagem vencida agora"
                value={String(data.sla.overdueNow)}
                icon={AlarmClockOff}
                accent={data.sla.overdueNow > 0 ? "text-red-300" : "text-white"}
                hint={`${data.sla.pendingWithinSla} aguardando no prazo`}
              />
              <ReportKpi
                label="Tempo médio até triagem"
                value={
                  data.sla.avgTriageSeconds == null
                    ? "—"
                    : fmtDuration(data.sla.avgTriageSeconds)
                }
                icon={Timer}
              />
              <ReportKpi
                label="Mediana até triagem"
                value={
                  data.sla.medianTriageSeconds == null
                    ? "—"
                    : fmtDuration(data.sla.medianTriageSeconds)
                }
                icon={Timer}
              />
              <ReportKpi
                label="Sem prazo registrado"
                value={String(data.sla.withoutSla)}
                icon={Inbox}
                accent="text-navy-100/60"
                hint="antigos ou encerrados sem triagem"
              />
            </div>
            <p className="mt-3 text-[11px] text-navy-100/40">
              Concluídos = situação atual dos chamados abertos no período. O
              tempo de resolução não é calculado: o chamado não registra a data
              em que foi resolvido.
            </p>
          </ReportSection>

          <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
            <ReportKpi
              label="Faturáveis"
              value={String(data.classification.billable)}
              icon={CircleDollarSign}
            />
            <ReportKpi
              label="Bugs do Beta"
              value={String(data.classification.betaBugs)}
              icon={Bug}
              hint="consomem a reserva"
            />
            <ReportKpi
              label="Bugs em garantia"
              value={String(data.classification.warrantyBugs)}
              icon={Bug}
            />
            <ReportKpi
              label="Melhorias"
              value={String(data.classification.improvements)}
              icon={Wrench}
            />
            <ReportKpi
              label="Cobrança a definir"
              value={String(data.classification.pendingBilling)}
              icon={Inbox}
              accent="text-navy-100/60"
            />
          </div>

          {data.financial && (
            <ReportSection
              title="Financeiro (visível só para administração)"
              icon={CircleDollarSign}
            >
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <ReportKpi
                  label="Chamados faturáveis"
                  value={String(data.financial.billableCount)}
                  icon={CircleDollarSign}
                />
                <ReportKpi
                  label="Horas estimadas"
                  value={fmtMinutes(data.financial.billableEstimatedMinutes)}
                  icon={Timer}
                />
                <ReportKpi
                  label="Valor estimado"
                  value={fmtMoneyCents(
                    data.financial.billableEstimatedAmountCents,
                  )}
                  icon={CircleDollarSign}
                  accent="text-emerald-300"
                />
              </div>
            </ReportSection>
          )}

          <ReportSection title="Criados × concluídos" icon={TrendingUp}>
            <ReportEvolutionChart
              ariaLabel="Evolução de chamados criados e concluídos"
              series={["Criados", "Concluídos"]}
              points={data.evolution.map((p) => ({
                label: p.label,
                values: [p.created, p.concluded],
              }))}
            />
          </ReportSection>

          <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
            <ReportSection title="Por status">
              <ReportBarChart
                ariaLabel="Chamados por status"
                series={["Chamados"]}
                rows={rows(data.byStatus, (k) =>
                  k ? `/dashboard/tickets?status=${k}` : null,
                )}
              />
            </ReportSection>
            <ReportSection title="Por prioridade">
              <ReportBarChart
                ariaLabel="Chamados por prioridade"
                series={["Chamados"]}
                rows={rows(data.byPriority)}
              />
            </ReportSection>
            <ReportSection title="Por categoria">
              <ReportBarChart
                ariaLabel="Chamados por categoria"
                series={["Chamados"]}
                rows={rows(data.byCategory)}
              />
            </ReportSection>
            <ReportSection title="Por projeto">
              <ReportBarChart
                ariaLabel="Chamados por projeto"
                series={["Chamados"]}
                rows={rows(data.byProject, (k) =>
                  k ? `/dashboard/planejamentos/${k}` : null,
                )}
              />
            </ReportSection>
            <ReportSection title="Bug × melhoria">
              <ReportBarChart
                ariaLabel="Chamados por tipo de trabalho"
                series={["Chamados"]}
                rows={rows(data.byWorkKind)}
              />
            </ReportSection>
            <ReportSection title="Por cobrança">
              <ReportBarChart
                ariaLabel="Chamados por cobrança"
                series={["Chamados"]}
                rows={rows(data.byBillingKind)}
              />
            </ReportSection>
          </div>

          <ReportSection
            title="Chamados do período"
            icon={ListChecks}
            action={
              <Link
                href="/dashboard/tickets"
                className="print-hide text-xs text-orange-300 hover:underline"
              >
                Abrir Tickets
              </Link>
            }
          >
            {data.tickets.items.length === 0 ? (
              <ReportEmpty>Nenhum chamado aberto no período.</ReportEmpty>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[860px] text-sm">
                  <thead className="text-xs uppercase tracking-wide text-navy-100/50">
                    <tr>
                      <th className="py-2 text-left">Chamado</th>
                      <th className="py-2 text-left">Status</th>
                      <th className="py-2 text-left">Prioridade</th>
                      <th className="py-2 text-left">Projeto</th>
                      <th className="py-2 text-left">Aberto em</th>
                      <th className="py-2 text-left">SLA</th>
                      {data.financial && (
                        <th className="py-2 text-right">Valor estimado</th>
                      )}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/5">
                    {data.tickets.items.map((t) => (
                      <tr key={t.id}>
                        <td className="py-2 text-left">
                          <Link
                            href={`/dashboard/tickets?ticketId=${t.id}`}
                            className="font-medium text-white hover:underline"
                          >
                            <span className="mr-2 font-mono text-xs text-navy-100/50">
                              {t.code}
                            </span>
                            {t.title}
                          </Link>
                        </td>
                        <td className="py-2 text-left text-navy-100/60">
                          {TICKET_STATUS_LABELS[t.status]}
                        </td>
                        <td className="py-2 text-left text-navy-100/60">
                          {PRIORITY_LABELS[t.priority]}
                        </td>
                        <td className="py-2 text-left text-navy-100/60">
                          {t.projectPlanId ? (
                            <Link
                              href={`/dashboard/planejamentos/${t.projectPlanId}`}
                              className="hover:underline"
                            >
                              {t.projectName ?? "Projeto"}
                            </Link>
                          ) : (
                            "—"
                          )}
                        </td>
                        <td className="py-2 text-left text-navy-100/60">
                          {fmtDate(t.createdAt)}
                        </td>
                        <td className="py-2 text-left">
                          <span
                            className={`rounded px-1.5 py-0.5 text-[11px] ${SLA_VIEW[t.slaState].cls}`}
                          >
                            {SLA_VIEW[t.slaState].label}
                          </span>
                        </td>
                        {data.financial && (
                          <td className="py-2 text-right text-white">
                            {fmtMoneyCents(t.estimatedAmountCents)}
                          </td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            <ReportPagination
              page={data.tickets.page}
              pageSize={data.tickets.pageSize}
              total={data.tickets.total}
              onPageChange={setPage}
            />
          </ReportSection>
        </div>
      )}
    </ReportFrame>
  );
}
