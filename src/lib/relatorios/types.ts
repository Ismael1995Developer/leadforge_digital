/**
 * Tipos do módulo de Relatórios — leitura agregada sobre Tarefas, Reuniões e
 * Planejamentos (ProjectPlan) já existentes. Não introduz nenhuma entidade
 * nova: cada DTO aqui é uma VISÃO consolidada de dados que já vivem em
 * `tarefas`, `reunioes` e `jornada`.
 *
 * A "Jornada" do relatório reaproveita `JornadaDTO`/`getJornada` direto (ver
 * lib/jornada) — não duplicado aqui.
 */

import type { Priority, TaskStatus } from "@/lib/tarefas/types";
import type { MeetingStatus } from "@/lib/reunioes/types";
import type { ProjectComplexity, ProjectPlanStatus } from "@prisma/client";

export interface Pagination {
  page: number;
  pageSize: number;
}

export interface PaginatedResult<T> extends Pagination {
  items: T[];
  total: number;
}

// ---------------------------------------------------------------------------
// Relatório de Tarefas
// ---------------------------------------------------------------------------

/** Filtros aceitos pelo relatório de Tarefas — período sempre por `createdAt`
 *  ("total criado" no período), os demais campos refinam o MESMO conjunto. */
export interface TarefasReportFilters extends Pagination {
  from: string;
  to: string;
  status?: TaskStatus;
  assigneeId?: string;
  priority?: Priority;
  projectPlanId?: string;
}

export interface TarefaReportRow {
  id: string;
  title: string;
  status: TaskStatus;
  priority: Priority;
  assigneeName: string | null;
  dueDate: string | null;
  estimatedMinutes: number | null;
  trackedSeconds: number;
  /** Título da reunião de origem, quando a tarefa veio de "Gerar ações da
   *  reunião" — null quando criada manualmente. */
  meetingTitle: string | null;
  /** Nome do planejamento de projeto associado (Task.projectPlanId), quando
   *  houver. */
  projectPlanName: string | null;
}

export interface TarefasReportDTO {
  from: string;
  to: string;
  /** Tamanho do conjunto filtrado (criadas no período + demais filtros). */
  totalCreated: number;
  done: number;
  inProgress: number;
  overdue: number;
  cancelled: number;
  estimatedSeconds: number;
  trackedSeconds: number;
  /** `trackedSeconds / estimatedSeconds * 100`, arredondado — null sem estimativas. */
  adherencePercent: number | null;
  tasks: PaginatedResult<TarefaReportRow>;
}

// ---------------------------------------------------------------------------
// Relatório de Planejamentos (ProjectPlan)
// ---------------------------------------------------------------------------

export interface PlanejamentosReportFilters extends Pagination {
  /** Período opcional por `startDate` do plano — omitido = todos. */
  from?: string;
  to?: string;
  /** Um planejamento específico (tela de detalhe) — mesma função/agregação
   *  da listagem, só filtrada a 1 registro; tenant/space continuam vindo do
   *  escopo da sessão, nunca deste parâmetro. */
  planId?: string;
}

export interface PlanejamentoReportRow {
  id: string;
  name: string;
  startDate: string;
  endDate: string;
  /** Duração do plano em dias corridos (endDate - startDate, inclusive). */
  durationDays: number;
  /** Ciclo de vida (MyFamily): IN_PROGRESS → IN_REVIEW (automático, quando a
   *  última Task ativa é concluída) → APPROVED (só ação explícita). */
  status: ProjectPlanStatus;
  /** ISO 8601 — quando entrou em IN_REVIEW pela última vez. */
  reviewedAt: string | null;
  /** ISO 8601 — quando foi aprovado (status === APPROVED). */
  completedAt: string | null;
  taskCount: number;
  doneCount: number;
  pendingCount: number;
  overdueCount: number;
  /** `doneCount / taskCount * 100`, arredondado — null sem tarefas. */
  progressPercent: number | null;
  /** SUM(Task.estimatedMinutes) das tarefas do plano — estimativa ATUAL,
   *  nunca confundir com `plannedEstimatedMinutes` (baseline persistida). */
  estimatedMinutes: number;
  trackedSeconds: number;
  /** Sugestão aplicada na criação (ou null — planos antigos/sem escolha).
   *  Nunca inferida aqui a partir de nenhum outro campo. */
  complexity: ProjectComplexity | null;
  /** Baseline aprovada no planejamento, em minutos — valor PERSISTIDO na
   *  criação do plano, nunca recalculado a partir de `complexity` na
   *  leitura. Null = plano antigo ou criado sem baseline. */
  plannedEstimatedMinutes: number | null;
  /** Reunião que originou o plano (sempre existe — ProjectPlan.meetingId é
   *  obrigatório — mas o título some se a reunião foi excluída). */
  meetingTitle: string | null;
}

export interface PlanejamentosReportDTO {
  from: string | null;
  to: string | null;
  plans: PaginatedResult<PlanejamentoReportRow>;
}

// ---------------------------------------------------------------------------
// Relatório de Reuniões
// ---------------------------------------------------------------------------

export interface ReunioesReportFilters extends Pagination {
  from: string;
  to: string;
  status?: MeetingStatus;
  /** Quem conduziu a reunião (Meeting.createdById). */
  responsavelId?: string;
}

export interface ReuniaoReportRow {
  id: string;
  title: string;
  status: MeetingStatus;
  startedAt: string;
  endedAt: string | null;
  durationSeconds: number;
  responsavelName: string | null;
  /** Resposta à pergunta "Participantes" do template, quando o template a
   *  tinha (os 3 built-ins têm; um custom pode não ter) — null quando ausente. */
  participantes: string | null;
  tasksGenerated: number;
  /** Tarefas geradas por esta reunião que ainda não estão concluídas/canceladas. */
  pendingTasks: number;
  planGenerated: boolean;
}

export interface ReunioesReportDTO {
  from: string;
  to: string;
  totalMeetings: number;
  totalDurationSeconds: number;
  byStatus: Record<MeetingStatus, number>;
  meetings: PaginatedResult<ReuniaoReportRow>;
}
