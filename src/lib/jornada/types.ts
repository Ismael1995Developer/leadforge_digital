/**
 * Tipos da análise de Jornada de Trabalho.
 *
 * Lê as sessões de cronômetro (TaskTimeEntry) e separa a jornada HUMANA real do
 * trabalho feito em paralelo por IA / sistemas / monitoramento. Módulo isolado e
 * autocontido — fácil de copiar/reutilizar entre espaços do LeadForge OS.
 */

import type { Executor, TaskStatus } from "@/lib/tarefas/types";

/** Total acumulado por executor no período. */
export interface ExecutorTotal {
  executor: Executor;
  seconds: number;
  /** Nº de sessões (Start→Stop) daquele executor. */
  sessions: number;
}

/** Ponto diário (para o gráfico de barras humano × assistido). */
export interface JornadaDay {
  /** YYYY-MM-DD. */
  date: string;
  /** Dia do mês (rótulo curto). */
  day: number;
  humanSeconds: number;
  assistedSeconds: number;
  totalSeconds: number;
}

/** Linha por tarefa: estimado × executado e quem executou. */
export interface JornadaTaskRow {
  taskId: string;
  title: string;
  status: TaskStatus;
  estimatedMinutes: number | null;
  seconds: number;
  /** Segundos por executor (todos os 4, mesmo zero). */
  byExecutor: Record<Executor, number>;
}

export interface JornadaDTO {
  /** Intervalo analisado (YYYY-MM-DD, inclusivo). */
  from: string;
  to: string;
  /** Soma de TODAS as sessões. */
  totalSeconds: number;
  /** Jornada humana (apenas executor HUMAN). */
  humanSeconds: number;
  /** Trabalho assistido (IA + Sistema + Monitoramento). */
  assistedSeconds: number;
  /** Soma do tempo estimado das tarefas com lançamento no período. */
  estimatedSeconds: number;
  byExecutor: ExecutorTotal[];
  byDay: JornadaDay[];
  byTask: JornadaTaskRow[];
  /** Nº de tarefas distintas com tempo no período. */
  taskCount: number;
  /** Nº total de sessões. */
  sessionCount: number;
  /** Dias com qualquer trabalho humano (para a média diária). */
  daysWithWork: number;
}
