"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  Crosshair,
  Play,
  Pause,
  Clock,
  Building2,
  CalendarClock,
} from "lucide-react";
import {
  PRIORITY_LABELS,
  TASK_CATEGORY_LABELS,
  type Priority,
  type TaskDTO,
  type TaskStatus,
} from "@backend/lib/tarefas/types";
import { useTaskTimerActions } from "@backend/lib/tarefas/timer-context";
import { TimerClock } from "@frontend/components/panel/tarefas/TimerClock";
import type { SpaceConfig } from "@backend/lib/spaces/config";
import { startOfDay as startOfToday } from "@backend/lib/shared/dates";
import { PanelPage } from "@frontend/components/panel/PanelPage";
import { PanelSkeleton } from "@frontend/components/panel/shared/PanelSkeleton";

/** Opções de tempo disponível (min). 0 = "qualquer". */
const TIME_OPTIONS = [15, 30, 60, 90, 0] as const;

type EnergyId = "leve" | "normal" | "foco";
const ENERGY: { id: EnergyId; label: string; hint: string }[] = [
  { id: "leve", label: "Leve", hint: "ganhos rápidos" },
  { id: "normal", label: "Normal", hint: "prazo + prioridade" },
  { id: "foco", label: "Foco total", hint: "o que pesa mais" },
];

const PRIORITY_ORDER: Record<Priority, number> = {
  URGENT: 0,
  HIGH: 1,
  MEDIUM: 2,
  LOW: 3,
};

const PRIORITY_DOT: Record<Priority, string> = {
  LOW: "bg-navy-100/40",
  MEDIUM: "bg-cyan-400",
  HIGH: "bg-orange-400",
  URGENT: "bg-red-400",
};

function fmtEstimate(min: number | null): string {
  if (!min) return "sem estimativa";
  if (min < 60) return `~${min} min`;
  const h = Math.floor(min / 60);
  const m = min % 60;
  return m ? `~${h}h${String(m).padStart(2, "0")}` : `~${h}h`;
}

function dueState(iso: string | null): "overdue" | "today" | null {
  if (!iso) return null;
  const today = startOfToday();
  const tomorrow = new Date(today);
  tomorrow.setDate(tomorrow.getDate() + 1);
  const d = new Date(iso);
  if (d < today) return "overdue";
  if (d < tomorrow) return "today";
  return null;
}

function labelTime(min: number): string {
  if (min === 0) return "Qualquer";
  if (min < 60) return `${min} min`;
  return `${min / 60}h`;
}

/** Card de tarefa no Modo Foco, com botão de iniciar/pausar cronômetro. */
function FocoCard({ task, onOpen }: { task: TaskDTO; onOpen: () => void }) {
  const timer = useTaskTimerActions();
  const running = timer.isRunning(task.id);
  const due = dueState(task.dueDate);

  const toggle = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (running) void timer.stop(task.id);
    else timer.start(task.id, task.trackedSeconds, "HUMAN", task.title);
  };

  return (
    <button
      type="button"
      onClick={onOpen}
      className="flex items-center gap-3 rounded-xl border border-white/10 bg-navy-900/60 p-3 text-left transition-colors hover:border-orange-400/40 hover:bg-white/5"
    >
      <span
        className={`h-2.5 w-2.5 shrink-0 rounded-full ${PRIORITY_DOT[task.priority as Priority]}`}
        title={PRIORITY_LABELS[task.priority as Priority]}
      />
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-medium text-white">{task.title}</p>
        <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-navy-100/50">
          {task.category && (
            <span className="rounded-full bg-white/5 px-1.5 py-0.5">
              {TASK_CATEGORY_LABELS[task.category]}
            </span>
          )}
          <span className="inline-flex items-center gap-1">
            <Clock className="h-3 w-3" />
            {fmtEstimate(task.estimatedMinutes)}
          </span>
          {task.clientName && (
            <span className="inline-flex items-center gap-1">
              <Building2 className="h-3 w-3" />
              {task.clientName}
            </span>
          )}
          {due && (
            <span
              className={`inline-flex items-center gap-1 ${due === "overdue" ? "text-red-300" : "text-cyan-300"}`}
            >
              <CalendarClock className="h-3 w-3" />
              {due === "overdue" ? "atrasada" : "hoje"}
            </span>
          )}
        </div>
      </div>
      <span
        onClick={toggle}
        className={`inline-flex shrink-0 items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-semibold transition-colors ${
          running
            ? "bg-emerald-500/15 text-emerald-300 hover:bg-emerald-500/25"
            : "bg-gradient-to-r from-orange-500 to-orange-400 text-white hover:scale-[1.03]"
        }`}
      >
        {running ? (
          <>
            <Pause className="h-3.5 w-3.5" />
            <span className="font-mono tabular-nums">
              <TimerClock taskId={task.id} />
            </span>
          </>
        ) : (
          <>
            <Play className="h-3.5 w-3.5" />
            Iniciar
          </>
        )}
      </span>
    </button>
  );
}

/**
 * Modo Foco (LeadForge OS — Fase 5, "alto retorno / baixo esforço").
 * "Tenho X minutos e Y energia — o que faço agora?" Filtra as tarefas ativas
 * do espaço pelo tempo disponível e ordena conforme a energia escolhida.
 * Reaproveita estimatedMinutes/prioridade já existentes e o cronômetro global.
 */
export function FocoView({ space }: { space: SpaceConfig }) {
  const router = useRouter();
  const [tasks, setTasks] = useState<TaskDTO[]>([]);
  const [loading, setLoading] = useState(true);
  const firstLoad = useRef(true);
  const [time, setTime] = useState<number>(30);
  const [energy, setEnergy] = useState<EnergyId>("normal");

  const inactive = space.board.inactiveStatuses;

  const fetchTasks = useCallback(async () => {
    if (firstLoad.current) {
      setLoading(true);
      firstLoad.current = false;
    }
    try {
      const res = await fetch("/api/painel/tarefas");
      if (res.ok) {
        const { board } = await res.json();
        const flat = Object.values(board ?? {}).flat() as TaskDTO[];
        setTasks(
          flat.filter((t) => !inactive.includes(t.status as TaskStatus)),
        );
      }
    } finally {
      setLoading(false);
    }
  }, [inactive]);

  useEffect(() => {
    fetchTasks();
  }, [fetchTasks]);

  const list = useMemo(() => {
    const fitTime = (t: TaskDTO) =>
      time === 0 || t.estimatedMinutes == null || t.estimatedMinutes <= time;

    let out = tasks.filter(fitTime);
    if (energy === "leve") {
      out = out.filter((t) => t.priority === "LOW" || t.priority === "MEDIUM");
    }

    const est = (t: TaskDTO) => t.estimatedMinutes ?? 9999;
    const prio = (t: TaskDTO) => PRIORITY_ORDER[t.priority as Priority];
    const dueRank = (t: TaskDTO) => {
      const s = dueState(t.dueDate);
      return s === "overdue" ? 0 : s === "today" ? 1 : 2;
    };

    return [...out].sort((a, b) => {
      if (energy === "leve") return est(a) - est(b);
      if (energy === "foco") {
        if (prio(a) !== prio(b)) return prio(a) - prio(b);
        return est(a) - est(b);
      }
      // normal: vencendo primeiro, depois prioridade, depois mais curta.
      if (dueRank(a) !== dueRank(b)) return dueRank(a) - dueRank(b);
      if (prio(a) !== prio(b)) return prio(a) - prio(b);
      return est(a) - est(b);
    });
  }, [tasks, time, energy]);

  const goToBoard = () => router.push("/dashboard/tarefas");

  return (
    <PanelPage>
      <div className="mb-6">
        <div className="mb-1 flex items-center gap-3">
          <Crosshair className="h-6 w-6 text-orange-400" />
          <h1 className="text-2xl font-bold text-white">Modo Foco</h1>
        </div>
        <p className="ml-9 text-sm text-navy-100/50">
          Quanto tempo e energia você tem agora? Eu mostro o que cabe.
        </p>
      </div>

      {/* Controles */}
      <div className="mb-6 space-y-4 rounded-2xl border border-white/10 bg-white/5 p-4">
        <div>
          <p className="mb-2 text-xs font-semibold uppercase tracking-wider text-navy-100/40">
            Tempo disponível
          </p>
          <div className="flex flex-wrap gap-2">
            {TIME_OPTIONS.map((opt) => (
              <button
                key={opt}
                type="button"
                onClick={() => setTime(opt)}
                className={`rounded-lg px-3 py-1.5 text-sm font-medium transition-colors ${
                  time === opt
                    ? "bg-orange-500/20 text-orange-300 ring-1 ring-orange-400/40"
                    : "bg-white/5 text-navy-100/60 hover:bg-white/10"
                }`}
              >
                {labelTime(opt)}
              </button>
            ))}
          </div>
        </div>
        <div>
          <p className="mb-2 text-xs font-semibold uppercase tracking-wider text-navy-100/40">
            Energia
          </p>
          <div className="flex flex-wrap gap-2">
            {ENERGY.map((e) => (
              <button
                key={e.id}
                type="button"
                onClick={() => setEnergy(e.id)}
                className={`rounded-lg px-3 py-1.5 text-left text-sm font-medium transition-colors ${
                  energy === e.id
                    ? "bg-cyan-500/20 text-cyan-300 ring-1 ring-cyan-400/40"
                    : "bg-white/5 text-navy-100/60 hover:bg-white/10"
                }`}
              >
                {e.label}
                <span className="ml-1.5 text-[11px] font-normal text-navy-100/40">
                  {e.hint}
                </span>
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Resultado */}
      {loading ? (
        <PanelSkeleton variant="list" label="Carregando tarefas" />
      ) : list.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-white/15 p-8 text-center">
          <p className="text-sm font-medium text-navy-100/60">
            Nada cabe nesse tempo.
          </p>
          <p className="mt-1 text-xs text-navy-100/40">
            Aumente o tempo disponível ou troque a energia.
          </p>
        </div>
      ) : (
        <>
          <p className="mb-3 text-xs text-navy-100/40">
            {list.length} {list.length === 1 ? "tarefa cabe" : "tarefas cabem"}
            {time > 0 ? ` em ${labelTime(time).toLowerCase()}` : ""}.
          </p>
          <div className="grid grid-cols-1 gap-2 lg:grid-cols-2">
            {list.map((t) => (
              <FocoCard key={t.id} task={t} onOpen={goToBoard} />
            ))}
          </div>
        </>
      )}
    </PanelPage>
  );
}
