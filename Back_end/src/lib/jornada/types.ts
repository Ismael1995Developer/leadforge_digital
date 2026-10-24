/**
 * Tipos da análise de Jornada de Trabalho.
 *
 * Lê as sessões de cronômetro (TaskTimeEntry) e separa a jornada HUMANA real do
 * trabalho feito em paralelo por IA / sistemas / monitoramento. Módulo isolado e
 * autocontido — fácil de copiar/reutilizar entre espaços do LeadForge OS.
 */

import type {
  Executor,
  TaskStatus,
  TimeEntryOrigin,
} from "@backend/lib/tarefas/types";
import type { WeeklyTargetStatus } from "./weeklyTarget";

export type { WeeklyTargetStatus };

/**
 * Progresso de meta semanal (Fase 9.2) — sempre por `performedById + space`.
 * Compartilhado entre `JornadaDTO` (a pessoa filtrada, quando há uma) e
 * `JornadaPersonTotal` (cada pessoa em "Todos os colaboradores").
 */
export interface WeeklyTargetFields {
  /** Minutos/semana configurados em WorkSchedule — null = sem meta. */
  weeklyTargetMinutes: number | null;
  /** Minutos HUMAN já trabalhados na semana ATUAL (segunda–domingo, fuso da
   *  pessoa) — independente do período [from,to] filtrado no restante do DTO. */
  workedWeekMinutes: number;
  remainingMinutes: number | null;
  completionPercent: number | null;
  overtimeAgainstWeeklyTargetMinutes: number | null;
  targetStatus: WeeklyTargetStatus;
}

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

/** Sessão individual de cronômetro (para revisão/correção na Jornada). */
export interface JornadaSession {
  id: string;
  taskId: string;
  taskTitle: string;
  executor: Executor;
  /** ISO 8601. */
  startedAt: string;
  endedAt: string;
  seconds: number;
  /** Fechada automaticamente no fim do expediente. */
  autoStopped: boolean;
  /** Corrigida manualmente (com motivo). */
  edited: boolean;
  editReason: string | null;
  // ---- Fase 8.7 (UI de lançamento/correção manual) ----
  /** Regular/overtime (Fase 8.5) — ambos null = não classificado (histórico
   *  sem WorkSchedule na época, nunca recalculado com a atual). */
  regularSeconds: number | null;
  overtimeSeconds: number | null;
  /** Timer (Start/Stop) ou Manual — null = histórico anterior à Fase 8.6. */
  origin: TimeEntryOrigin | null;
  /** Quem EXECUTOU (Fase 8.6) — null pra AI/SYSTEM/MONITORING e histórico
   *  sem essa informação. Usado pra restringir a correção só a HUMAN na UI. */
  performedById: string | null;
  performedByName: string | null;
  /** Quem REGISTROU o lançamento, só quando diferente de quem executou (ex.:
   *  gestor lançando pra outra pessoa) — null quando irrelevante (o próprio
   *  executor registrou, ou não há evidência). */
  createdByName: string | null;
}

/**
 * Total acumulado por PESSOA no período (Fase 9.1) — só quem de fato
 * EXECUTOU (HUMAN com `performedById` resolvido). Entrada histórica HUMAN
 * sem `performedById` (anterior à Fase 8.6) entra nos totais gerais do
 * `JornadaDTO` mas não é atribuível a ninguém aqui — não inventamos executor.
 */
export interface JornadaPersonTotal extends WeeklyTargetFields {
  userId: string;
  name: string;
  totalSeconds: number;
  regularSeconds: number;
  overtimeSeconds: number;
  unclassifiedSeconds: number;
  /** Nº de tarefas distintas com tempo desta pessoa no período. */
  taskCount: number;
  /** Nº de sessões/lançamentos desta pessoa no período. */
  sessionCount: number;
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

export interface JornadaDTO extends WeeklyTargetFields {
  // Os campos de WeeklyTargetFields aqui no topo (Fase 9.2) valem pra pessoa
  // filtrada (`userId` passado a getJornada) — em "Todos os colaboradores"
  // (sem userId) não há UMA pessoa pra reportar, então ficam no default
  // NO_TARGET; o resumo por pessoa vive em `byUser[].weeklyTargetMinutes`
  // etc. abaixo.
  /** Intervalo analisado (YYYY-MM-DD, inclusivo). */
  from: string;
  to: string;
  /** O intervalo [from,to] contém o dia de hoje (no fuso de referência do
   *  relatório). A meta semanal é sempre da semana ATUAL: fora disso a tela
   *  a esconde, para não exibi-la como se fosse do período filtrado. Os
   *  campos da meta seguem preenchidos para os demais consumidores. */
  weeklyTargetInPeriod: boolean;
  /** Soma de TODAS as sessões. */
  totalSeconds: number;
  /** Jornada humana (apenas executor HUMAN) — regular + overtime + unclassified. */
  humanSeconds: number;
  /** Fase 8.5: parcela de `humanSeconds` dentro da janela efetiva de trabalho. */
  humanRegularSeconds: number;
  /** Fase 8.5: parcela de `humanSeconds` fora da janela (antes/depois do
   *  expediente, dia não trabalhado, durante um break). */
  humanOvertimeSeconds: number;
  /** Fase 8.5: sessões HUMAN sem classificação (histórico anterior à Fase
   *  8.5, ou lançamento manual via addTrackedSeconds) — nunca escondido nem
   *  recalculado com a WorkSchedule atual. */
  humanUnclassifiedSeconds: number;
  /** Trabalho assistido (IA + Sistema + Monitoramento). */
  assistedSeconds: number;
  /** Soma do tempo estimado das tarefas com lançamento no período. */
  estimatedSeconds: number;
  byExecutor: ExecutorTotal[];
  /** Fase 9.1 — totais por pessoa (HUMAN atribuível), pra "Todos os
   *  colaboradores" separar cada um em vez de somar tudo num "Eu (humano)"
   *  genérico. Só quem executou no período (ver `JornadaPersonTotal`). */
  byUser: JornadaPersonTotal[];
  byDay: JornadaDay[];
  byTask: JornadaTaskRow[];
  /** Sessões individuais recentes (para revisão/correção), mais novas primeiro. */
  sessions: JornadaSession[];
  /** Nº de tarefas distintas com tempo no período. */
  taskCount: number;
  /** Nº total de sessões. */
  sessionCount: number;
  /** Dias com qualquer trabalho humano (para a média diária). */
  daysWithWork: number;
}
