"use client";

import { useEffect, useState } from "react";
import {
  Calculator,
  TrendingUp,
  FileText,
  Clock,
  ShieldAlert,
  Trophy,
  Scale,
} from "lucide-react";
import type { PricingDashboardDTO } from "@backend/lib/precifica/dashboard";
import { PanelSkeleton } from "@frontend/components/panel/shared/PanelSkeleton";

const brl = new Intl.NumberFormat("pt-BR", {
  style: "currency",
  currency: "BRL",
});
const pct = (f: number | null) =>
  f == null
    ? "—"
    : `${(f * 100).toLocaleString("pt-BR", { maximumFractionDigits: 1 })}%`;

function Kpi({
  label,
  value,
  icon: Icon,
  accent = "text-white",
  hint,
}: {
  label: string;
  value: string;
  icon: React.ElementType;
  accent?: string;
  hint?: string;
}) {
  return (
    <div className="rounded-xl border border-white/10 bg-white/5 p-4">
      <p className="inline-flex items-center gap-1.5 text-[11px] text-navy-100/50">
        <Icon className="h-3.5 w-3.5" />
        {label}
      </p>
      <p className={`mt-1 text-xl font-bold ${accent}`}>{value}</p>
      {hint && <p className="mt-0.5 text-[11px] text-navy-100/40">{hint}</p>}
    </div>
  );
}

/** Dashboard de precificação (tela 1, §27) + rentabilidade real (Fase 5). */
export function PrecificaDashboard() {
  const [data, setData] = useState<PricingDashboardDTO | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    fetch("/api/painel/precifica/dashboard")
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => j?.dashboard && setData(j.dashboard))
      .finally(() => setLoading(false));
  }, []);

  if (loading) {
    return <PanelSkeleton variant="cards" label="Carregando precificação" />;
  }
  if (!data) return null;

  const prof = data.profitability;
  const costDelta =
    prof.realizedCostTotal > 0
      ? prof.realizedCostTotal - prof.plannedCostTotal
      : 0;

  return (
    <div className="space-y-6">
      <div className="flex items-center gap-2">
        <Calculator className="h-5 w-5 text-orange-300" />
        <h2 className="text-lg font-bold text-white">
          Precificação & rentabilidade
        </h2>
      </div>

      {/* Indicadores gerais (§27) */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Kpi
          label="Propostas"
          value={String(data.proposalCount)}
          icon={FileText}
        />
        <Kpi
          label="Valor total proposto"
          value={brl.format(data.totalProposed)}
          icon={TrendingUp}
          accent="text-emerald-300"
        />
        <Kpi
          label="Ticket médio"
          value={brl.format(data.averageTicket)}
          icon={TrendingUp}
        />
        <Kpi
          label="Margem média prevista"
          value={pct(data.averageMargin)}
          icon={Scale}
          accent="text-cyan-300"
        />
        <Kpi
          label="Abaixo da margem padrão"
          value={String(data.belowStandardMargin)}
          icon={ShieldAlert}
          accent={
            data.belowStandardMargin > 0 ? "text-amber-300" : "text-white"
          }
        />
        <Kpi
          label="Aguardando aprovação"
          value={String(data.pendingApproval)}
          icon={ShieldAlert}
          accent={data.pendingApproval > 0 ? "text-red-300" : "text-white"}
        />
        <Kpi
          label="Custo por hora atual"
          value={
            data.currentCostPerHour != null
              ? brl.format(data.currentCostPerHour)
              : "—"
          }
          icon={Clock}
          accent="text-orange-300"
          hint={
            // O custo embute a folha: quem não pode ver remuneração recebe
            // nulo do servidor. Um "R$ 0,00/mês" aqui seria informação falsa.
            data.monthlyOperationalCost != null
              ? `op. ${brl.format(data.monthlyOperationalCost)}/mês`
              : "restrito ao responsável pela conta"
          }
        />
        <Kpi
          label="Receita recorrente / setup"
          value={brl.format(data.recurringRevenue)}
          icon={TrendingUp}
          hint={`setup ${brl.format(data.setupRevenue)}`}
        />
      </div>

      {/* Rentabilidade real (previsto × realizado) */}
      <div className="rounded-2xl border border-white/10 bg-white/5 p-5">
        <h3 className="mb-4 inline-flex items-center gap-2 font-semibold text-white">
          <Scale className="h-4 w-4 text-cyan-300" />
          Rentabilidade real (previsto × realizado)
        </h3>
        {prof.withActuals === 0 ? (
          <p className="text-sm text-navy-100/40">
            Nenhuma proposta com horas/custos realizados lançados ainda. Lance o
            realizado no detalhe de cada proposta para comparar com o previsto.
          </p>
        ) : (
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Kpi
              label="Propostas apuradas"
              value={String(prof.withActuals)}
              icon={FileText}
            />
            <Kpi
              label="Custo previsto"
              value={brl.format(prof.plannedCostTotal)}
              icon={Calculator}
            />
            <Kpi
              label="Custo realizado"
              value={brl.format(prof.realizedCostTotal)}
              icon={Calculator}
              accent={costDelta > 0 ? "text-red-300" : "text-emerald-300"}
              hint={
                costDelta !== 0
                  ? `${costDelta > 0 ? "+" : ""}${brl.format(costDelta)} vs previsto`
                  : undefined
              }
            />
            <Kpi
              label="Margem prev. → real"
              value={`${pct(prof.plannedMarginAvg)} → ${pct(prof.realizedMarginAvg)}`}
              icon={Scale}
              accent={
                prof.realizedMarginAvg != null &&
                prof.plannedMarginAvg != null &&
                prof.realizedMarginAvg < prof.plannedMarginAvg
                  ? "text-amber-300"
                  : "text-emerald-300"
              }
            />
          </div>
        )}
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        {/* Serviços mais cotados */}
        <div className="rounded-2xl border border-white/10 bg-white/5 p-5">
          <h3 className="mb-3 inline-flex items-center gap-2 font-semibold text-white">
            <Trophy className="h-4 w-4 text-orange-300" />
            Serviços mais cotados
          </h3>
          {data.topServices.length === 0 ? (
            <p className="text-sm text-navy-100/40">Sem propostas ainda.</p>
          ) : (
            <ul className="space-y-1.5">
              {data.topServices.map((s) => (
                <li
                  key={s.name}
                  className="flex items-center justify-between text-sm"
                >
                  <span className="text-navy-100/70">{s.name}</span>
                  <span className="font-medium text-white">{s.count}×</span>
                </li>
              ))}
            </ul>
          )}
        </div>

        {/* Rentabilidade por cliente */}
        <div className="rounded-2xl border border-white/10 bg-white/5 p-5">
          <h3 className="mb-3 inline-flex items-center gap-2 font-semibold text-white">
            <Scale className="h-4 w-4 text-cyan-300" />
            Rentabilidade por cliente
          </h3>
          {data.byClient.length === 0 ? (
            <p className="text-sm text-navy-100/40">Sem propostas ainda.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="text-[11px] uppercase tracking-wide text-navy-100/40">
                  <tr>
                    <th className="py-1.5">Cliente</th>
                    <th className="py-1.5 text-right">Receita</th>
                    <th className="py-1.5 text-right">Margem real</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/5">
                  {data.byClient.map((c) => (
                    <tr key={c.clientName}>
                      <td className="py-1.5 text-navy-100/70">
                        {c.clientName}
                      </td>
                      <td className="py-1.5 text-right text-navy-100/70">
                        {brl.format(c.revenue)}
                      </td>
                      <td
                        className={`py-1.5 text-right font-medium ${
                          c.margin == null
                            ? "text-navy-100/30"
                            : c.margin < 0
                              ? "text-red-300"
                              : "text-emerald-300"
                        }`}
                      >
                        {pct(c.margin)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
