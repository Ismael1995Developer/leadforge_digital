"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  ArrowDown,
  ArrowUp,
  Clock,
  FileText,
  Handshake,
  Percent,
  Target,
  Trophy,
  UserPlus,
  Users,
  Wallet,
  X,
  XCircle,
} from "lucide-react";
import { Kpi } from "../Dashboard";
import type {
  DashboardCommercialKpis,
  DashboardKpiComparison,
  DashboardRangePreset,
} from "@backend/lib/dashboard/kpis";

interface Option {
  id: string;
  name: string;
}

const RANGE_LABELS: Record<DashboardRangePreset, string> = {
  today: "Hoje",
  "7d": "Últimos 7 dias",
  "30d": "Últimos 30 dias",
  current_month: "Mês atual",
  previous_month: "Mês anterior",
  custom: "Personalizado",
};

const RANGE_PRESETS = Object.keys(RANGE_LABELS) as DashboardRangePreset[];

const brl = new Intl.NumberFormat("pt-BR", {
  style: "currency",
  currency: "BRL",
  maximumFractionDigits: 0,
});

const pct = new Intl.NumberFormat("pt-BR", {
  style: "percent",
  maximumFractionDigits: 0,
});

const selectCls =
  "rounded-lg border border-white/10 bg-navy-950/60 px-3 py-1.5 text-sm text-white focus:border-orange-400/60 focus:outline-none";

function TrendBadge({
  current,
  previous,
  goodWhenUp = true,
}: {
  current: number;
  previous: number;
  goodWhenUp?: boolean;
}) {
  if (previous === 0 && current === 0) {
    return (
      <span className="text-[11px] text-navy-100/40">
        sem dados no período anterior
      </span>
    );
  }
  if (previous === 0) {
    return (
      <span className="inline-flex items-center gap-0.5 text-[11px] font-medium text-emerald-400">
        <ArrowUp className="h-3 w-3" aria-hidden="true" />
        novo no período
      </span>
    );
  }
  const change = (current - previous) / previous;
  const changePct = Math.round(Math.abs(change) * 100);
  if (changePct === 0) {
    return (
      <span className="text-[11px] text-navy-100/40">
        estável vs. período anterior
      </span>
    );
  }
  const up = change > 0;
  const positive = goodWhenUp ? up : !up;
  return (
    <span
      className={`inline-flex items-center gap-0.5 text-[11px] font-medium ${
        positive ? "text-emerald-400" : "text-red-400"
      }`}
    >
      {up ? (
        <ArrowUp className="h-3 w-3" aria-hidden="true" />
      ) : (
        <ArrowDown className="h-3 w-3" aria-hidden="true" />
      )}
      {changePct}% vs. período anterior
    </span>
  );
}

function ComparisonCard({
  icon: Icon,
  label,
  value,
  comparison,
  accent,
  goodWhenUp = true,
}: {
  icon: React.ElementType;
  label: string;
  value: string;
  comparison: DashboardKpiComparison;
  accent: string;
  goodWhenUp?: boolean;
}) {
  return (
    <div className="rounded-xl border border-white/10 bg-white/5 p-4">
      <div className="mb-2 flex items-center justify-between">
        <span className="text-xs text-navy-100/50">{label}</span>
        <Icon className={`h-4 w-4 ${accent}`} aria-hidden="true" />
      </div>
      <p className="text-2xl font-bold text-white">{value}</p>
      <div className="mt-1">
        <TrendBadge
          current={comparison.current}
          previous={comparison.previous}
          goodWhenUp={goodWhenUp}
        />
      </div>
    </div>
  );
}

/**
 * Funil por contagem (etapas abertas) — cada barra leva pro CRM já filtrado
 * pela etapa (e pelos mesmos filtros de responsável/pipeline ativos aqui).
 * Não reaproveita <Distribution> (Dashboard.tsx) porque essa precisa de
 * linhas clicáveis (deep-link), o que exigiria mudar um componente
 * compartilhado só por causa deste caso.
 */
function FunnelChart({
  rows,
  buildHref,
}: {
  rows: { stage: string; label: string; count: number }[];
  buildHref: (stage: string) => string;
}) {
  const max = Math.max(1, ...rows.map((r) => r.count));
  return (
    <div className="rounded-2xl border border-white/10 bg-white/5 p-5">
      <h3 className="mb-4 text-sm font-semibold text-white">
        Funil por etapa (aberto agora)
      </h3>
      <div className="space-y-3">
        {rows.map((row) => (
          <Link
            key={row.stage}
            href={buildHref(row.stage)}
            className="group block"
          >
            <div className="mb-1 flex items-center justify-between text-xs">
              <span className="text-navy-100/60 group-hover:text-white">
                {row.label}
              </span>
              <span className="font-medium text-white">{row.count}</span>
            </div>
            <div className="h-1.5 overflow-hidden rounded-full bg-white/5">
              <div
                className="h-full rounded-full bg-gradient-to-r from-orange-500 to-orange-400 transition-all group-hover:brightness-125"
                style={{ width: `${(row.count / max) * 100}%` }}
              />
            </div>
          </Link>
        ))}
        {rows.every((r) => r.count === 0) && (
          <p className="py-2 text-center text-xs text-navy-100/30">
            Nenhum negócio em aberto.
          </p>
        )}
      </div>
    </div>
  );
}

/** Origem dos leads novos no período — clicar numa barra filtra tudo por ela. */
function OriginChart({
  rows,
  activeSource,
  onSelect,
}: {
  rows: { source: string; count: number }[];
  activeSource: string;
  onSelect: (source: string) => void;
}) {
  const max = Math.max(1, ...rows.map((r) => r.count));
  return (
    <div className="rounded-2xl border border-white/10 bg-white/5 p-5">
      <h3 className="mb-4 text-sm font-semibold text-white">
        Origem dos leads novos
      </h3>
      <div className="space-y-3">
        {rows.map((row) => (
          <button
            key={row.source}
            type="button"
            onClick={() => onSelect(row.source)}
            className="block w-full text-left"
          >
            <div className="mb-1 flex items-center justify-between text-xs">
              <span
                className={
                  activeSource === row.source
                    ? "font-medium text-white"
                    : "text-navy-100/60 hover:text-white"
                }
              >
                {row.source}
              </span>
              <span className="font-medium text-white">{row.count}</span>
            </div>
            <div className="h-1.5 overflow-hidden rounded-full bg-white/5">
              <div
                className={`h-full rounded-full transition-all ${
                  activeSource === row.source
                    ? "bg-gradient-to-r from-cyan-400 to-cyan-300"
                    : "bg-gradient-to-r from-cyan-500/60 to-cyan-400/60"
                }`}
                style={{ width: `${(row.count / max) * 100}%` }}
              />
            </div>
          </button>
        ))}
        {rows.length === 0 && (
          <p className="py-2 text-center text-xs text-navy-100/30">
            Nenhum lead novo no período.
          </p>
        )}
      </div>
    </div>
  );
}

export function ComercialDashboardKpis() {
  const [preset, setPreset] = useState<DashboardRangePreset>("current_month");
  const [customStart, setCustomStart] = useState("");
  const [customEnd, setCustomEnd] = useState("");
  const [assigneeId, setAssigneeId] = useState("");
  const [source, setSource] = useState("");
  const [pipelineId, setPipelineId] = useState("");
  const [team, setTeam] = useState<Option[]>([]);
  const [pipelines, setPipelines] = useState<Option[]>([]);
  const [kpis, setKpis] = useState<DashboardCommercialKpis | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    fetch("/api/painel/equipe")
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => {
        if (j?.team) setTeam(j.team);
      })
      .catch(() => {});
    fetch("/api/painel/crm/pipelines")
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => {
        if (j?.pipelines) setPipelines(j.pipelines);
      })
      .catch(() => {});
  }, []);

  const load = useCallback(async () => {
    if (preset === "custom" && (!customStart || !customEnd)) return;
    setLoading(true);
    try {
      const qs = new URLSearchParams({ preset });
      if (preset === "custom") {
        qs.set("start", customStart);
        qs.set("end", customEnd);
      }
      if (assigneeId) qs.set("assigneeId", assigneeId);
      if (source) qs.set("source", source);
      if (pipelineId) qs.set("pipelineId", pipelineId);
      const res = await fetch(`/api/painel/dashboard/comercial-kpis?${qs}`);
      if (res.ok) {
        const { kpis: k } = await res.json();
        setKpis(k);
      }
    } finally {
      setLoading(false);
    }
  }, [preset, customStart, customEnd, assigneeId, source, pipelineId]);

  useEffect(() => {
    load();
  }, [load]);

  const crmHref = (stage?: string) => {
    const qs = new URLSearchParams();
    if (stage) qs.set("stage", stage);
    if (pipelineId) qs.set("pipeline", pipelineId);
    if (assigneeId) qs.set("assignee", assigneeId);
    const query = qs.toString();
    return query ? `/dashboard/crm?${query}` : "/dashboard/crm";
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <select
          value={preset}
          onChange={(e) => setPreset(e.target.value as DashboardRangePreset)}
          className={selectCls}
        >
          {RANGE_PRESETS.map((p) => (
            <option key={p} value={p} className="bg-navy-950">
              {RANGE_LABELS[p]}
            </option>
          ))}
        </select>

        {preset === "custom" && (
          <>
            <input
              type="date"
              value={customStart}
              onChange={(e) => setCustomStart(e.target.value)}
              className={selectCls}
            />
            <span className="text-navy-100/40">até</span>
            <input
              type="date"
              value={customEnd}
              onChange={(e) => setCustomEnd(e.target.value)}
              className={selectCls}
            />
          </>
        )}

        {team.length > 0 && (
          <select
            value={assigneeId}
            onChange={(e) => setAssigneeId(e.target.value)}
            className={selectCls}
          >
            <option value="" className="bg-navy-950">
              Todos os responsáveis
            </option>
            {team.map((t) => (
              <option key={t.id} value={t.id} className="bg-navy-950">
                {t.name}
              </option>
            ))}
          </select>
        )}

        {pipelines.length > 1 && (
          <select
            value={pipelineId}
            onChange={(e) => setPipelineId(e.target.value)}
            className={selectCls}
          >
            <option value="" className="bg-navy-950">
              Todos os pipelines
            </option>
            {pipelines.map((p) => (
              <option key={p.id} value={p.id} className="bg-navy-950">
                {p.name}
              </option>
            ))}
          </select>
        )}

        {source && (
          <button
            type="button"
            onClick={() => setSource("")}
            className="inline-flex items-center gap-1 rounded-lg border border-cyan-400/30 bg-cyan-400/10 px-3 py-1.5 text-sm text-cyan-300"
          >
            Origem: {source}
            <X className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        )}
      </div>

      {loading || !kpis ? (
        <KpisSkeleton />
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
            <ComparisonCard
              icon={UserPlus}
              label="Novos leads"
              value={String(kpis.newLeads.current)}
              comparison={kpis.newLeads}
              accent="text-cyan-300"
            />
            <ComparisonCard
              icon={Trophy}
              label="Ganhos"
              value={String(kpis.won.current)}
              comparison={kpis.won}
              accent="text-emerald-300"
            />
            <ComparisonCard
              icon={XCircle}
              label="Perdidos"
              value={String(kpis.lost.current)}
              comparison={kpis.lost}
              accent="text-red-300"
              goodWhenUp={false}
            />
            <ComparisonCard
              icon={Percent}
              label="Taxa de conversão"
              value={pct.format(kpis.conversionRate.current)}
              comparison={{
                current: kpis.conversionRate.current * 100,
                previous: kpis.conversionRate.previous * 100,
              }}
              accent="text-orange-300"
            />
            <ComparisonCard
              icon={Wallet}
              label="Receita ganha"
              value={brl.format(kpis.revenueWon.current)}
              comparison={kpis.revenueWon}
              accent="text-orange-300"
            />
          </div>

          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
            <Link
              href={crmHref()}
              className="block transition-transform hover:scale-[1.02]"
            >
              <Kpi
                icon={Target}
                label="Oportunidades em aberto"
                value={kpis.opportunities}
                accent="text-cyan-300"
              />
            </Link>
            <Link
              href={crmHref("CONTACTED")}
              className="block transition-transform hover:scale-[1.02]"
            >
              <Kpi
                icon={Users}
                label="Em atendimento"
                value={kpis.inProgress}
                accent="text-cyan-300"
              />
            </Link>
            <Link
              href={crmHref("PROPOSAL_SENT")}
              className="block transition-transform hover:scale-[1.02]"
            >
              <Kpi
                icon={FileText}
                label="Propostas enviadas"
                value={kpis.proposalsSent}
                accent="text-orange-300"
              />
            </Link>
            <Link
              href={crmHref("NEGOTIATION")}
              className="block transition-transform hover:scale-[1.02]"
            >
              <Kpi
                icon={Handshake}
                label="Negociações"
                value={kpis.negotiations}
                accent="text-orange-300"
              />
            </Link>
            <Kpi
              icon={Clock}
              label="Follow-ups pendentes"
              value={kpis.pendingFollowUps}
              accent="text-red-300"
            />
          </div>

          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <FunnelChart
              rows={kpis.funnel}
              buildHref={(stage) => crmHref(stage)}
            />
            <OriginChart
              rows={kpis.byOrigin}
              activeSource={source}
              onSelect={(s) => setSource((prev) => (prev === s ? "" : s))}
            />
          </div>
        </>
      )}
    </div>
  );
}

/** Mesmo formato dos indicadores (2 linhas de 5 e 2 painéis): a tela não pula. */
function KpisSkeleton() {
  const tile = "animate-pulse rounded-xl border border-white/10 bg-white/5";
  return (
    <div
      className="space-y-4"
      aria-busy="true"
      aria-label="Carregando indicadores"
    >
      {["h-[7.4rem]", "h-[5.6rem]"].map((h) => (
        <div
          key={h}
          className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5"
        >
          {[0, 1, 2, 3, 4].map((i) => (
            <div key={i} className={`${tile} ${h}`} />
          ))}
        </div>
      ))}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        {[0, 1].map((i) => (
          <div key={i} className={`${tile} h-64 rounded-2xl`} />
        ))}
      </div>
    </div>
  );
}
