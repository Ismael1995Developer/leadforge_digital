"use client";

import { useCallback, useEffect, useState, useRef } from "react";
import { Printer, FileText } from "lucide-react";
import { brl, int, pct, dec } from "@backend/lib/campanhas/format";
import { monthLabel } from "@backend/lib/campanhas/constants";
import type {
  AdDashboardDTO,
  AdBreakdownRow,
  KpiRating,
} from "@backend/lib/campanhas/types";

interface Props {
  clientId: string;
  year: number;
  month: number;
  refreshKey: number;
}

function roasText(n: number | null): string {
  return n == null ? "—" : `${dec(n)}x`;
}

const RATING_LABEL: Record<KpiRating, { text: string; bg: string }> = {
  otimo: { text: "Ótimo", bg: "#10b981" },
  bom: { text: "Bom", bg: "#f59e0b" },
  ruim: { text: "Ruim", bg: "#ef4444" },
};

/** Caixa de KPI no relatório (tema claro, pronto para impressão). */
function Box({
  label,
  value,
  strong,
  rating,
}: {
  label: string;
  value: string;
  strong?: boolean;
  rating?: KpiRating | null;
}) {
  const r = rating ? RATING_LABEL[rating] : null;
  return (
    <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
      <div className="flex items-center justify-between">
        <p className="text-[11px] uppercase tracking-wide text-slate-500">
          {label}
        </p>
        {r && (
          <span
            className="rounded px-1.5 py-0.5 text-[9px] font-bold text-white"
            style={{ backgroundColor: r.bg }}
          >
            {r.text}
          </span>
        )}
      </div>
      <p
        className={`mt-1 font-bold text-slate-900 ${strong ? "text-2xl" : "text-lg"}`}
      >
        {value}
      </p>
    </div>
  );
}

function ReportTable({
  title,
  rows,
}: {
  title: string;
  rows: AdBreakdownRow[];
}) {
  if (rows.length === 0) return null;
  return (
    <div className="mt-5">
      <h3 className="mb-2 text-sm font-bold text-slate-800">{title}</h3>
      <table className="w-full border-collapse text-right text-[12px]">
        <thead>
          <tr className="border-b-2 border-slate-300 text-slate-500">
            <th className="py-1.5 text-left">Item</th>
            <th className="py-1.5">Invest.</th>
            <th className="py-1.5">Receita</th>
            <th className="py-1.5">Conv.</th>
            <th className="py-1.5">CTR</th>
            <th className="py-1.5">CPA</th>
            <th className="py-1.5">ROAS</th>
            <th className="py-1.5">Resultado</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.key} className="border-b border-slate-200">
              <td className="py-1.5 text-left font-medium text-slate-800">
                {r.label}
                <span className="ml-1 text-[10px] text-slate-400">
                  ({r.campaigns})
                </span>
              </td>
              <td className="py-1.5 text-slate-700">{brl(r.totals.spend)}</td>
              <td className="py-1.5 text-slate-700">
                {brl(r.totals.conversionValue)}
              </td>
              <td className="py-1.5 text-slate-700">
                {int(r.totals.conversions)}
              </td>
              <td className="py-1.5 text-slate-700">{pct(r.kpis.ctr)}</td>
              <td className="py-1.5 text-slate-700">{brl(r.kpis.cpa)}</td>
              <td className="py-1.5 text-slate-700">{roasText(r.kpis.roas)}</td>
              <td
                className="py-1.5 font-semibold"
                style={{ color: r.kpis.resultado < 0 ? "#dc2626" : "#059669" }}
              >
                {brl(r.kpis.resultado)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function RelatorioView({ clientId, year, month, refreshKey }: Props) {
  const [data, setData] = useState<AdDashboardDTO | null>(null);
  const [loading, setLoading] = useState(true);
  const firstLoad = useRef(true);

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
    return <p className="text-sm text-navy-100/40">Gerando relatório…</p>;
  }
  if (!data) {
    return (
      <p className="text-sm text-navy-100/40">Não foi possível carregar.</p>
    );
  }

  const { totals, kpis, ratings, budget, remainingBudget, budgetUsedPct } =
    data;
  const generatedAt = new Date().toLocaleString("pt-BR", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });

  return (
    <div className="space-y-4">
      {/* Barra de ação (não imprime) */}
      <div className="print-hide flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-navy-100/50">
          Pré-visualização do relatório — use “Imprimir / Salvar PDF” para
          exportar.
        </p>
        <button
          type="button"
          onClick={() => window.print()}
          className="inline-flex items-center gap-2 rounded-lg bg-gradient-to-r from-orange-500 to-orange-400 px-4 py-2 text-sm font-semibold text-white shadow-lg transition-transform hover:scale-[1.03]"
        >
          <Printer className="h-4 w-4" />
          Imprimir / Salvar PDF
        </button>
      </div>

      {/* Folha do relatório (tema claro) */}
      <div className="report-sheet mx-auto max-w-[820px] rounded-xl bg-white p-8 text-slate-900 shadow-2xl">
        {/* Cabeçalho */}
        <div className="flex items-start justify-between border-b-2 border-slate-800 pb-4">
          <div>
            <div className="flex items-center gap-2">
              <FileText className="h-6 w-6 text-orange-500" />
              <h1 className="text-xl font-extrabold text-slate-900">
                Relatório de Tráfego
              </h1>
            </div>
            <p className="mt-1 text-sm text-slate-500">
              LeadForge Digital · Gestão de mídia paga
            </p>
          </div>
          <div className="text-right text-sm">
            <p className="font-bold text-slate-900">
              {data.clientName ?? "Cliente"}
            </p>
            <p className="text-slate-500">
              {monthLabel(month)} / {year}
            </p>
            <p className="mt-1 text-[11px] text-slate-400">
              Gerado em {generatedAt}
            </p>
          </div>
        </div>

        {/* Resumo financeiro */}
        <h2 className="mb-2 mt-5 text-sm font-bold uppercase tracking-wide text-slate-700">
          Resumo financeiro
        </h2>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <Box label="Investimento" value={brl(totals.spend)} />
          <Box label="Receita" value={brl(totals.conversionValue)} />
          <Box label="Custo de vendas" value={brl(totals.costOfSales)} />
          <Box label="Resultado" value={brl(kpis.resultado)} strong />
        </div>
        <div className="mt-3 grid grid-cols-3 gap-3">
          <Box label="ROAS" value={roasText(kpis.roas)} />
          <Box label="ROI" value={pct(kpis.roi)} />
          <Box label="Margem" value={pct(kpis.margem)} />
        </div>

        {/* Indicadores de mídia */}
        <h2 className="mb-2 mt-6 text-sm font-bold uppercase tracking-wide text-slate-700">
          Indicadores de mídia
        </h2>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <Box label="CTR" value={pct(kpis.ctr)} rating={ratings.ctr} />
          <Box label="CPM" value={brl(kpis.cpm)} rating={ratings.cpm} />
          <Box label="CPC" value={brl(kpis.cpc)} rating={ratings.cpc} />
          <Box label="CPA" value={brl(kpis.cpa)} rating={ratings.cpa} />
        </div>
        <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
          <Box label="Impressões" value={int(totals.impressions)} />
          <Box label="Cliques" value={int(totals.clicks)} />
          <Box label="Conversões" value={int(totals.conversions)} />
          <Box label="Ticket médio" value={brl(kpis.ticket)} />
        </div>

        {/* Orçamento */}
        <h2 className="mb-2 mt-6 text-sm font-bold uppercase tracking-wide text-slate-700">
          Orçamento
        </h2>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <Box label="Orçamento total" value={brl(budget.totalBudget)} />
          <Box label="Gasto" value={brl(totals.spend)} />
          <Box label="Restante" value={brl(remainingBudget)} />
          <Box label="% utilizado" value={pct(budgetUsedPct)} />
        </div>

        {/* Recortes */}
        <ReportTable title="Por plataforma" rows={data.byPlatform} />
        <ReportTable title="Por grupo de público" rows={data.byGroup} />
        <ReportTable title="Por tipo de campanha" rows={data.byType} />

        <p className="mt-8 border-t border-slate-200 pt-3 text-center text-[10px] text-slate-400">
          Relatório gerado pela plataforma LeadForge · {monthLabel(month)}/
          {year}
        </p>
      </div>
    </div>
  );
}
