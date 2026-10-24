"use client";

import { useEffect, useState } from "react";
import {
  ChevronDown,
  ChevronUp,
  Clock3,
  MessagesSquare,
  RefreshCcw,
  ShieldAlert,
  Timer,
  UsersRound,
} from "lucide-react";
import type { SpaceId } from "@backend/lib/spaces/config";
import { fetchInboxMetrics } from "@backend/lib/whatsapp/client";
import type { WaInboxMetrics } from "@backend/lib/whatsapp/types";

const COLLAPSED_STORAGE_KEY = "wa-atendimento-stats-collapsed";

/**
 * Métricas autoritativas calculadas no PostgreSQL pelo servidor. Não dependem
 * da página de conversas que o navegador já carregou.
 */
export function AtendimentoStats({ account }: { account: SpaceId | null }) {
  const [metrics, setMetrics] = useState<WaInboxMetrics | null>(null);
  // Recolhido por padrão em telas pequenas (a métrica em grade come muito
  // espaço vertical no mobile); lido de localStorage só depois do mount para
  // não divergir da renderização do servidor (evita warning de hidratação).
  const [collapsed, setCollapsed] = useState(false);
  const [hydrated, setHydrated] = useState(false);

  useEffect(() => {
    setCollapsed(window.localStorage.getItem(COLLAPSED_STORAGE_KEY) === "1");
    setHydrated(true);
  }, []);

  useEffect(() => {
    if (!hydrated) return;
    window.localStorage.setItem(COLLAPSED_STORAGE_KEY, collapsed ? "1" : "0");
  }, [collapsed, hydrated]);

  useEffect(() => {
    if (!account) {
      setMetrics(null);
      return;
    }
    let active = true;
    const load = () =>
      fetchInboxMetrics(account, 1, 6)
        .then((next) => {
          if (active) setMetrics(next);
        })
        .catch(() => {
          if (active) setMetrics(null);
        });
    void load();
    const interval = setInterval(load, 30_000);
    return () => {
      active = false;
      clearInterval(interval);
    };
  }, [account]);

  const tiles = [
    {
      label: "Em aberto",
      value: metrics ? String(metrics.open) : "—",
      icon: MessagesSquare,
      color: "text-navy-100 bg-white/10",
    },
    {
      label: "Na fila",
      value: metrics ? String(metrics.waiting) : "—",
      icon: Clock3,
      color: "text-sky-300 bg-sky-400/10",
    },
    {
      label: "1ª resposta média",
      value: formatMinutes(metrics?.averageFirstResponseMinutes),
      icon: Timer,
      color: "text-violet-300 bg-violet-400/10",
    },
    {
      label: "Resolução média",
      value: formatMinutes(metrics?.averageResolutionMinutes),
      icon: UsersRound,
      color: "text-emerald-300 bg-emerald-400/10",
    },
    {
      label: "Reabertura",
      value: metrics ? `${metrics.reopenRate}%` : "—",
      icon: RefreshCcw,
      color: "text-amber-300 bg-amber-400/10",
    },
    {
      label: "SLAs vencidos",
      value: metrics
        ? String(
            metrics.firstResponseSlaBreached + metrics.resolutionSlaBreached,
          )
        : "—",
      icon: ShieldAlert,
      color: "text-red-300 bg-red-400/10",
    },
  ];

  return (
    <div className="space-y-3">
      <div className="flex items-center gap-3">
        {collapsed ? (
          <div className="flex flex-1 flex-wrap items-center gap-x-4 gap-y-1 overflow-hidden text-xs text-navy-100/60">
            {tiles.map((tile) => (
              <span key={tile.label} className="whitespace-nowrap">
                <span className="font-semibold text-white">{tile.value}</span>{" "}
                {tile.label}
              </span>
            ))}
          </div>
        ) : (
          <span className="flex-1 text-xs font-medium uppercase tracking-wide text-navy-100/40">
            Indicadores
          </span>
        )}
        <button
          type="button"
          onClick={() => setCollapsed((c) => !c)}
          aria-expanded={!collapsed}
          aria-controls="atendimento-stats-grid"
          title={collapsed ? "Expandir indicadores" : "Recolher indicadores"}
          className="shrink-0 rounded-full p-1.5 text-navy-100/50 transition-colors hover:bg-white/5 hover:text-white"
        >
          {collapsed ? (
            <ChevronDown className="h-4 w-4" />
          ) : (
            <ChevronUp className="h-4 w-4" />
          )}
        </button>
      </div>

      {!collapsed && (
        <div
          id="atendimento-stats-grid"
          className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-6"
        >
          {tiles.map((tile) => (
            <div
              key={tile.label}
              className="flex items-center gap-3 rounded-xl border border-white/10 bg-white/5 px-4 py-3"
            >
              <span
                className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg ${tile.color}`}
              >
                <tile.icon className="h-4 w-4" />
              </span>
              <div className="min-w-0">
                <p className="truncate text-lg font-semibold leading-tight text-white">
                  {tile.value}
                </p>
                <p className="truncate text-[11px] text-navy-100/45">
                  {tile.label}
                </p>
              </div>
            </div>
          ))}
        </div>
      )}

      {!collapsed && metrics && metrics.productivity.length > 0 && (
        <div className="flex gap-2 overflow-x-auto pb-1 text-[11px]">
          {metrics.productivity.map((item) => (
            <span
              key={item.key}
              className="whitespace-nowrap rounded-full border border-white/10 bg-white/5 px-3 py-1 text-navy-100/60"
            >
              {item.label}: {item.resolved} resolvida(s), {item.open} aberta(s)
            </span>
          ))}
        </div>
      )}
    </div>
  );
}

function formatMinutes(minutes: number | null | undefined): string {
  if (minutes == null) return "—";
  if (minutes < 60) return `${Math.round(minutes)}m`;
  const hours = Math.floor(minutes / 60);
  const rest = Math.round(minutes % 60);
  return rest > 0 ? `${hours}h ${rest}m` : `${hours}h`;
}
