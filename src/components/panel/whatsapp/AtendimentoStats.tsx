"use client";

import { useEffect, useState } from "react";
import {
  Clock3,
  MessagesSquare,
  RefreshCcw,
  ShieldAlert,
  Timer,
  UsersRound,
} from "lucide-react";
import type { SpaceId } from "@/lib/spaces/config";
import { fetchInboxMetrics } from "@/lib/whatsapp/client";
import type { WaInboxMetrics } from "@/lib/whatsapp/types";

/**
 * Métricas autoritativas calculadas no PostgreSQL pelo servidor. Não dependem
 * da página de conversas que o navegador já carregou.
 */
export function AtendimentoStats({ account }: { account: SpaceId | null }) {
  const [metrics, setMetrics] = useState<WaInboxMetrics | null>(null);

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
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-6">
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

      {metrics && metrics.productivity.length > 0 && (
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
