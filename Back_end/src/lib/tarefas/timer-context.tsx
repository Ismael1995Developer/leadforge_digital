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
import { offWindowReason } from "@backend/lib/usuarios/schedule";
import type { WorkScheduleDTO } from "@backend/lib/usuarios/types";
import type { SpaceId } from "@backend/lib/spaces/config";

/**
 * Cronômetros de tarefa — sessão ativa persistida no BACKEND (Fase 8.2).
 *
 * Start grava `TaskActiveSession` com o relógio do SERVIDOR e só então o
 * contador visual começa a rodar; Stop lê essa sessão no servidor (relógio do
 * servidor de novo), calcula a duração, vira `TaskTimeEntry` e incrementa
 * `Task.trackedSeconds` — tudo numa transação. Fechar a aba, recarregar ou
 * trocar de dispositivo não apaga mais o timer em andamento: na montagem,
 * este provider busca as sessões ativas do espaço e reconstrói o estado.
 *
 * Várias atividades ainda podem rodar ao mesmo tempo (você + IA + sistema),
 * uma por tarefa — só `executor: HUMAN` é exclusivo por usuário (o backend
 * fecha automaticamente outra sessão HUMAN sua em outra tarefa ao iniciar uma
 * nova; ver `startTimerSession`). `startSolo` (uso: reunião) continua parando
 * TUDO antes de iniciar só a própria.
 *
 * Nesta fase o cronômetro roda 24h — nenhuma regra de horário comercial mata
 * ou impede o timer (isso ficou só no aviso informativo `offReason`).
 */

interface ActiveTimer {
  taskId: string;
  title: string;
  executor: Executor;
  /** Epoch ms — sempre convertido do `startedAt` ISO devolvido pelo servidor. */
  startedAt: number;
  /** `Task.trackedSeconds` confirmado pelo servidor no Start/recuperação. */
  baseSeconds: number;
  userId: string;
  userName: string;
  space: SpaceId;
}

type TimerMap = Record<string, ActiveTimer>;

export interface RunningTimer {
  taskId: string;
  title: string;
  executor: Executor;
  startedAt: number;
  /** Segundos ao vivo: base (confirmada pelo servidor) + decorrido. */
  seconds: number;
  userId: string;
  userName: string;
  /** HUMAN de outra pessoa: só visualização — Stop continua proibido no backend. */
  canStop: boolean;
  /** Espaço da tarefa: o dock lista também os seus de outros espaços. */
  space: SpaceId;
}

interface TaskTimerContextValue {
  /** Timers atualmente em andamento (ordenados pelo mais recente). */
  timers: RunningTimer[];
  isRunning: (taskId: string) => boolean;
  executorOf: (taskId: string) => Executor | null;
  /** Segundos ao vivo do timer da tarefa (0 se não estiver rodando). */
  secondsOf: (taskId: string) => number;
  /** Total acumulado conhecido da tarefa nesta sessão (atualizado ao parar).
   *  undefined quando não houve cronômetro nesta sessão — o card usa o valor
   *  vindo do banco. Garante que o tempo "soma" na UI sem recarregar o quadro. */
  totalOf: (taskId: string) => number | undefined;
  /** `dbSeconds` é ignorado (mantido só por compatibilidade de assinatura) —
   *  o total-base agora vem sempre confirmado pelo servidor na resposta do
   *  Start. Start é assíncrono internamente; não lança, só não reflete nada
   *  na tela se a chamada falhar (o usuário pode tentar de novo). */
  start: (
    taskId: string,
    dbSeconds: number,
    executor?: Executor,
    title?: string,
  ) => void;
  /** Pausa/salva TODOS os timers em andamento e inicia só este (uso: reunião). */
  startSolo: (taskId: string, title?: string) => Promise<void>;
  stop: (taskId: string) => Promise<void>;
  stopAll: () => Promise<void>;
  /** Horário de trabalho do usuário logado (null se não definido). */
  schedule: WorkScheduleDTO | null;
  /** Motivo de estar fora do expediente agora (almoço, etc.) — informativo
   *  apenas nesta fase, não impede nem interrompe o cronômetro. */
  offReason: string | null;
}

/**
 * O que muda a cada segundo (relógio) fica num contexto separado do que só
 * muda quando um timer começa/para (Feature-045.2). Assim um cartão que só
 * precisa saber "está rodando?" não re-renderiza a cada tique; só quem mostra
 * o tempo ao vivo (`useTimerSeconds`, o dock, a sala de reunião) re-renderiza.
 */
type TaskTimerClockValue = Pick<
  TaskTimerContextValue,
  "timers" | "secondsOf" | "offReason"
>;
export type TaskTimerActions = Omit<
  TaskTimerContextValue,
  keyof TaskTimerClockValue
>;

const TaskTimerContext = createContext<TaskTimerActions>({
  isRunning: () => false,
  executorOf: () => null,
  totalOf: () => undefined,
  start: () => {},
  startSolo: async () => {},
  stop: async () => {},
  stopAll: async () => {},
  schedule: null,
});

const TaskTimerClockContext = createContext<TaskTimerClockValue>({
  timers: [],
  secondsOf: () => 0,
  offReason: null,
});

interface ActiveSessionResponse {
  taskId: string;
  taskTitle: string;
  executor: Executor;
  startedAt: string;
  baseSeconds: number;
  userId: string;
  userName: string;
  space: SpaceId;
}

function sessionCanStop(
  session: Pick<ActiveSessionResponse, "executor" | "userId">,
  currentUserId: string,
): boolean {
  return session.executor !== "HUMAN" || session.userId === currentUserId;
}

interface StartResponse {
  taskId: string;
  executor: Executor;
  startedAt: string;
  baseSeconds: number;
  preempted: { taskId: string; trackedSeconds: number } | null;
}

interface StopResponse {
  taskId: string;
  stopped: boolean;
  seconds: number;
  trackedSeconds: number;
}

/** `null` = falha ao buscar (rede ou HTTP não-2xx) — distinto de "lista
 *  vazia de verdade" (`[]`), pra quem reconcilia saber se pode confiar no
 *  resultado ou deve preservar o estado local e tentar de novo depois. */
async function fetchActiveSessions(): Promise<ActiveSessionResponse[] | null> {
  try {
    const res = await fetch("/api/painel/tarefas/timers/ativos");
    if (!res.ok) return null;
    const data = (await res.json().catch(() => null)) as {
      sessions?: ActiveSessionResponse[];
    } | null;
    if (!data) return null;
    return data.sessions ?? [];
  } catch {
    return null;
  }
}

/** Busca o `trackedSeconds` atual da tarefa no servidor — usado na
 *  reconciliação periódica quando uma sessão some da lista de ativas (ex.:
 *  auto-pausa) pra saber o novo total sem esperar um reload da página. */
async function fetchTaskTrackedSeconds(taskId: string): Promise<number | null> {
  try {
    const res = await fetch(`/api/painel/tarefas/${taskId}`);
    if (!res.ok) return null;
    const data = (await res.json().catch(() => null)) as {
      task?: { trackedSeconds?: number };
    } | null;
    return data?.task?.trackedSeconds ?? null;
  } catch {
    return null;
  }
}

async function requestStart(
  taskId: string,
  executor: Executor,
): Promise<StartResponse | null> {
  try {
    const res = await fetch(`/api/painel/tarefas/${taskId}/timer/start`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ executor }),
    });
    if (!res.ok) return null;
    return (await res.json()) as StartResponse;
  } catch {
    return null;
  }
}

async function requestStop(taskId: string): Promise<StopResponse | null> {
  try {
    const res = await fetch(`/api/painel/tarefas/${taskId}/timer/stop`, {
      method: "POST",
    });
    if (!res.ok) return null;
    return (await res.json()) as StopResponse;
  } catch {
    return null;
  }
}

export function TaskTimerProvider({
  children,
  schedule = null,
  currentUserId,
  activeSpace,
}: {
  children: React.ReactNode;
  schedule?: WorkScheduleDTO | null;
  /** Usuário logado — para marcar `canStop` e filtrar `stopAll`. */
  currentUserId: string;
  /** Espaço em que o painel está — o Start grava a sessão nele. */
  activeSpace: SpaceId;
}) {
  const [map, setMap] = useState<TimerMap>({});
  const [now, setNow] = useState(() => Date.now());
  const mapRef = useRef<TimerMap>({});
  const currentUserIdRef = useRef(currentUserId);
  currentUserIdRef.current = currentUserId;
  const activeSpaceRef = useRef(activeSpace);
  activeSpaceRef.current = activeSpace;

  // Total acumulado conhecido por tarefa (segundos confirmados pelo
  // servidor). Mantido em memória para o tempo "somar" na hora ao
  // pausar/retomar, sem recarregar o quadro.
  const [totals, setTotals] = useState<Record<string, number>>({});
  const totalsRef = useRef<Record<string, number>>({});

  const setTotal = useCallback((taskId: string, total: number) => {
    const next = { ...totalsRef.current, [taskId]: total };
    totalsRef.current = next;
    setTotals(next);
  }, []);

  const applyResults = useCallback(
    (results: ({ taskId: string; total: number } | null)[]) => {
      let changed = false;
      const next = { ...totalsRef.current };
      for (const r of results) {
        if (r) {
          next[r.taskId] = r.total;
          changed = true;
        }
      }
      if (changed) {
        totalsRef.current = next;
        setTotals(next);
      }
    },
    [],
  );

  const sync = useCallback((next: TimerMap) => {
    mapRef.current = next;
    setMap(next);
  }, []);

  // Recuperação: busca as sessões ativas do espaço no servidor assim que o
  // provider monta (abrir/recarregar o painel) — fechar a aba ou trocar de
  // dispositivo não perde mais o timer, porque a fonte da verdade nunca foi
  // o browser. Repete ao trocar de espaço: a troca não remonta o provider, e
  // a lista do espaço novo (com os seus de outros espaços) vale na hora.
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const sessions = await fetchActiveSessions();
      if (cancelled || !sessions) return;
      const next: TimerMap = {};
      for (const s of sessions) {
        next[s.taskId] = {
          taskId: s.taskId,
          title: s.taskTitle,
          executor: s.executor,
          startedAt: new Date(s.startedAt).getTime(),
          baseSeconds: s.baseSeconds,
          userId: s.userId,
          userName: s.userName,
          space: s.space,
        };
      }
      mapRef.current = next;
      setMap(next);
      const nextTotals = { ...totalsRef.current };
      for (const s of sessions) nextTotals[s.taskId] = s.baseSeconds;
      totalsRef.current = nextTotals;
      setTotals(nextTotals);
      setNow(Date.now());
    })();
    return () => {
      cancelled = true;
    };
  }, [activeSpace]);

  // Tick global (1s) só pro relógio visual enquanto houver timer rodando —
  // nesta fase não há mais auto-pausa por horário comercial: o cronômetro
  // roda 24h, o backend é quem decide se algum dia isso vira "hora extra".
  const hasActive = Object.keys(map).length > 0;
  useEffect(() => {
    if (!hasActive) return;
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [hasActive]);

  // Re-sincronização periódica (sempre): lista do espaço inteiro — colega/IA
  // que inicia ou para aparece sem F5; auto-pausa no backend também some.
  // Servidor é a fonte da verdade, inclusive lista vazia.
  //
  // `sessions === null` (falha de rede/HTTP) preserva o estado local e
  // tenta de novo no próximo ciclo. Tarefa que sumiu (auto-pausa / stop
  // remoto) busca `trackedSeconds` atualizado pra `totalOf`.
  useEffect(() => {
    let cancelled = false;
    const reconcile = async () => {
      const sessions = await fetchActiveSessions();
      if (cancelled || !sessions) return;

      const previousTaskIds = Object.keys(mapRef.current);
      const next: TimerMap = {};
      for (const s of sessions) {
        next[s.taskId] = {
          taskId: s.taskId,
          title: s.taskTitle,
          executor: s.executor,
          startedAt: new Date(s.startedAt).getTime(),
          baseSeconds: s.baseSeconds,
          userId: s.userId,
          userName: s.userName,
          space: s.space,
        };
      }
      sync(next);

      const nextTotals = { ...totalsRef.current };
      let totalsChanged = false;
      for (const s of sessions) {
        nextTotals[s.taskId] = s.baseSeconds;
        totalsChanged = true;
      }

      const closedElsewhere = previousTaskIds.filter((id) => !next[id]);
      if (closedElsewhere.length > 0) {
        const updated = await Promise.all(
          closedElsewhere.map(async (taskId) => ({
            taskId,
            total: await fetchTaskTrackedSeconds(taskId),
          })),
        );
        if (!cancelled) {
          for (const u of updated) {
            if (u.total != null) {
              nextTotals[u.taskId] = u.total;
              totalsChanged = true;
            }
          }
        }
      }

      if (totalsChanged && !cancelled) {
        totalsRef.current = nextTotals;
        setTotals(nextTotals);
      }
    };
    const id = setInterval(() => {
      void reconcile();
    }, 60_000);
    return () => {
      cancelled = true;
      clearInterval(id);
    };
  }, [sync]);

  const stop = useCallback(
    async (taskId: string): Promise<void> => {
      const active = mapRef.current[taskId];
      if (!active) return;
      if (!sessionCanStop(active, currentUserIdRef.current)) return;
      const next = { ...mapRef.current };
      delete next[taskId];
      sync(next);
      const res = await requestStop(taskId);
      if (res) applyResults([{ taskId, total: res.trackedSeconds }]);
    },
    [sync, applyResults],
  );

  const stopAll = useCallback(async (): Promise<void> => {
    const mine = Object.values(mapRef.current).filter((t) =>
      sessionCanStop(t, currentUserIdRef.current),
    );
    if (mine.length === 0) return;
    const next = { ...mapRef.current };
    for (const t of mine) delete next[t.taskId];
    sync(next);
    const results = await Promise.all(
      mine.map(async ({ taskId }) => {
        const res = await requestStop(taskId);
        return res ? { taskId, total: res.trackedSeconds } : null;
      }),
    );
    applyResults(results);
  }, [sync, applyResults]);

  const start = useCallback(
    (
      taskId: string,
      _dbSeconds: number,
      executor: Executor = "HUMAN",
      title = "Tarefa",
    ) => {
      // Não reinicia se já estiver rodando localmente — evita disparo
      // duplo (double-click) antes da resposta do servidor voltar. O
      // servidor também é idempotente por conta própria (mesma tarefa já
      // com sessão ativa devolve ela sem alterar nada).
      if (mapRef.current[taskId]) return;
      void (async () => {
        const res = await requestStart(taskId, executor);
        if (!res) return;
        const next = { ...mapRef.current };
        // Preempção: outra tarefa HUMAN deste usuário foi fechada pelo
        // servidor pra abrir esta (regra: só 1 HUMAN ativo por usuário).
        if (res.preempted) delete next[res.preempted.taskId];
        next[taskId] = {
          taskId,
          title,
          executor: res.executor,
          startedAt: new Date(res.startedAt).getTime(),
          baseSeconds: res.baseSeconds,
          userId: currentUserIdRef.current,
          userName: "Você",
          space: activeSpaceRef.current,
        };
        sync(next);
        setTotal(taskId, res.baseSeconds);
        if (res.preempted)
          setTotal(res.preempted.taskId, res.preempted.trackedSeconds);
      })();
    },
    [sync, setTotal],
  );

  // Inicia SÓ este timer: pausa/salva todos os outros antes (uso: reunião,
  // que deve ser a única atividade cronometrada enquanto acontece).
  const startSolo = useCallback(
    async (taskId: string, title = "Reunião"): Promise<void> => {
      await stopAll();
      start(taskId, 0, "HUMAN", title);
    },
    [stopAll, start],
  );

  const timers = useMemo<RunningTimer[]>(() => {
    return Object.values(map)
      .map((t) => ({
        taskId: t.taskId,
        title: t.title,
        executor: t.executor,
        startedAt: t.startedAt,
        seconds: t.baseSeconds + Math.floor((now - t.startedAt) / 1000),
        userId: t.userId,
        userName: t.userName,
        canStop: sessionCanStop(t, currentUserId),
        space: t.space,
      }))
      .sort((a, b) => b.startedAt - a.startedAt);
  }, [map, now, currentUserId]);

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

  const totalOf = useCallback(
    (taskId: string): number | undefined => totals[taskId],
    [totals],
  );

  const offReason = useMemo(
    () => (schedule ? offWindowReason(new Date(now), schedule) : null),
    [schedule, now],
  );

  const actions = useMemo<TaskTimerActions>(
    () => ({
      isRunning,
      executorOf,
      totalOf,
      start,
      startSolo,
      stop,
      stopAll,
      schedule,
    }),
    [isRunning, executorOf, totalOf, start, startSolo, stop, stopAll, schedule],
  );
  const clock = useMemo<TaskTimerClockValue>(
    () => ({ timers, secondsOf, offReason }),
    [timers, secondsOf, offReason],
  );

  return (
    <TaskTimerContext.Provider value={actions}>
      <TaskTimerClockContext.Provider value={clock}>
        {children}
      </TaskTimerClockContext.Provider>
    </TaskTimerContext.Provider>
  );
}

/** Tudo, inclusive o relógio: re-renderiza a cada segundo com timer ativo. */
export function useTaskTimer(): TaskTimerContextValue {
  return {
    ...useContext(TaskTimerContext),
    ...useContext(TaskTimerClockContext),
  };
}

/** Só estado e ações: não re-renderiza com o tique do relógio. */
export function useTaskTimerActions(): TaskTimerActions {
  return useContext(TaskTimerContext);
}

/** Segundos ao vivo da tarefa (0 se parada): re-renderiza a cada segundo. */
export function useTimerSeconds(taskId: string): number {
  return useContext(TaskTimerClockContext).secondsOf(taskId);
}
