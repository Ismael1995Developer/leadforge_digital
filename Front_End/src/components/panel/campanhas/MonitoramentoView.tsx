"use client";

import { useCallback, useEffect, useState, useRef } from "react";
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  XCircle,
  Wifi,
  WifiOff,
  Clock,
  RefreshCw,
} from "lucide-react";

interface IntegrationHealth {
  platform: string;
  platformLabel: string;
  status: string;
  lastSyncAt: string | null;
  lastError: string | null;
  hoursSinceSync: number | null;
  healthy: boolean;
}

interface CampaignAlert {
  campaignId: string;
  campaignName: string;
  platform: string;
  severity: "critical" | "warning" | "info";
  reason: string;
  lastEntryDate: string | null;
  daysSilent: number;
}

type OverallHealth = "healthy" | "warning" | "critical";

interface MonitoringDTO {
  clientId: string;
  overall: OverallHealth;
  integrations: IntegrationHealth[];
  alerts: CampaignAlert[];
  staleDaysThreshold: number;
  checkedAt: string;
}

interface Props {
  clientId: string;
  refreshKey: number;
}

const STATUS_LABELS: Record<string, string> = {
  PENDING: "Pendente",
  CONNECTED: "Conectada",
  ERROR: "Erro",
  DISABLED: "Desativada",
};

const OVERALL_CONFIG: Record<
  OverallHealth,
  { icon: typeof CheckCircle2; label: string; color: string; bg: string }
> = {
  healthy: {
    icon: CheckCircle2,
    label: "Tudo saudável",
    color: "text-emerald-300",
    bg: "border-emerald-500/25 bg-emerald-500/10",
  },
  warning: {
    icon: AlertTriangle,
    label: "Atenção necessária",
    color: "text-amber-300",
    bg: "border-amber-500/25 bg-amber-500/10",
  },
  critical: {
    icon: XCircle,
    label: "Problemas detectados",
    color: "text-red-300",
    bg: "border-red-500/25 bg-red-500/10",
  },
};

function formatSyncAge(hours: number | null): string {
  if (hours === null) return "Nunca sincronizou";
  if (hours < 1) return "Agora mesmo";
  if (hours < 24) return `${hours}h atrás`;
  const days = Math.floor(hours / 24);
  return `${days}d atrás`;
}

function formatDateTime(iso: string | null): string {
  if (!iso) return "—";
  return new Date(iso).toLocaleString("pt-BR", {
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function MonitoramentoView({ clientId, refreshKey }: Props) {
  const [data, setData] = useState<MonitoringDTO | null>(null);
  const [loading, setLoading] = useState(true);
  const firstLoad = useRef(true);

  const load = useCallback(() => {
    if (firstLoad.current) {
      setLoading(true);
      firstLoad.current = false;
    }
    fetch(`/api/painel/campanhas/monitoramento?clientId=${clientId}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => setData(j?.health ?? null))
      .finally(() => setLoading(false));
  }, [clientId]);

  useEffect(() => {
    load();
  }, [load, refreshKey]);

  if (loading) {
    return <p className="text-sm text-navy-100/40">Verificando saúde…</p>;
  }
  if (!data) {
    return (
      <p className="text-sm text-navy-100/40">Não foi possível carregar.</p>
    );
  }

  const cfg = OVERALL_CONFIG[data.overall];
  const OverallIcon = cfg.icon;

  return (
    <div className="space-y-6">
      {/* Status geral */}
      <div
        className={`flex items-center gap-4 rounded-2xl border p-5 ${cfg.bg}`}
      >
        <OverallIcon className={`h-8 w-8 ${cfg.color}`} />
        <div>
          <h2 className={`text-lg font-bold ${cfg.color}`}>{cfg.label}</h2>
          <p className="text-sm text-navy-100/50">
            Verificado em {formatDateTime(data.checkedAt)} · Limiar de
            inatividade: {data.staleDaysThreshold} dias
          </p>
        </div>
        <button
          type="button"
          onClick={load}
          className="ml-auto rounded-lg p-2 text-navy-100/50 transition-colors hover:bg-white/5 hover:text-white"
          title="Atualizar"
        >
          <RefreshCw className="h-4 w-4" />
        </button>
      </div>

      {/* Integrações */}
      <div className="rounded-2xl border border-white/10 bg-white/5 p-5">
        <h3 className="mb-4 inline-flex items-center gap-2 font-semibold text-white">
          <Wifi className="h-4 w-4 text-cyan-300" />
          Saúde das integrações
        </h3>
        {data.integrations.length === 0 ? (
          <p className="text-sm text-navy-100/40">
            Nenhuma integração configurada neste cliente.
          </p>
        ) : (
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {data.integrations.map((i) => (
              <div
                key={i.platform}
                className={`rounded-xl border p-4 ${
                  i.healthy
                    ? "border-emerald-500/20 bg-emerald-500/5"
                    : i.status === "ERROR"
                      ? "border-red-500/20 bg-red-500/5"
                      : i.status === "DISABLED"
                        ? "border-white/5 bg-white/[0.02]"
                        : "border-amber-500/20 bg-amber-500/5"
                }`}
              >
                <div className="flex items-center justify-between">
                  <span className="text-sm font-medium text-white">
                    {i.platformLabel}
                  </span>
                  {i.healthy ? (
                    <CheckCircle2 className="h-4 w-4 text-emerald-400" />
                  ) : i.status === "ERROR" ? (
                    <XCircle className="h-4 w-4 text-red-400" />
                  ) : (
                    <WifiOff className="h-4 w-4 text-amber-400" />
                  )}
                </div>
                <div className="mt-2 space-y-1 text-[11px] text-navy-100/50">
                  <p>
                    Status:{" "}
                    <span className="text-navy-100/70">
                      {STATUS_LABELS[i.status] ?? i.status}
                    </span>
                  </p>
                  <p className="inline-flex items-center gap-1">
                    <Clock className="h-3 w-3" />
                    {formatSyncAge(i.hoursSinceSync)}
                  </p>
                  {i.lastError && (
                    <p className="text-red-400">Erro: {i.lastError}</p>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Alertas de campanhas */}
      <div className="rounded-2xl border border-white/10 bg-white/5 p-5">
        <h3 className="mb-4 inline-flex items-center gap-2 font-semibold text-white">
          <Activity className="h-4 w-4 text-orange-300" />
          Campanhas sem dados recentes
        </h3>
        {data.alerts.length === 0 ? (
          <div className="flex items-center gap-3 rounded-xl border border-emerald-500/20 bg-emerald-500/5 p-4">
            <CheckCircle2 className="h-5 w-5 text-emerald-400" />
            <p className="text-sm text-emerald-300">
              Todas as campanhas ativas estão recebendo métricas normalmente.
            </p>
          </div>
        ) : (
          <div className="space-y-2">
            {data.alerts.map((a) => (
              <div
                key={a.campaignId}
                className={`flex items-start gap-3 rounded-xl border p-4 ${
                  a.severity === "critical"
                    ? "border-red-500/20 bg-red-500/5"
                    : "border-amber-500/20 bg-amber-500/5"
                }`}
              >
                {a.severity === "critical" ? (
                  <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-400" />
                ) : (
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
                )}
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-medium text-white">
                    {a.campaignName}
                    <span className="ml-2 text-[11px] font-normal text-navy-100/40">
                      {a.platform}
                    </span>
                  </p>
                  <p className="mt-0.5 text-[12px] text-navy-100/60">
                    {a.reason}
                  </p>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Dica de configuração */}
      <div className="rounded-xl border border-dashed border-white/10 p-4 text-[12px] text-navy-100/40">
        <p className="font-medium text-navy-100/60">Como funciona:</p>
        <ul className="mt-1 list-inside list-disc space-y-0.5">
          <li>
            O N8N executa periodicamente (cron) a busca de métricas na
            Meta/Google e envia para o OS via webhook <code>ad.metrics</code>.
          </li>
          <li>
            Campanhas ativas sem dados há mais de {data.staleDaysThreshold} dias
            geram alerta automaticamente.
          </li>
          <li>
            Integrações que não recebem dados há mais de 48h são marcadas como
            desatualizadas.
          </li>
          <li>
            Configure as automações no N8N e vincule os IDs na aba Integrações
            do cliente.
          </li>
        </ul>
      </div>
    </div>
  );
}
