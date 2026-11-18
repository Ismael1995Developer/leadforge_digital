"use client";

import { useEffect, useState } from "react";
import dynamic from "next/dynamic";
import {
  AlertTriangle,
  CheckCircle2,
  LayoutDashboard,
  ListTodo,
  Users,
} from "lucide-react";
import { AnimatedNumber } from "@frontend/components/ui/AnimatedNumber";
import { Skeleton } from "@frontend/components/ui/Skeleton";
import {
  CLIENT_STATUSES,
  CLIENT_STATUS_LABELS,
} from "@backend/lib/clientes/types";
import type { DashboardKpis } from "@backend/lib/dashboard/kpis";
import {
  PROJECT_FLOW_IDS,
  getFlowBoardStages,
  type ProjectStage,
} from "@backend/lib/projetos/config";
import type { SpaceConfig } from "@backend/lib/spaces/config";
import { PRIORITY_LABELS, type Priority } from "@backend/lib/tarefas/types";
import type { DashboardChartSection } from "./DashboardCharts";
import { PanelPage } from "@frontend/components/panel/PanelPage";

// Mesmo formato dos gráficos: serve ao import sob demanda e à busca das métricas.
function ChartsSkeleton() {
  return (
    <div
      className="grid grid-cols-1 gap-4 lg:grid-cols-3"
      aria-busy="true"
      aria-label="Carregando gráficos"
    >
      {[0, 1, 2].map((item) => (
        <Skeleton key={item} className="h-[18.5rem] rounded-2xl bg-white/5" />
      ))}
    </div>
  );
}

const DashboardCharts = dynamic(() => import("./DashboardCharts"), {
  ssr: false,
  loading: ChartsSkeleton,
});

const PRIORITIES_ORDER: Priority[] = ["URGENT", "HIGH", "MEDIUM", "LOW"];

const PRIORITY_COLOR: Record<Priority, string> = {
  URGENT: "#f87171",
  HIGH: "#fb923c",
  MEDIUM: "#22d3ee",
  LOW: "#a3d1ff",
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
        <Icon className={`h-4 w-4 ${accent}`} aria-hidden="true" />
      </div>
      <p className="text-2xl font-bold text-white">
        {typeof value === "number" ? <AnimatedNumber value={value} /> : value}
      </p>
    </div>
  );
}

export function Distribution({
  title,
  rows,
}: {
  title: string;
  rows: { label: string; value: number; display?: string; bar?: string }[];
}) {
  const max = Math.max(1, ...rows.map((row) => row.value));
  return (
    <div className="rounded-2xl border border-white/10 bg-white/5 p-5">
      <h2 className="mb-4 text-sm font-semibold text-white">{title}</h2>
      <div className="space-y-3">
        {rows.map((row) => (
          <div key={row.label}>
            <div className="mb-1 flex items-center justify-between text-xs">
              <span className="text-navy-100/60">{row.label}</span>
              <span className="font-medium text-white">
                {row.display ?? row.value}
              </span>
            </div>
            <div className="h-1.5 overflow-hidden rounded-full bg-white/5">
              <div
                className={`h-full rounded-full ${row.bar ?? "bg-gradient-to-r from-orange-500 to-orange-400"}`}
                style={{ width: `${(row.value / max) * 100}%` }}
              />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

export function Dashboard({
  space,
  embedded = false,
}: {
  space: SpaceConfig;
  /** Sem cabeçalho/padding de página próprio — usado dentro do Dashboard
   *  unificado, que já controla título de seção e espaçamento. */
  embedded?: boolean;
}) {
  const [data, setData] = useState<DashboardKpis | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    fetch("/api/painel/dashboard")
      .then((response) => (response.ok ? response.json() : null))
      .then((payload) => setData(payload))
      .finally(() => setLoading(false));
  }, []);

  const tasks = data?.tasks;
  const clients = data?.clients;

  const statusRows = space.showProjects
    ? (() => {
        const seen = new Set<string>();
        const stages: ProjectStage[] = [];
        for (const flowId of PROJECT_FLOW_IDS) {
          for (const stage of getFlowBoardStages(flowId)) {
            if (!seen.has(stage.id)) {
              seen.add(stage.id);
              stages.push(stage);
            }
          }
        }
        return stages
          .filter(
            (stage) =>
              (tasks?.byStatus[stage.id] ?? 0) > 0 || stage.kind === "done",
          )
          .map((stage) => ({
            label: stage.label,
            value: tasks?.byStatus[stage.id] ?? 0,
            color: "#ff7a1a",
          }));
      })()
    : space.board.columns.map((column) => ({
        label: column.label,
        value: tasks?.byStatus[column.status] ?? 0,
        color: "#ff7a1a",
      }));

  const chartSections: DashboardChartSection[] = [
    ...(space.showClients
      ? [
          {
            title: "Clientes por status",
            rows: CLIENT_STATUSES.map((status) => ({
              label: CLIENT_STATUS_LABELS[status],
              value: clients?.byStatus[status] ?? 0,
              color: "#00b8d9",
            })),
          },
        ]
      : []),
    { title: `${space.nav.board} por etapa`, rows: statusRows },
    {
      title: `${space.showProjects ? "Projetos ativos" : "Tarefas ativas"} por prioridade`,
      rows: PRIORITIES_ORDER.map((priority) => ({
        label: PRIORITY_LABELS[priority],
        value: tasks?.byPriority[priority] ?? 0,
        color: PRIORITY_COLOR[priority],
      })),
    },
  ];

  const body = (
    <>
      <div className="mb-6 grid grid-cols-2 gap-3 lg:grid-cols-4">
        {space.showClients && (
          <Kpi
            icon={Users}
            label="Clientes"
            value={loading ? "—" : (clients?.total ?? 0)}
            accent="text-cyan-300"
          />
        )}
        <Kpi
          icon={ListTodo}
          label={space.showProjects ? "Projetos ativos" : "Tarefas ativas"}
          value={loading ? "—" : (tasks?.active ?? 0)}
          accent="text-orange-300"
        />
        <Kpi
          icon={CheckCircle2}
          label="Concluídas"
          value={loading ? "—" : (tasks?.done ?? 0)}
          accent="text-emerald-300"
        />
        <Kpi
          icon={AlertTriangle}
          label="Atrasadas"
          value={loading ? "—" : (tasks?.overdue ?? 0)}
          accent="text-red-300"
        />
      </div>

      {loading ? (
        <ChartsSkeleton />
      ) : (
        <DashboardCharts sections={chartSections} />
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
