"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import {
  Globe,
  Users,
  MousePointerClick,
  Timer,
  TrendingDown,
  FileText,
  Link2,
  Smartphone,
  Chrome,
  MapPin,
  Zap,
  Settings2,
  WifiOff,
} from "lucide-react";

interface AnalyticsSummary {
  visitors: number;
  visits: number;
  pageviews: number;
  bounceRate: number | null;
  avgVisitDurationSeconds: number | null;
  pagesPerVisit: number | null;
}

interface MetricRow {
  label: string;
  value: number;
}

interface EventCount {
  eventName: string;
  count: number;
}

interface AnalyticsDashboardDTO {
  configured: boolean;
  connected: boolean;
  available: boolean;
  domain: string | null;
  summary: AnalyticsSummary | null;
  series: { date: string; pageviews: number; visitors: number }[];
  topPages: MetricRow[];
  referrers: MetricRow[];
  utmSources: MetricRow[];
  devices: MetricRow[];
  browsers: MetricRow[];
  operatingSystems: MetricRow[];
  countries: MetricRow[];
  events: EventCount[];
  unavailableReason: string | null;
  commercialAccess: "ACTIVE" | "LEGACY" | "NONE";
  connectionStatus:
    | "NOT_CONFIGURED"
    | "CONFIGURED"
    | "CONNECTED"
    | "AUTH_ERROR"
    | "FORBIDDEN"
    | "NOT_FOUND"
    | "UNAVAILABLE";
}

interface Props {
  clientId: string;
  year: number;
  month: number;
  refreshKey: number;
}

function monthRange(
  year: number,
  month: number,
): { startDate: string; endDate: string } {
  const pad = (n: number) => String(n).padStart(2, "0");
  const lastDay = new Date(year, month, 0).getDate();
  return {
    startDate: `${year}-${pad(month)}-01`,
    endDate: `${year}-${pad(month)}-${pad(lastDay)}`,
  };
}

function formatDuration(seconds: number | null): string {
  if (seconds === null) return "—";
  const m = Math.floor(seconds / 60);
  const s = Math.round(seconds % 60);
  return `${m}m ${s}s`;
}

function formatPercent(value: number | null): string {
  if (value === null) return "—";
  return `${value.toFixed(1)}%`;
}

function MetricList({
  rows,
  emptyLabel,
}: {
  rows: MetricRow[];
  emptyLabel: string;
}) {
  if (rows.length === 0) {
    return <p className="text-[12px] text-navy-100/30">{emptyLabel}</p>;
  }
  const max = Math.max(...rows.map((r) => r.value), 1);
  return (
    <div className="space-y-1.5">
      {rows.slice(0, 8).map((r) => (
        <div key={r.label} className="text-[12px]">
          <div className="mb-0.5 flex items-center justify-between gap-2">
            <span className="truncate text-navy-100/70">
              {r.label || "(direto)"}
            </span>
            <span className="shrink-0 font-medium text-white">{r.value}</span>
          </div>
          <div className="h-1 overflow-hidden rounded-full bg-white/5">
            <div
              className="h-full rounded-full bg-gradient-to-r from-orange-500 to-orange-400"
              style={{ width: `${(r.value / max) * 100}%` }}
            />
          </div>
        </div>
      ))}
    </div>
  );
}

function SummaryCard({
  icon: Icon,
  label,
  value,
}: {
  icon: React.ElementType;
  label: string;
  value: string;
}) {
  return (
    <div className="rounded-xl border border-white/10 bg-white/5 p-4">
      <div className="mb-1 flex items-center gap-2 text-navy-100/50">
        <Icon className="h-3.5 w-3.5" />
        <span className="text-[11px] font-medium uppercase tracking-wide">
          {label}
        </span>
      </div>
      <p className="text-xl font-bold text-white">{value}</p>
    </div>
  );
}

export function AnalyticsView({ clientId, year, month, refreshKey }: Props) {
  const [data, setData] = useState<AnalyticsDashboardDTO | null>(null);
  const [loading, setLoading] = useState(true);
  const firstLoad = useRef(true);

  const load = useCallback(() => {
    if (firstLoad.current) {
      setLoading(true);
      firstLoad.current = false;
    }
    const { startDate, endDate } = monthRange(year, month);
    const params = new URLSearchParams({ clientId, startDate, endDate });
    fetch(`/api/painel/campanhas/analytics?${params}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => setData(j?.dashboard ?? null))
      .finally(() => setLoading(false));
  }, [clientId, year, month]);

  useEffect(() => {
    load();
  }, [load, refreshKey]);

  if (loading) {
    return <p className="text-sm text-navy-100/40">Carregando analytics…</p>;
  }
  if (!data) {
    return (
      <p className="text-sm text-navy-100/40">Não foi possível carregar.</p>
    );
  }

  if (!data.configured) {
    return (
      <div className="rounded-2xl border border-dashed border-white/10 bg-white/[0.02] p-8 text-center">
        <Globe className="mx-auto mb-3 h-8 w-8 text-navy-100/30" />
        <h3 className="mb-1 font-semibold text-white">
          {data.commercialAccess === "ACTIVE"
            ? "Analytics contratado; falta conectar o site"
            : "Site ainda não conectado ao Umami"}
        </h3>
        <p className="mx-auto mb-4 max-w-md text-sm text-navy-100/50">
          Vincule o id do site deste cliente no Umami Analytics na aba
          Integrações do cliente para ver visitantes, páginas, origem de tráfego
          e eventos aqui.
        </p>
        <Link
          href={`/dashboard/clientes/${clientId}`}
          className="inline-flex items-center gap-2 rounded-lg bg-gradient-to-r from-orange-500 to-orange-400 px-4 py-2 text-sm font-medium text-white shadow"
        >
          <Settings2 className="h-4 w-4" />
          Abrir integrações do cliente
        </Link>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {data.domain && (
        <p className="inline-flex items-center gap-2 text-[12px] text-navy-100/40">
          <Globe className="h-3.5 w-3.5" />
          {data.domain}
        </p>
      )}

      {data.commercialAccess === "ACTIVE" && (
        <p className="w-fit rounded-full bg-emerald-500/10 px-3 py-1 text-[11px] font-medium text-emerald-300">
          Recurso contratado
        </p>
      )}

      {!data.available && (
        <div className="flex items-center gap-3 rounded-xl border border-amber-500/25 bg-amber-500/10 p-4 text-sm text-amber-200">
          <WifiOff className="h-5 w-5 shrink-0" />
          <span>
            Não foi possível consultar o Umami agora
            {data.unavailableReason ? `: ${data.unavailableReason}` : "."} Os
            demais módulos do painel continuam funcionando normalmente.
          </span>
        </div>
      )}

      {data.summary && (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
          <SummaryCard
            icon={Users}
            label="Visitantes"
            value={String(data.summary.visitors)}
          />
          <SummaryCard
            icon={MousePointerClick}
            label="Visitas"
            value={String(data.summary.visits)}
          />
          <SummaryCard
            icon={FileText}
            label="Pageviews"
            value={String(data.summary.pageviews)}
          />
          <SummaryCard
            icon={TrendingDown}
            label="Rejeição"
            value={formatPercent(data.summary.bounceRate)}
          />
          <SummaryCard
            icon={Timer}
            label="Duração média"
            value={formatDuration(data.summary.avgVisitDurationSeconds)}
          />
          <SummaryCard
            icon={FileText}
            label="Páginas/visita"
            value={
              data.summary.pagesPerVisit !== null
                ? data.summary.pagesPerVisit.toFixed(1)
                : "—"
            }
          />
        </div>
      )}

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <div className="rounded-2xl border border-white/10 bg-white/5 p-4">
          <h4 className="mb-3 inline-flex items-center gap-2 text-sm font-semibold text-white">
            <FileText className="h-4 w-4 text-cyan-300" />
            Páginas mais vistas
          </h4>
          <MetricList rows={data.topPages} emptyLabel="Sem dados no período." />
        </div>
        <div className="rounded-2xl border border-white/10 bg-white/5 p-4">
          <h4 className="mb-3 inline-flex items-center gap-2 text-sm font-semibold text-white">
            <Link2 className="h-4 w-4 text-cyan-300" />
            Origem do tráfego
          </h4>
          <MetricList
            rows={data.referrers}
            emptyLabel="Sem dados no período."
          />
        </div>
        <div className="rounded-2xl border border-white/10 bg-white/5 p-4">
          <h4 className="mb-3 inline-flex items-center gap-2 text-sm font-semibold text-white">
            <Zap className="h-4 w-4 text-cyan-300" />
            Campanhas (UTM source)
          </h4>
          <MetricList
            rows={data.utmSources}
            emptyLabel="Sem dados no período."
          />
        </div>
        <div className="rounded-2xl border border-white/10 bg-white/5 p-4">
          <h4 className="mb-3 inline-flex items-center gap-2 text-sm font-semibold text-white">
            <Smartphone className="h-4 w-4 text-cyan-300" />
            Dispositivos
          </h4>
          <MetricList rows={data.devices} emptyLabel="Sem dados no período." />
        </div>
        <div className="rounded-2xl border border-white/10 bg-white/5 p-4">
          <h4 className="mb-3 inline-flex items-center gap-2 text-sm font-semibold text-white">
            <Chrome className="h-4 w-4 text-cyan-300" />
            Navegadores / SO
          </h4>
          <MetricList
            rows={[...data.browsers, ...data.operatingSystems]}
            emptyLabel="Sem dados no período."
          />
        </div>
        <div className="rounded-2xl border border-white/10 bg-white/5 p-4">
          <h4 className="mb-3 inline-flex items-center gap-2 text-sm font-semibold text-white">
            <MapPin className="h-4 w-4 text-cyan-300" />
            Países
          </h4>
          <MetricList
            rows={data.countries}
            emptyLabel="Sem dados no período."
          />
        </div>
      </div>

      <div className="rounded-2xl border border-white/10 bg-white/5 p-4">
        <h4 className="mb-3 text-sm font-semibold text-white">Eventos</h4>
        <MetricList
          rows={data.events.map((e) => ({
            label: e.eventName,
            value: e.count,
          }))}
          emptyLabel="Nenhum evento customizado registrado no período."
        />
      </div>
    </div>
  );
}
