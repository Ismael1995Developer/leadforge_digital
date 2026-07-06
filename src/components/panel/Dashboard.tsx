"use client";

import { useEffect, useState } from "react";
import {
  LayoutDashboard,
  Users,
  ListTodo,
  CheckCircle2,
  AlertTriangle,
} from "lucide-react";
import { CLIENT_STATUSES, CLIENT_STATUS_LABELS } from "@/lib/clientes/types";
import { PRIORITY_LABELS, type Priority } from "@/lib/tarefas/types";
import type { DashboardKpis } from "@/lib/dashboard/kpis";
import type { SpaceConfig } from "@/lib/spaces/config";
import {
  PROJECT_FLOW_IDS,
  getFlowBoardStages,
  type ProjectStage,
} from "@/lib/projetos/config";

const PRIORITIES_ORDER: Priority[] = ["URGENT", "HIGH", "MEDIUM", "LOW"];

const PRIORITY_BAR: Record<Priority, string> = {
  URGENT: "bg-red-400",
  HIGH: "bg-orange-400",
  MEDIUM: "bg-cyan-400",
  LOW: "bg-navy-100/40",
};

export function Kpi({
  icon: Icon,
  label,
  value,
  accent,
}: {
  icon: React.ElementType;
  label: string;
  value: number | string;
  accent: string;
}) {
  return (
    <div className="rounded-xl border border-white/10 bg-white/5 p-4">
      <div className="mb-2 flex items-center justify-between">
        <span className="text-xs text-navy-100/50">{label}</span>
        <Icon className={`h-4 w-4 ${accent}`} />
      </div>
      <p className="text-2xl font-bold text-white">{value}</p>
    </div>
  );
}

/** Lista de distribuição com barra proporcional. */
export function Distribution({
  title,
  rows,
}: {
  title: string;
  rows: { label: string; value: number; display?: string; bar?: string }[];
}) {
  const max = Math.max(1, ...rows.map((r) => r.value));
  return (
    <div className="rounded-2xl border border-white/10 bg-white/5 p-5">
      <h2 className="mb-4 text-sm font-semibold text-white">{title}</h2>
      <div className="space-y-3">
        {rows.map((r) => (
          <div key={r.label}>
            <div className="mb-1 flex items-center justify-between text-xs">
              <span className="text-navy-100/60">{r.label}</span>
              <span className="font-medium text-white">
                {r.display ?? r.value}
              </span>
            </div>
            <div className="h-1.5 overflow-hidden rounded-full bg-white/5">
              <div
                className={`h-full rounded-full ${r.bar ?? "bg-gradient-to-r from-orange-500 to-orange-400"}`}
                style={{ width: `${(r.value / max) * 100}%` }}
              />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

export function Dashboard({ space }: { space: SpaceConfig }) {
  const [data, setData] = useState<DashboardKpis | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    fetch("/api/painel/dashboard")
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => setData(j))
      .finally(() => setLoading(false));
  }, []);

  const t = data?.tasks;
  const c = data?.clients;

  const statusRows = space.showProjects
    ? (() => {
        const seen = new Set<string>();
        const stages: ProjectStage[] = [];
        for (const fid of PROJECT_FLOW_IDS) {
          for (const s of getFlowBoardStages(fid)) {
            if (!seen.has(s.id)) {
              seen.add(s.id);
              stages.push(s);
            }
          }
        }
        return stages
          .filter((s) => (t?.byStatus[s.id] ?? 0) > 0 || s.kind === "done")
          .map((s) => ({
            label: s.label,
            value: t?.byStatus[s.id] ?? 0,
          }));
      })()
    : space.board.columns.map((col) => ({
        label: col.label,
        value: t?.byStatus[col.status] ?? 0,
      }));

  return (
    <div className="p-4 sm:p-6 lg:p-8">
      <div className="mb-6 flex items-center gap-3">
        <LayoutDashboard className={`h-6 w-6 ${space.accent.text}`} />
        <h1 className="text-2xl font-bold text-white">Dashboard</h1>
      </div>

      {/* KPIs */}
      <div className="mb-6 grid grid-cols-2 gap-3 lg:grid-cols-4">
        {space.showClients && (
          <Kpi
            icon={Users}
            label="Clientes"
            value={loading ? "—" : (c?.total ?? 0)}
            accent="text-cyan-300"
          />
        )}
        <Kpi
          icon={ListTodo}
          label={space.showProjects ? "Projetos ativos" : "Tarefas ativas"}
          value={loading ? "—" : (t?.active ?? 0)}
          accent="text-orange-300"
        />
        <Kpi
          icon={CheckCircle2}
          label="Concluídas"
          value={loading ? "—" : (t?.done ?? 0)}
          accent="text-emerald-300"
        />
        <Kpi
          icon={AlertTriangle}
          label="Atrasadas"
          value={loading ? "—" : (t?.overdue ?? 0)}
          accent="text-red-300"
        />
      </div>

      {loading ? (
        <p className="text-sm text-navy-100/40">Carregando métricas...</p>
      ) : (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
          {space.showClients && (
            <Distribution
              title="Clientes por status"
              rows={CLIENT_STATUSES.map((s) => ({
                label: CLIENT_STATUS_LABELS[s],
                value: c?.byStatus[s] ?? 0,
                bar: "bg-gradient-to-r from-cyan-500 to-cyan-400",
              }))}
            />
          )}
          <Distribution
            title={`${space.nav.board} por etapa`}
            rows={statusRows}
          />
          <Distribution
            title={`${space.showProjects ? "Projetos ativos" : "Tarefas ativas"} por prioridade`}
            rows={PRIORITIES_ORDER.map((p) => ({
              label: PRIORITY_LABELS[p],
              value: t?.byPriority[p] ?? 0,
              bar: PRIORITY_BAR[p],
            }))}
          />
        </div>
      )}
    </div>
  );
}
