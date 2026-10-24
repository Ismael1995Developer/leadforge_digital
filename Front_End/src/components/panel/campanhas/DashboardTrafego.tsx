"use client";

import { useCallback, useEffect, useState, useRef } from "react";
import {
  Wallet,
  Target,
  Pencil,
  Gauge,
  TrendingUp,
  Layers,
  Users,
  BarChart3,
} from "lucide-react";
import { brl, int, pct, dec } from "@backend/lib/campanhas/format";
import type {
  AdDashboardDTO,
  AdBreakdownRow,
  AdDayPoint,
  KpiRating,
} from "@backend/lib/campanhas/types";
import { OrcamentoModal } from "./OrcamentoModal";
import { MetasModal } from "./MetasModal";

interface Props {
  clientId: string;
  year: number;
  month: number;
  refreshKey: number;
  onChanged: () => void;
}

function roasText(n: number | null): string {
  return n == null ? "—" : `${dec(n)}x`;
}

/** Cor do semáforo conforme avaliação frente às metas. */
const RATING_STYLE: Record<
  KpiRating,
  { ring: string; text: string; label: string; chip: string }
> = {
  otimo: {
    ring: "border-emerald-400/40 bg-emerald-500/10",
    text: "text-emerald-300",
    label: "Ótimo",
    chip: "bg-emerald-500/20 text-emerald-300",
  },
  bom: {
    ring: "border-amber-400/40 bg-amber-500/10",
    text: "text-amber-300",
    label: "Bom",
    chip: "bg-amber-500/20 text-amber-300",
  },
  ruim: {
    ring: "border-red-400/40 bg-red-500/10",
    text: "text-red-300",
    label: "Ruim",
    chip: "bg-red-500/20 text-red-300",
  },
};

function Kpi({
  label,
  value,
  accent = "text-white",
  hint,
}: {
  label: string;
  value: string;
  accent?: string;
  hint?: string;
}) {
  return (
    <div className="rounded-xl border border-white/10 bg-white/5 p-4">
      <p className="text-xs text-navy-100/50">{label}</p>
      <p className={`mt-1 text-xl font-bold ${accent}`}>{value}</p>
      {hint && <p className="mt-0.5 text-[11px] text-navy-100/40">{hint}</p>}
    </div>
  );
}

/** KPI com semáforo de meta. */
function RatingKpi({
  label,
  value,
  rating,
}: {
  label: string;
  value: string;
  rating: KpiRating | null;
}) {
  const s = rating ? RATING_STYLE[rating] : null;
  return (
    <div
      className={`rounded-xl border p-4 ${s ? s.ring : "border-white/10 bg-white/5"}`}
    >
      <div className="flex items-center justify-between">
        <p className="text-xs text-navy-100/50">{label}</p>
        {s && (
          <span
            className={`rounded-full px-1.5 py-0.5 text-[10px] font-semibold ${s.chip}`}
          >
            {s.label}
          </span>
        )}
      </div>
      <p className={`mt-1 text-xl font-bold ${s ? s.text : "text-white"}`}>
        {value}
      </p>
    </div>
  );
}

/** Mini gráfico de barras: gasto x receita por dia do mês. */
function DayBars({ days }: { days: AdDayPoint[] }) {
  const max = Math.max(
    1,
    ...days.map((d) => Math.max(d.spend, d.conversionValue)),
  );
  const hasData = days.some((d) => d.spend > 0 || d.conversionValue > 0);
  if (!hasData) {
    return (
      <p className="py-6 text-center text-xs text-navy-100/30">
        Sem lançamentos no diário ainda.
      </p>
    );
  }
  return (
    <div>
      <div className="flex h-32 items-end gap-[3px]">
        {days.map((d) => (
          <div
            key={d.date}
            className="flex flex-1 items-end justify-center gap-[1px]"
            title={`Dia ${d.day} · Gasto ${brl(d.spend)} · Receita ${brl(d.conversionValue)}`}
          >
            <div
              className="w-1/2 rounded-t bg-orange-400/80"
              style={{ height: `${(d.spend / max) * 100}%` }}
            />
            <div
              className="w-1/2 rounded-t bg-cyan-400/80"
              style={{ height: `${(d.conversionValue / max) * 100}%` }}
            />
          </div>
        ))}
      </div>
      <div className="mt-2 flex items-center gap-4 text-[11px] text-navy-100/50">
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2 w-2 rounded-sm bg-orange-400/80" /> Gasto
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2 w-2 rounded-sm bg-cyan-400/80" /> Receita
        </span>
      </div>
    </div>
  );
}

/** Tabela de recorte (por plataforma, grupo, tipo). */
function BreakdownTable({
  title,
  icon: Icon,
  rows,
}: {
  title: string;
  icon: React.ElementType;
  rows: AdBreakdownRow[];
}) {
  if (rows.length === 0) return null;
  return (
    <div className="rounded-2xl border border-white/10 bg-white/5 p-5">
      <h3 className="mb-3 inline-flex items-center gap-2 font-semibold text-white">
        <Icon className="h-4 w-4 text-orange-300" />
        {title}
      </h3>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[560px] text-right text-sm">
          <thead className="text-xs uppercase tracking-wide text-navy-100/50">
            <tr>
              <th className="py-2 text-left">Item</th>
              <th className="py-2">Invest.</th>
              <th className="py-2">Receita</th>
              <th className="py-2">Conv.</th>
              <th className="py-2">CPA</th>
              <th className="py-2">ROAS</th>
              <th className="py-2">Result.</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-white/5">
            {rows.map((r) => (
              <tr key={r.key}>
                <td className="py-2 text-left">
                  <span className="font-medium text-white">{r.label}</span>
                  <span className="ml-1.5 text-[11px] text-navy-100/40">
                    {r.campaigns} camp.
                  </span>
                </td>
                <td className="py-2 text-orange-300">{brl(r.totals.spend)}</td>
                <td className="py-2 text-navy-100/70">
                  {brl(r.totals.conversionValue)}
                </td>
                <td className="py-2 text-navy-100/70">
                  {int(r.totals.conversions)}
                </td>
                <td className="py-2 text-navy-100/70">{brl(r.kpis.cpa)}</td>
                <td className="py-2 text-cyan-300">{roasText(r.kpis.roas)}</td>
                <td
                  className={`py-2 font-medium ${r.kpis.resultado < 0 ? "text-red-300" : "text-emerald-300"}`}
                >
                  {brl(r.kpis.resultado)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export function DashboardTrafego({
  clientId,
  year,
  month,
  refreshKey,
  onChanged,
}: Props) {
  const [data, setData] = useState<AdDashboardDTO | null>(null);
  const [loading, setLoading] = useState(true);
  const firstLoad = useRef(true);
  const [editingBudget, setEditingBudget] = useState(false);
  const [editingGoals, setEditingGoals] = useState(false);

  const load = useCallback(() => {
    if (firstLoad.current) {
      setLoading(true);
      firstLoad.current = false;
    }
    fetch(
      `/api/painel/campanhas/dashboard?clientId=${clientId}&year=${year}&month=${month}`,
    )
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => setData(j?.dashboard ?? null))
      .finally(() => setLoading(false));
  }, [clientId, year, month]);

  useEffect(() => {
    load();
  }, [load, refreshKey]);

  if (loading) {
    return <p className="text-sm text-navy-100/40">Carregando panorama…</p>;
  }
  if (!data) {
    return (
      <p className="text-sm text-navy-100/40">Não foi possível carregar.</p>
    );
  }

  const {
    budget,
    goals,
    totals,
    kpis,
    ratings,
    byPlatform,
    byGroup,
    byType,
    byDay,
    remainingBudget,
    budgetUsedPct,
  } = data;

  return (
    <div className="space-y-6">
      {/* Ações */}
      <div className="flex flex-wrap justify-end gap-2">
        <button
          type="button"
          onClick={() => setEditingGoals(true)}
          className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 px-3 py-1.5 text-xs font-medium text-navy-100/70 transition-colors hover:bg-white/5 hover:text-white"
        >
          <Target className="h-3.5 w-3.5" />
          Definir metas
        </button>
        <button
          type="button"
          onClick={() => setEditingBudget(true)}
          className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 px-3 py-1.5 text-xs font-medium text-navy-100/70 transition-colors hover:bg-white/5 hover:text-white"
        >
          <Pencil className="h-3.5 w-3.5" />
          Editar orçamento
        </button>
      </div>

      {/* Resumo financeiro (debriefing) */}
      <div className="rounded-2xl border border-white/10 bg-white/5 p-5">
        <h2 className="mb-4 inline-flex items-center gap-2 text-sm font-semibold text-white">
          <TrendingUp className="h-4 w-4 text-emerald-300" />
          Resumo financeiro
        </h2>
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <Kpi
            label="Investimento em Ads"
            value={brl(totals.spend)}
            accent="text-orange-300"
          />
          <Kpi label="Receita com Ads" value={brl(totals.conversionValue)} />
          <Kpi label="Custo de vendas" value={brl(totals.costOfSales)} />
          <Kpi
            label="Resultado"
            value={brl(kpis.resultado)}
            accent={kpis.resultado < 0 ? "text-red-300" : "text-emerald-300"}
            hint="Receita − Investimento − Custo"
          />
        </div>
        <div className="mt-3 grid grid-cols-3 gap-3">
          <Kpi
            label="ROAS"
            value={roasText(kpis.roas)}
            accent="text-cyan-300"
          />
          <Kpi
            label="ROI"
            value={pct(kpis.roi)}
            accent={
              kpis.roi != null && kpis.roi < 0
                ? "text-red-300"
                : "text-emerald-300"
            }
          />
          <Kpi label="Margem" value={pct(kpis.margem)} />
        </div>
      </div>

      {/* Orçamento */}
      <div className="rounded-2xl border border-white/10 bg-white/5 p-5">
        <h2 className="mb-4 inline-flex items-center gap-2 text-sm font-semibold text-white">
          <Wallet className="h-4 w-4 text-orange-300" />
          Orçamento do mês
        </h2>
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <Kpi label="Orçamento total" value={brl(budget.totalBudget)} />
          <Kpi
            label="Gasto no mês"
            value={brl(totals.spend)}
            accent="text-orange-300"
            hint={pct(budgetUsedPct) + " da verba"}
          />
          <Kpi
            label="Restante"
            value={brl(remainingBudget)}
            accent={remainingBudget < 0 ? "text-red-300" : "text-emerald-300"}
          />
          <Kpi label="Campanhas" value={int(data.campaignCount)} />
        </div>
        {budget.totalBudget > 0 && (
          <div className="mt-4 h-2 w-full overflow-hidden rounded-full bg-white/10">
            <div
              className={`h-full rounded-full ${
                (budgetUsedPct ?? 0) > 100
                  ? "bg-red-400"
                  : "bg-gradient-to-r from-orange-500 to-orange-400"
              }`}
              style={{ width: `${Math.min(100, budgetUsedPct ?? 0)}%` }}
            />
          </div>
        )}
      </div>

      {/* KPIs de mídia (semáforo) */}
      <div>
        <h2 className="mb-3 inline-flex items-center gap-2 text-sm font-semibold text-white">
          <Gauge className="h-4 w-4 text-cyan-300" />
          Indicadores de mídia
          <span className="text-[11px] font-normal text-navy-100/40">
            (semáforo conforme metas)
          </span>
        </h2>
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <RatingKpi label="CTR" value={pct(kpis.ctr)} rating={ratings.ctr} />
          <RatingKpi label="CPM" value={brl(kpis.cpm)} rating={ratings.cpm} />
          <RatingKpi label="CPC" value={brl(kpis.cpc)} rating={ratings.cpc} />
          <RatingKpi label="CPA" value={brl(kpis.cpa)} rating={ratings.cpa} />
        </div>
        <div className="mt-3 grid grid-cols-2 gap-3 lg:grid-cols-4">
          <Kpi label="Impressões" value={int(totals.impressions)} />
          <Kpi label="Cliques" value={int(totals.clicks)} />
          <Kpi
            label="Conversões"
            value={int(totals.conversions)}
            hint={"Conv. " + pct(kpis.convRate)}
          />
          <Kpi label="Ticket médio" value={brl(kpis.ticket)} />
        </div>
        {goals.ctrBom === 0 &&
          goals.cpcBom === 0 &&
          goals.cpmBom === 0 &&
          goals.cpaBom === 0 && (
            <p className="mt-2 text-[11px] text-navy-100/40">
              Defina as metas para ativar o semáforo dos indicadores.
            </p>
          )}
      </div>

      {/* Evolução diária */}
      <div className="rounded-2xl border border-white/10 bg-white/5 p-5">
        <h2 className="mb-3 inline-flex items-center gap-2 text-sm font-semibold text-white">
          <BarChart3 className="h-4 w-4 text-orange-300" />
          Evolução diária
        </h2>
        <DayBars days={byDay} />
      </div>

      {/* Recortes */}
      <BreakdownTable title="Por plataforma" icon={Layers} rows={byPlatform} />
      <BreakdownTable
        title="Por grupo de público"
        icon={Users}
        rows={byGroup}
      />
      <BreakdownTable
        title="Por tipo de campanha"
        icon={Target}
        rows={byType}
      />

      {editingBudget && (
        <OrcamentoModal
          clientId={clientId}
          year={year}
          month={month}
          initial={budget}
          onClose={() => setEditingBudget(false)}
          onSaved={() => {
            setEditingBudget(false);
            load();
            onChanged();
          }}
        />
      )}
      {editingGoals && (
        <MetasModal
          clientId={clientId}
          initial={goals}
          onClose={() => setEditingGoals(false)}
          onSaved={() => {
            setEditingGoals(false);
            load();
            onChanged();
          }}
        />
      )}
    </div>
  );
}
