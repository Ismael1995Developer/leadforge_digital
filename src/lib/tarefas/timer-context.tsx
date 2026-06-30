"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { Executor } from "./types";
import {
  isWithinWorkWindow,
  offWindowReason,
  shiftEndForDay,
} from "@/lib/usuarios/schedule";
import type { WorkScheduleDTO } from "@/lib/usuarios/types";

/**
 * Cronômetros de tarefa — agora MÚLTIPLOS e simultâneos.
 *
 * Várias atividades podem rodar ao mesmo tempo declarando quem executa cada uma
 * (eu/humano, IA, sistema, monitoramento). Cada Start→Stop persiste uma sessão
 * via PATCH /tempo (com executor + intervalo) que alimenta a Jornada de Trabalho.
 *
 * Estado mantido em um mapa {taskId → sessão} espelhado no localStorage, então
 * os timers sobrevivem à navegação entre abas e a recargas da página.
 */

const LS_KEY = "lf_task_timers";

interface StoredTimer {
  taskId: string;
  title: string;
  executor: Executor;
  startedAt: number;
  baseSeconds: number;
}

type TimerMap = Record<string, StoredTimer>;

export interface RunningTimer {
  taskId: string;
  title: string;
  executor: Executor;
  startedAt: number;
  /** Segundos ao vivo: base (total no banco ao iniciar) + decorrido. */
  seconds: number;
}

interface TaskTimerContextValue {
  /** Timers atualmente em andamento (ordenados pelo mais recente). */
  timers: RunningTimer[];
  isRunning: (taskId: string) => boolean;
  executorOf: (taskId: string) => Executor | null;
  /** Segundos ao vivo do timer da tarefa (0 se não estiver rodando). */
  secondsOf: (taskId: string) => number;
  start: (
    taskId: string,
    dbSeconds: number,
    executor?: Executor,
    title?: string,
  ) => void;
  stop: (taskId: string) => Promise<void>;
  stopAll: () => Promise<void>;
  /** Horário de trabalho do usuário logado (null se não definido). */
  schedule: WorkScheduleDTO | null;
  /** Motivo de estar fora do expediente agora (almoço, etc.) ou null. */
  offReason: string | null;
}

const TaskTimerContext = createContext<TaskTimerContextValue>({
  timers: [],
  isRunning: () => false,
  executorOf: () => null,
  secondsOf: () => 0,
  start: () => {},
  stop: async () => {},
  stopAll: async () => {},
  schedule: null,
  offReason: null,
});

function readStorage(): TimerMap {
  try {
    const raw = localStorage.getItem(LS_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === "object" ? (parsed as TimerMap) : {};
  } catch {
    return {};
  }
}

function writeStorage(map: TimerMap): void {
  try {
    if (Object.keys(map).length === 0) {
      localStorage.removeItem(LS_KEY);
    } else {
      localStorage.setItem(LS_KEY, JSON.stringify(map));
    }
  } catch {}
}

/** Persiste uma sessão concluída do cronômetro (executor + intervalo). */
async function persistSession(
  t: StoredTimer,
  endedAtMs: number,
  schedule: WorkScheduleDTO | null,
): Promise<void> {
  let finalEnd = endedAtMs;
  let autoStopped = false;
  let note: string | undefined;

  // Auto-fechar no fim do expediente: se o cronômetro humano ficou aberto além
  // do horário (ex.: esqueceu de fechar e fechou o navegador), limita a sessão
  // ao fim do expediente do dia em que começou — em vez de contar a madrugada.
  if (t.executor === "HUMAN" && schedule?.autoCloseAtEnd) {
    const shiftEnd = shiftEndForDay(new Date(t.startedAt), schedule);
    if (
      shiftEnd &&
      shiftEnd.getTime() > t.startedAt &&
      endedAtMs > shiftEnd.getTime()
    ) {
      finalEnd = shiftEnd.getTime();
      autoStopped = true;
      note = "Fechado automaticamente no fim do expediente.";
    }
  }

  const seconds = Math.floor((finalEnd - t.startedAt) / 1000);
  if (seconds <= 0) return;
  try {
    await fetch(`/api/painel/tarefas/${t.taskId}/tempo`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        addSeconds: seconds,
        executor: t.executor,
        startedAt: new Date(t.startedAt).toISOString(),
        endedAt: new Date(finalEnd).toISOString(),
        autoStopped,
        note,
      }),
    });
  } catch {}
}

export function TaskTimerProvider({
  children,
  schedule = null,
}: {
  children: React.ReactNode;
  schedule?: WorkScheduleDTO | null;
}) {
  const [map, setMap] = useState<TimerMap>({});
  const [now, setNow] = useState(() => Date.now());
  const mapRef = useRef<TimerMap>({});
  const scheduleRef = useRef<WorkScheduleDTO | null>(schedule);
  scheduleRef.current = schedule;

  const sync = useCallback((next: TimerMap) => {
    mapRef.current = next;
    writeStorage(next);
    setMap(next);
  }, []);

  const stopAll = useCallback(async (): Promise<void> => {
    const current = Object.values(mapRef.current);
    if (current.length === 0) return;
    const endedAt = Date.now();
    const sched = scheduleRef.current;
    sync({});
    await Promise.all(current.map((t) => persistSession(t, endedAt, sched)));
  }, [sync]);

  // Hidrata do localStorage na montagem (client only).
  useEffect(() => {
    const stored = readStorage();
    mapRef.current = stored;
    setMap(stored);
    setNow(Date.now());
  }, []);

  // Tick global enquanto houver ao menos um timer rodando. Aproveita o tick
  // para a AUTO-PAUSA: ao sair do expediente (almoço/fim), para e salva tudo.
  const hasActive = Object.keys(map).length > 0;
  useEffect(() => {
    if (!hasActive) return;
    const id = setInterval(() => {
      setNow(Date.now());
      const s = scheduleRef.current;
      if (
        s?.autoPause &&
        Object.keys(mapRef.current).length > 0 &&
        !isWithinWorkWindow(new Date(), s)
      ) {
        void stopAll();
      }
    }, 1000);
    return () => clearInterval(id);
  }, [hasActive, stopAll]);

  const start = useCallback(
    (
      taskId: string,
      dbSeconds: number,
      executor: Executor = "HUMAN",
      title = "Tarefa",
    ) => {
      // Não reinicia se já estiver rodando — apenas garante presença.
      if (mapRef.current[taskId]) return;
      const next: TimerMap = {
        ...mapRef.current,
        [taskId]: {
          taskId,
          title,
          executor,
          startedAt: Date.now(),
          baseSeconds: dbSeconds,
        },
      };
      sync(next);
      setNow(Date.now());
    },
    [sync],
  );

  const stop = useCallback(
    async (taskId: string): Promise<void> => {
      const t = mapRef.current[taskId];
      if (!t) return;
      const endedAt = Date.now();
      const next = { ...mapRef.current };
      delete next[taskId];
      sync(next);
      await persistSession(t, endedAt, scheduleRef.current);
    },
    [sync],
  );

  const timers = useMemo<RunningTimer[]>(() => {
    return Object.values(map)
      .map((t) => ({
        taskId: t.taskId,
        title: t.title,
        executor: t.executor,
        startedAt: t.startedAt,
        seconds: t.baseSeconds + Math.floor((now - t.startedAt) / 1000),
      }))
      .sort((a, b) => b.startedAt - a.startedAt);
  }, [map, now]);

  const isRunning = useCallback(
    (taskId: string) => Boolean(map[taskId]),
    [map],
  );

  const executorOf = useCallback(
    (taskId: string) => map[taskId]?.executor ?? null,
    [map],
  );

  const secondsOf = useCallback(
    (taskId: string) => {
      const t = map[taskId];
      if (!t) return 0;
      return t.baseSeconds + Math.floor((now - t.startedAt) / 1000);
    },
    [map, now],
  );

  const offReason = useMemo(
    () => (schedule ? offWindowReason(new Date(now), schedule) : null),
    [schedule, now],
  );

  return (
    <TaskTimerContext.Provider
      value={{
        timers,
        isRunning,
        executorOf,
        secondsOf,
        start,
        stop,
        stopAll,
        schedule,
        offReason,
      }}
    >
      {children}
    </TaskTimerContext.Provider>
  );
}

export function useTaskTimer(): TaskTimerContextValue {
  return useContext(TaskTimerContext);
}
