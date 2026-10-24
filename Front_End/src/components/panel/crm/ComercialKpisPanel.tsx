"use client";

import { useCallback, useEffect, useState } from "react";
import {
  TrendingUp,
  Trophy,
  Target,
  Percent,
  Wallet,
  Loader2,
  ChevronLeft,
  ChevronRight,
} from "lucide-react";
import DashboardCharts from "@frontend/components/panel/DashboardCharts";
import type { ComercialKpis } from "@backend/lib/comercial/kpis";
import type { SpaceConfig } from "@backend/lib/spaces/config";

interface TeamOption {
  id: string;
  name: string;
}

const brl = new Intl.NumberFormat("pt-BR", {
  style: "currency",
  currency: "BRL",
  maximumFractionDigits: 0,
});

const pct = new Intl.NumberFormat("pt-BR", {
  style: "percent",
  maximumFractionDigits: 0,
});

const STAGE_FALLBACK_COLOR = "#64748b";

function shiftPeriod(period: string, months: number): string {
  const [y, m] = period.split("-").map(Number);
  const d = new Date(Date.UTC(y, m - 1 + months, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}

function periodLabel(period: string): string {
  const [y, m] = period.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString("pt-BR", {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });
}

function currentPeriod(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
}

function KpiCard({
  icon: Icon,
  label,
  value,
  hint,
}: {
  icon: React.ElementType;
  label: string;
  value: string;
  hint?: string;
}) {
  return (
    <div className="rounded-2xl border border-white/10 bg-white/5 p-4">
      <div className="mb-2 flex items-center gap-2 text-navy-100/50">
        <Icon className="h-4 w-4" />
        <span className="text-xs font-medium uppercase tracking-wide">
          {label}
        </span>
      </div>
      <p className="text-2xl font-bold text-white">{value}</p>
      {hint && <p className="mt-1 text-xs text-navy-100/40">{hint}</p>}
    </div>
  );
}

function GoalBar({
  label,
  progress,
  detail,
}: {
  label: string;
  progress: number;
  detail: string;
}) {
  const width = Math.min(100, Math.max(0, progress * 100));
  return (
    <div>
      <div className="mb-1 flex items-center justify-between text-xs">
        <span className="text-navy-100/60">{label}</span>
        <span className="font-medium text-white">{detail}</span>
      </div>
      <div className="h-2 w-full overflow-hidden rounded-full bg-white/10">
        <div
          className={`h-full rounded-full ${
            progress >= 1 ? "bg-emerald-400" : "bg-orange-400"
          }`}
          style={{ width: `${width}%` }}
        />
      </div>
    </div>
  );
}

export function ComercialKpisPanel({ space }: { space: SpaceConfig }) {
  const [period, setPeriod] = useState(currentPeriod());
  const [team, setTeam] = useState<TeamOption[]>([]);
  const [assigneeId, setAssigneeId] = useState("");
  const [kpis, setKpis] = useState<ComercialKpis | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    fetch("/api/painel/equipe")
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => {
        if (j?.team) setTeam(j.team);
      })
      .catch(() => {});
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams({ period });
      if (assigneeId) qs.set("assigneeId", assigneeId);
      const res = await fetch(`/api/painel/crm/kpis?${qs}`);
      if (res.ok) {
        const { kpis: k } = await res.json();
        setKpis(k);
      }
    } finally {
      setLoading(false);
    }
  }, [period, assigneeId]);

  useEffect(() => {
    load();
  }, [load]);

  return (
    <div className="flex-1 space-y-6 overflow-y-auto pb-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setPeriod((p) => shiftPeriod(p, -1))}
            aria-label="Mês anterior"
            className="rounded-lg border border-white/10 p-1.5 text-navy-100/60 transition-colors hover:bg-white/5 hover:text-white"
          >
            <ChevronLeft className="h-4 w-4" />
          </button>
          <span className="min-w-[10rem] text-center text-sm font-semibold capitalize text-white">
            {periodLabel(period)}
          </span>
          <button
            type="button"
            onClick={() => setPeriod((p) => shiftPeriod(p, 1))}
            aria-label="Próximo mês"
            className="rounded-lg border border-white/10 p-1.5 text-navy-100/60 transition-colors hover:bg-white/5 hover:text-white"
          >
            <ChevronRight className="h-4 w-4" />
          </button>
        </div>
        {team.length > 0 && (
          <select
            value={assigneeId}
            onChange={(e) => setAssigneeId(e.target.value)}
            className="rounded-lg border border-white/10 bg-navy-950/60 px-3 py-1.5 text-sm text-white focus:border-orange-400/60 focus:outline-none"
          >
            <option value="" className="bg-navy-950">
              Todos os vendedores
            </option>
            {team.map((t) => (
              <option key={t.id} value={t.id} className="bg-navy-950">
                {t.name}
              </option>
            ))}
          </select>
        )}
      </div>

      {loading || !kpis ? (
        <div className="flex items-center gap-2 text-sm text-navy-100/40">
          <Loader2 className="h-4 w-4 animate-spin" />
          Carregando indicadores...
        </div>
      ) : (
        <>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-5">
            <KpiCard
              icon={TrendingUp}
              label="Receita ganha"
              value={brl.format(kpis.revenueWon)}
            />
            <KpiCard
              icon={Trophy}
              label="Negócios ganhos"
              value={String(kpis.dealsWon)}
              hint={`${kpis.dealsLost} perdido(s)`}
            />
            <KpiCard
              icon={Percent}
              label="Taxa de conversão"
              value={pct.format(kpis.winRate)}
            />
            <KpiCard
              icon={Wallet}
              label="Ticket médio"
              value={brl.format(kpis.avgTicket)}
            />
            <KpiCard
              icon={Target}
              label="Em aberto no funil"
              value={brl.format(kpis.pipelineValue)}
            />
          </div>

          {kpis.goal && (
            <div
              className={`space-y-3 rounded-2xl border border-white/10 bg-gradient-to-r ${space.accent.badge}/10 p-4`}
            >
              <p className="text-xs font-semibold uppercase tracking-wide text-navy-100/60">
                Meta do período
              </p>
              {kpis.goal.targetRevenue != null &&
                kpis.goal.progressRevenue != null && (
                  <GoalBar
                    label="Receita"
                    progress={kpis.goal.progressRevenue}
                    detail={`${brl.format(kpis.revenueWon)} de ${brl.format(kpis.goal.targetRevenue)} (${pct.format(kpis.goal.progressRevenue)})`}
                  />
                )}
              {kpis.goal.targetDeals != null &&
                kpis.goal.progressDeals != null && (
                  <GoalBar
                    label="Negócios ganhos"
                    progress={kpis.goal.progressDeals}
                    detail={`${kpis.dealsWon} de ${kpis.goal.targetDeals} (${pct.format(kpis.goal.progressDeals)})`}
                  />
                )}
            </div>
          )}

          {kpis.pipelineByStage.length > 0 && (
            <DashboardCharts
              sections={[
                {
                  title: "Valor em aberto por etapa",
                  rows: kpis.pipelineByStage.map((s) => ({
                    label: s.stageName,
                    value: s.value,
                    color: s.color ?? STAGE_FALLBACK_COLOR,
                  })),
                },
              ]}
            />
          )}

          {kpis.byAssignee.length > 0 && (
            <div className="rounded-2xl border border-white/10 bg-white/5 p-4">
              <p className="mb-3 text-xs font-semibold uppercase tracking-wide text-navy-100/60">
                Ranking por vendedor
              </p>
              <ul className="space-y-2">
                {kpis.byAssignee.map((a, i) => (
                  <li
                    key={a.assigneeId ?? "sem-responsavel"}
                    className="flex items-center justify-between rounded-xl bg-white/[0.03] px-3 py-2"
                  >
                    <span className="flex items-center gap-2 text-sm text-white">
                      <span className="text-xs text-navy-100/40">#{i + 1}</span>
                      {a.assigneeName}
                    </span>
                    <span className="text-sm text-navy-100/70">
                      {brl.format(a.revenueWon)}{" "}
                      <span className="text-navy-100/40">
                        ({a.dealsWon} negócio{a.dealsWon === 1 ? "" : "s"})
                      </span>
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {kpis.dealsWon === 0 &&
            kpis.dealsLost === 0 &&
            kpis.pipelineByStage.length === 0 && (
              <p className="py-8 text-center text-sm text-navy-100/30">
                Nenhum negócio neste período.
              </p>
            )}
        </>
      )}
    </div>
  );
}
