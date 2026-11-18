"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import {
  Sun,
  AlertTriangle,
  CalendarDays,
  ArrowRightCircle,
  Building2,
  BellRing,
  ChevronRight,
} from "lucide-react";
import {
  TASK_STATUS_LABELS,
  PRIORITY_LABELS,
  type Priority,
} from "@backend/lib/tarefas/types";
import type {
  MeuDiaItem,
  MeuDiaResult,
} from "@backend/lib/dashboard/repository";
import type {
  RadarReminder,
  RadarSeverity,
} from "@backend/lib/dashboard/radar";
import type { SpaceConfig } from "@backend/lib/spaces/config";
import { ALL_STAGE_LABELS } from "@backend/lib/projetos/config";
import { PanelPage } from "@frontend/components/panel/PanelPage";
import type { GoalOverviewItem } from "@backend/lib/goals/overview";
import { GoalsToday } from "./metas/GoalsToday";
import { PanelSkeleton } from "@frontend/components/panel/shared/PanelSkeleton";

const PRIORITY_DOT: Record<Priority, string> = {
  LOW: "bg-navy-100/40",
  MEDIUM: "bg-cyan-400",
  HIGH: "bg-orange-400",
  URGENT: "bg-red-400",
};

/** `iso` é sempre meia-noite UTC de uma data-only; formatar em UTC evita exibir o dia anterior em fusos atrás de UTC. */
function fmt(iso: string | null): string | null {
  if (!iso) return null;
  return new Date(iso).toLocaleDateString("pt-BR", {
    day: "2-digit",
    month: "2-digit",
    timeZone: "UTC",
  });
}

function TaskRow({
  task,
  dateField,
  onClick,
}: {
  task: MeuDiaItem;
  dateField: "dueDate" | "nextActionAt";
  onClick: () => void;
}) {
  const date = fmt(
    dateField === "dueDate" ? task.dueDate : (task.nextActionAt ?? null),
  );
  const extra =
    dateField === "nextActionAt" && task.nextAction ? task.nextAction : null;

  return (
    <button
      type="button"
      onClick={onClick}
      className="flex w-full items-center gap-3 rounded-lg border border-white/5 bg-navy-950/40 px-3 py-2.5 text-left transition-colors hover:border-orange-400/40 hover:bg-white/5"
    >
      <span
        className={`h-2 w-2 shrink-0 rounded-full ${PRIORITY_DOT[task.priority as Priority] ?? "bg-navy-100/40"}`}
        title={PRIORITY_LABELS[task.priority as Priority] ?? task.priority}
      />
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-medium text-white">{task.title}</p>
        <div className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] text-navy-100/50">
          {task.clientName && (
            <span className="inline-flex items-center gap-1">
              <Building2 className="h-3 w-3" />
              {task.clientName}
            </span>
          )}
          <span>
            {TASK_STATUS_LABELS[
              task.status as keyof typeof TASK_STATUS_LABELS
            ] ??
              ALL_STAGE_LABELS[task.status] ??
              task.status}
          </span>
          {extra && <span className="text-navy-100/40">· {extra}</span>}
        </div>
      </div>
      {date && (
        <span className="shrink-0 text-xs font-medium text-navy-100/60">
          {date}
        </span>
      )}
    </button>
  );
}

function Section({
  icon: Icon,
  title,
  accent,
  tasks,
  dateField,
  emptyText,
  onTaskClick,
}: {
  icon: React.ElementType;
  title: string;
  accent: string;
  tasks: MeuDiaItem[];
  dateField: "dueDate" | "nextActionAt";
  emptyText: string;
  onTaskClick: () => void;
}) {
  // Altura fixa com rolagem interna (Feature-045.1): a lista do dia não
  // empurra o funil e o resto do início quando chega, com 0 ou 40 tarefas.
  return (
    <div className="flex h-80 flex-col rounded-2xl border border-white/10 bg-white/5 p-5">
      <div className="mb-3 flex items-center gap-2">
        <Icon className={`h-4 w-4 ${accent}`} />
        <h2 className="text-sm font-semibold text-white">{title}</h2>
        <span className="ml-auto rounded-full bg-white/5 px-2 py-0.5 text-xs text-navy-100/40">
          {tasks.length}
        </span>
      </div>
      {tasks.length === 0 ? (
        <p className="py-4 text-center text-xs text-navy-100/30">{emptyText}</p>
      ) : (
        <div className="-mr-2 min-h-0 flex-1 space-y-2 overflow-y-auto pr-2">
          {tasks.map((t) => (
            <TaskRow
              key={`${t.id}-${dateField}`}
              task={t}
              dateField={dateField}
              onClick={onTaskClick}
            />
          ))}
        </div>
      )}
    </div>
  );
}

const RADAR_STYLES: Record<RadarSeverity, { dot: string; text: string }> = {
  danger: { dot: "bg-red-400", text: "text-red-300" },
  warning: { dot: "bg-orange-400", text: "text-orange-300" },
  info: { dot: "bg-cyan-400", text: "text-cyan-300" },
};

/** Radar Diário: lembretes inteligentes de CRM + Financeiro (Fase 5). */
function RadarSection({
  reminders,
  onSelect,
}: {
  reminders: RadarReminder[];
  onSelect: (href: string) => void;
}) {
  return (
    <div className="rounded-2xl border border-white/10 bg-white/5 p-5">
      <div className="mb-3 flex items-center gap-2">
        <BellRing className="h-4 w-4 text-orange-300" />
        <h2 className="text-sm font-semibold text-white">
          Lembretes inteligentes
        </h2>
        <span className="ml-auto rounded-full bg-white/5 px-2 py-0.5 text-xs text-navy-100/40">
          {reminders.length}
        </span>
      </div>
      {reminders.length === 0 ? (
        <p className="py-4 text-center text-xs text-navy-100/30">
          Nada precisa de atenção agora ✅
        </p>
      ) : (
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          {reminders.map((r) => {
            const style = RADAR_STYLES[r.severity];
            return (
              <button
                key={r.id}
                type="button"
                onClick={() => onSelect(r.href)}
                className="flex items-center gap-3 rounded-lg border border-white/5 bg-navy-950/40 px-3 py-2.5 text-left transition-colors hover:border-orange-400/40 hover:bg-white/5"
              >
                <span
                  className={`mt-0.5 h-2 w-2 shrink-0 rounded-full ${style.dot}`}
                />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium text-white">
                    {r.title}
                  </p>
                  <p className={`mt-0.5 truncate text-[11px] ${style.text}`}>
                    {r.detail}
                  </p>
                </div>
                <ChevronRight className="h-4 w-4 shrink-0 text-navy-100/30" />
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

export function MeuDia({
  userName,
  space,
  goals,
  embedded = false,
}: {
  userName: string;
  space: SpaceConfig;
  /** Metas do mês já filtradas pelo servidor. */
  goals?: GoalOverviewItem[];
  /** Sem cabeçalho/padding de página próprio — usado dentro do Dashboard
   *  unificado, que já controla título de seção e espaçamento. */
  embedded?: boolean;
}) {
  const router = useRouter();
  const [data, setData] = useState<MeuDiaResult | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    fetch("/api/painel/meu-dia")
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => setData(j))
      .finally(() => setLoading(false));
  }, []);

  const goToBoard = () =>
    router.push(
      space.showProjects ? "/dashboard/projetos" : "/dashboard/tarefas",
    );

  const hasNextActions = !space.showProjects;
  const stats = data?.stats;
  const kpis = [
    {
      label: space.showProjects ? "Projetos ativos" : "Tarefas ativas",
      value: stats?.ativas ?? 0,
      accent: "text-white",
    },
    {
      label: "Atrasadas",
      value: stats?.atrasadas ?? 0,
      accent: "text-red-300",
    },
    { label: "Para hoje", value: stats?.hoje ?? 0, accent: "text-cyan-300" },
    ...(hasNextActions
      ? [
          {
            label: "Próximas ações",
            value: stats?.proximasAcoes ?? 0,
            accent: "text-orange-300",
          },
        ]
      : []),
  ];

  const body = (
    <>
      {/* KPIs */}
      <div
        className={`mb-6 grid grid-cols-2 gap-3 ${hasNextActions ? "sm:grid-cols-4" : "sm:grid-cols-3"}`}
      >
        {kpis.map((k) => (
          <div
            key={k.label}
            className="rounded-xl border border-white/10 bg-white/5 px-4 py-3"
          >
            <p className={`text-2xl font-bold ${k.accent}`}>
              {loading ? "—" : k.value}
            </p>
            <p className="text-xs text-navy-100/50">{k.label}</p>
          </div>
        ))}
      </div>

      {loading ? (
        <PanelSkeleton variant="columns" label="Carregando seu dia" />
      ) : (
        <>
          <div
            className={`grid grid-cols-1 gap-4 ${hasNextActions ? "lg:grid-cols-3" : "lg:grid-cols-2"}`}
          >
            <Section
              icon={AlertTriangle}
              title="Atrasadas"
              accent="text-red-300"
              tasks={data?.overdue ?? []}
              dateField="dueDate"
              emptyText="Nada atrasado 🎉"
              onTaskClick={goToBoard}
            />
            <Section
              icon={CalendarDays}
              title="Para hoje"
              accent="text-cyan-300"
              tasks={data?.today ?? []}
              dateField="dueDate"
              emptyText="Sem prazos para hoje"
              onTaskClick={goToBoard}
            />
            {hasNextActions && (
              <Section
                icon={ArrowRightCircle}
                title="Próximas ações"
                accent="text-orange-300"
                tasks={data?.nextActions ?? []}
                dateField="nextActionAt"
                emptyText="Nenhuma ação pendente"
                onTaskClick={goToBoard}
              />
            )}
          </div>
          {goals && goals.length > 0 && (
            <div className="mt-4">
              <GoalsToday goals={goals} />
            </div>
          )}
          {data?.radar && (
            <div className="mt-4">
              <RadarSection
                reminders={data.radar.reminders}
                onSelect={(href) => router.push(href)}
              />
            </div>
          )}
        </>
      )}
    </>
  );

  if (embedded) return body;

  return (
    <PanelPage>
      <div className="mb-6">
        <div className="mb-1 flex items-center gap-3">
          <Sun className={`h-6 w-6 ${space.accent.text}`} />
          <h1 className="text-2xl font-bold text-white">{space.nav.home}</h1>
        </div>
        <p className="ml-9 text-sm text-navy-100/50">
          Bom trabalho, {userName} — aqui está o foco de hoje.
        </p>
      </div>
      {body}
    </PanelPage>
  );
}
