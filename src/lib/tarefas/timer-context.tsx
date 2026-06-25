"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from "react";

const LS_KEY = "lf_task_timer";

interface StoredTimer {
  taskId: string;
  startedAt: number;
  baseSeconds: number;
}

interface TaskTimerContextValue {
  activeTaskId: string | null;
  displaySeconds: number;
  start: (taskId: string, dbSeconds: number) => void;
  stop: () => Promise<void>;
}

const TaskTimerContext = createContext<TaskTimerContextValue>({
  activeTaskId: null,
  displaySeconds: 0,
  start: () => {},
  stop: async () => {},
});

function readStorage(): StoredTimer | null {
  try {
    const raw = localStorage.getItem(LS_KEY);
    if (!raw) return null;
    return JSON.parse(raw) as StoredTimer;
  } catch {
    return null;
  }
}

function writeStorage(data: StoredTimer | null): void {
  try {
    if (data) {
      localStorage.setItem(LS_KEY, JSON.stringify(data));
    } else {
      localStorage.removeItem(LS_KEY);
    }
  } catch {}
}

async function persistElapsed(taskId: string, seconds: number): Promise<void> {
  if (seconds <= 0) return;
  try {
    await fetch(`/api/painel/tarefas/${taskId}/tempo`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ addSeconds: seconds }),
    });
  } catch {}
}

export function TaskTimerProvider({
  children,
}: {
  children: React.ReactNode;
}) {
  const [stored, setStored] = useState<StoredTimer | null>(null);
  const [displaySeconds, setDisplaySeconds] = useState(0);
  const storedRef = useRef<StoredTimer | null>(null);

  // Hidrata do localStorage na montagem (client only)
  useEffect(() => {
    const s = readStorage();
    if (s) {
      storedRef.current = s;
      setStored(s);
      setDisplaySeconds(
        s.baseSeconds + Math.floor((Date.now() - s.startedAt) / 1000),
      );
    }
  }, []);

  // Tick global enquanto há timer ativo
  useEffect(() => {
    if (!stored) return;
    const id = setInterval(() => {
      const s = storedRef.current;
      if (!s) return;
      setDisplaySeconds(
        s.baseSeconds + Math.floor((Date.now() - s.startedAt) / 1000),
      );
    }, 500);
    return () => clearInterval(id);
  }, [stored]);

  const start = useCallback((taskId: string, dbSeconds: number) => {
    // Se outra tarefa está rodando, salva o tempo dela antes de trocar
    const prev = storedRef.current;
    if (prev && prev.taskId !== taskId) {
      const elapsed = Math.floor((Date.now() - prev.startedAt) / 1000);
      void persistElapsed(prev.taskId, elapsed);
    }
    const s: StoredTimer = {
      taskId,
      startedAt: Date.now(),
      baseSeconds: dbSeconds,
    };
    storedRef.current = s;
    writeStorage(s);
    setStored(s);
    setDisplaySeconds(dbSeconds);
  }, []);

  const stop = useCallback(async (): Promise<void> => {
    const s = storedRef.current;
    if (!s) return;
    const elapsed = Math.floor((Date.now() - s.startedAt) / 1000);
    storedRef.current = null;
    writeStorage(null);
    setStored(null);
    setDisplaySeconds(0);
    await persistElapsed(s.taskId, elapsed);
  }, []);

  return (
    <TaskTimerContext.Provider
      value={{
        activeTaskId: stored?.taskId ?? null,
        displaySeconds,
        start,
        stop,
      }}
    >
      {children}
    </TaskTimerContext.Provider>
  );
}

export function useTaskTimer(): TaskTimerContextValue {
  return useContext(TaskTimerContext);
}
