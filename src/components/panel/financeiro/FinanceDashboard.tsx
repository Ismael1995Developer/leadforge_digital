"use client";

import { useEffect, useState } from "react";
import {
  LayoutDashboard,
  TrendingUp,
  TrendingDown,
  PiggyBank,
  LineChart,
} from "lucide-react";
import { Kpi, Distribution } from "@/components/panel/Dashboard";
import type {
  ExpenseRankItem,
  PersonalFinanceDashboard,
} from "@/lib/financeiro/dashboard";
import type { SpaceConfig } from "@/lib/spaces/config";

const brl = new Intl.NumberFormat("pt-BR", {
  style: "currency",
  currency: "BRL",
});

const fmtDate = (iso: string) =>
  new Intl.DateTimeFormat("pt-BR", {
    day: "2-digit",
    month: "2-digit",
    timeZone: "UTC",
  }).format(new Date(iso));

function ExpenseRankList({
  title,
  items,
}: {
  title: string;
  items: ExpenseRankItem[];
}) {
  return (
    <div className="rounded-xl border border-white/10 bg-white/5 p-4">
      <h2 className="mb-3 text-sm font-semibold text-white">{title}</h2>
      {items.length === 0 ? (
        <p className="text-sm text-navy-100/40">Nenhum gasto no período.</p>
      ) : (
        <ol className="space-y-2">
          {items.map((item, index) => (
            <li
              key={item.id}
              className="flex items-center justify-between gap-3 rounded-lg bg-white/[0.03] px-3 py-2"
            >
              <div className="min-w-0">
                <p className="truncate text-sm font-medium text-white">
                  {index + 1}. {item.description}
                </p>
                <p className="truncate text-xs text-navy-100/40">
                  {item.category ?? "Sem categoria"} • {fmtDate(item.dueDate)}
                </p>
              </div>
              <span className="shrink-0 text-sm font-semibold text-orange-200">
                {brl.format(item.amount)}
              </span>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}

export function FinanceDashboard({ space }: { space: SpaceConfig }) {
  const [data, setData] = useState<PersonalFinanceDashboard | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    fetch("/api/painel/dashboard/financeiro")
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => setData(j))
      .finally(() => setLoading(false));
  }, []);

  return (
    <div className="p-4 sm:p-6 lg:p-8">
      <div className="mb-6 flex items-center gap-3">
        <LayoutDashboard className={`h-6 w-6 ${space.accent.text}`} />
        <h1 className="text-2xl font-bold text-white">Dashboard</h1>
      </div>

      {/* KPIs */}
      <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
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

      {loading ? (
        <p className="text-sm text-navy-100/40">Carregando métricas...</p>
      ) : (data?.gastosPorCategoria.length ?? 0) === 0 ? (
        <div className="rounded-2xl border border-white/10 bg-white/5 p-8 text-center">
          <p className="text-sm text-navy-100/50">
            Nenhum gasto categorizado este mês ainda.
          </p>
        </div>
      ) : (
        <Distribution
          title="Gastos por categoria (este mês)"
          rows={(data?.gastosPorCategoria ?? []).map((g) => ({
            label: g.category,
            value: g.total,
            display: brl.format(g.total),
          }))}
        />
      )}

      {!loading && (
        <div className="mt-6 grid grid-cols-1 gap-4 lg:grid-cols-2">
          <ExpenseRankList
            title="Top 10 maiores gastos do mês"
            items={data?.maioresGastosMes ?? []}
          />
          <ExpenseRankList
            title="Top 10 maiores gastos do ano"
            items={data?.maioresGastosAno ?? []}
          />
        </div>
      )}
    </div>
  );
}
