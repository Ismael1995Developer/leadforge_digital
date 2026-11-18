"use client";

import { useEffect, useState } from "react";
import {
  LayoutDashboard,
  TrendingUp,
  TrendingDown,
  PiggyBank,
  LineChart,
  Wallet,
} from "lucide-react";
import { Kpi, Distribution } from "@frontend/components/panel/Dashboard";
import type { PersonalFinanceDashboard } from "@backend/lib/financeiro/dashboard";
import { brl, MONTH_OPTIONS } from "@backend/lib/financeiro/format";
import { PanelPage } from "@frontend/components/panel/PanelPage";
import type { SpaceConfig } from "@backend/lib/spaces/config";
import { PanelSkeleton } from "@frontend/components/panel/shared/PanelSkeleton";

const nowUTC = new Date();
const CURRENT_MONTH = String(nowUTC.getMonth() + 1).padStart(2, "0");
const CURRENT_YEAR = String(nowUTC.getFullYear());

export function FinanceDashboard({
  space,
  embedded = false,
}: {
  space: SpaceConfig;
  /** Sem cabeçalho/padding de página próprio — usado dentro do Dashboard
   *  unificado, que já controla título de seção e espaçamento. */
  embedded?: boolean;
}) {
  const [data, setData] = useState<PersonalFinanceDashboard | null>(null);
  const [loading, setLoading] = useState(true);
  const [monthFilter, setMonthFilter] = useState(CURRENT_MONTH);
  const [yearFilter, setYearFilter] = useState(CURRENT_YEAR);

  useEffect(() => {
    const params = new URLSearchParams();
    if (monthFilter) params.set("month", monthFilter);
    params.set("year", yearFilter);
    fetch(`/api/painel/dashboard/financeiro?${params.toString()}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => setData(j))
      .finally(() => setLoading(false));
  }, [monthFilter, yearFilter]);

  const availableYears = data?.availableYears ?? [CURRENT_YEAR];

  const body = (
    <>
      {data?.partial && (
        <p className="mb-3 rounded-lg border border-amber-400/30 bg-amber-400/10 px-4 py-2 text-xs text-amber-200/90">
          Salários e distribuição de lucro não entram nestes números — os totais
          e o ranking de categorias são parciais.
        </p>
      )}

      {/* KPIs */}
      <div
        className={`mb-4 grid grid-cols-2 gap-3 ${
          data?.saldoCaixa != null ? "lg:grid-cols-5" : "lg:grid-cols-4"
        }`}
      >
        <Kpi
          icon={TrendingUp}
          label="Receita do mês"
          value={loading ? "—" : brl.format(data?.receitaMes ?? 0)}
          accent="text-cyan-300"
        />
        <Kpi
          icon={TrendingDown}
          label="Despesa do mês"
          value={loading ? "—" : brl.format(data?.despesaMes ?? 0)}
          accent="text-orange-300"
        />
        <Kpi
          icon={PiggyBank}
          label="Fundo de reserva"
          value={loading ? "—" : brl.format(data?.saldoFundoReserva ?? 0)}
          accent="text-emerald-300"
        />
        <Kpi
          icon={LineChart}
          label="Investimentos"
          value={loading ? "—" : brl.format(data?.saldoInvestimentos ?? 0)}
          accent="text-violet-300"
        />
        {/* Sem permissão de ver remuneração o saldo vem nulo: o cartão some
            em vez de mostrar um zero falso. */}
        {data?.saldoCaixa != null && (
          <Kpi
            icon={Wallet}
            label="Saldo de caixa"
            value={brl.format(data.saldoCaixa)}
            accent={data.saldoCaixa >= 0 ? "text-emerald-300" : "text-red-300"}
          />
        )}
      </div>

      <div className="mb-6 grid grid-cols-2 gap-3 lg:grid-cols-2">
        <div className="rounded-xl border border-white/10 bg-white/5 px-4 py-3">
          <p className="text-xl font-bold text-cyan-300">
            {loading ? "—" : brl.format(data?.receitaAno ?? 0)}
          </p>
          <p className="text-xs text-navy-100/50">Receita do ano</p>
        </div>
        <div className="rounded-xl border border-white/10 bg-white/5 px-4 py-3">
          <p className="text-xl font-bold text-orange-300">
            {loading ? "—" : brl.format(data?.despesaAno ?? 0)}
          </p>
          <p className="text-xs text-navy-100/50">Despesa do ano</p>
        </div>
      </div>

      <div className="mb-4 flex flex-wrap items-center justify-end gap-2">
        <select
          value={monthFilter}
          onChange={(e) => setMonthFilter(e.target.value)}
          className="rounded-lg border border-white/10 bg-navy-950/60 px-3 py-1.5 text-sm text-white focus:border-orange-400/60 focus:outline-none"
        >
          <option value="" className="bg-navy-950">
            Ano inteiro
          </option>
          {MONTH_OPTIONS.map((label, idx) => (
            <option
              key={label}
              value={String(idx + 1).padStart(2, "0")}
              className="bg-navy-950"
            >
              {label}
            </option>
          ))}
        </select>
        <select
          value={yearFilter}
          onChange={(e) => setYearFilter(e.target.value)}
          className="rounded-lg border border-white/10 bg-navy-950/60 px-3 py-1.5 text-sm text-white focus:border-orange-400/60 focus:outline-none"
        >
          {availableYears.map((y) => (
            <option key={y} value={y} className="bg-navy-950">
              {y}
            </option>
          ))}
        </select>
      </div>

      {loading ? (
        <PanelSkeleton variant="cards" label="Carregando métricas" />
      ) : (data?.gastosPorCategoria.length ?? 0) === 0 ? (
        <div className="rounded-2xl border border-white/10 bg-white/5 p-8 text-center">
          <p className="text-sm text-navy-100/50">
            Nenhum gasto categorizado em {data?.periodoLabel} ainda.
          </p>
        </div>
      ) : (
        <Distribution
          title={`Top gastos por categoria — ${data?.periodoLabel}`}
          rows={(data?.gastosPorCategoria ?? []).map((g) => ({
            label: g.category,
            value: g.total,
            display: brl.format(g.total),
          }))}
        />
      )}
    </>
  );

  if (embedded) return body;

  return (
    <PanelPage>
      <div className="mb-6 flex items-center gap-3">
        <LayoutDashboard className={`h-6 w-6 ${space.accent.text}`} />
        <h1 className="text-2xl font-bold text-white">Dashboard</h1>
      </div>
      {body}
    </PanelPage>
  );
}
