/**
 * Tipos do módulo de Relatórios — leitura agregada sobre Tarefas, Reuniões e
 * Planejamentos (ProjectPlan) já existentes. Não introduz nenhuma entidade
 * nova: cada DTO aqui é uma VISÃO consolidada de dados que já vivem em
 * `tarefas`, `reunioes` e `jornada`.
 *
 * A "Jornada" do relatório reaproveita `JornadaDTO`/`getJornada` direto (ver
 * lib/jornada) — não duplicado aqui.
 */

import type { Priority, TaskStatus } from "@backend/lib/tarefas/types";
import type { MeetingStatus } from "@backend/lib/reunioes/types";
import type {
  ProjectComplexity,
  ProjectPlanStageCode,
  ProjectPlanStatus,
  TicketBillingKind,
  TicketStatus,
  TicketTriageState,
  TicketWorkKind,
} from "@prisma/client";
import type { BetaReserve } from "@backend/lib/tickets/project-link";
import type {
  ProjectOverallStatus,
  ProjectWarrantyViewDTO,
} from "@backend/lib/planejamentos/workspace";
import type { ReportGranularity } from "./period";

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
  /** Tempo total da tarefa (desde sempre). */
  trackedSeconds: number;
  /** Só o apontado no período do relatório. */
  periodSeconds: number;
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
  // Cada indicador conta o que ACONTECEU no período, cada um pela sua data
  // (ver `tarefas-report.ts`); todos respeitam os mesmos filtros.
  /** Criadas no período (`createdAt`). */
  totalCreated: number;
  /** Concluídas no período (`completedAt`) — mesma régua do gráfico. */
  done: number;
  /** Em aberto hoje, criadas até o fim do período. */
  inProgress: number;
  /** Em aberto hoje com prazo antes de hoje. */
  overdue: number;
  /** Canceladas no período (`cancelledAt`; antigas sem data: `updatedAt`). */
  cancelled: number;
  /** Estimativa das concluídas no período. */
  estimatedSeconds: number;
  /** Tempo total (desde sempre) das concluídas no período. */
  doneTrackedSeconds: number;
  /** Apontado no período (`TaskTimeEntry.startedAt`), qualquer tarefa do recorte. */
  trackedSeconds: number;
  /** `doneTrackedSeconds / estimatedSeconds * 100`, arredondado — null sem estimativas. */
  adherencePercent: number | null;
  // ---- Fase C3 ----
  /** `done / (done + inProgress) * 100` — null sem tarefas. */
  completionRatePercent: number | null;
  byStatus: ReportCountRow[];
  byAssignee: TaskGroupRow[];
  byProject: TaskGroupRow[];
  granularity: ReportGranularity;
  /** Criadas (por `createdAt`) × concluídas (por `completedAt`) no período. */
  evolution: TaskEvolutionPoint[];
  tasks: PaginatedResult<TarefaReportRow>;
}

export interface TaskGroupRow {
  /** userId/projectPlanId — `null` = sem responsável/sem projeto. */
  key: string | null;
  label: string;
  /** Criadas no período. Demais colunas: mesma régua dos cards. */
  total: number;
  done: number;
  pending: number;
  /** Estimativa das concluídas no período. */
  estimatedSeconds: number;
  /** Apontado no período. */
  trackedSeconds: number;
}

export interface TaskEvolutionPoint {
  key: string;
  label: string;
  created: number;
  completed: number;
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
  /** Projeto vinculado à reunião (Meeting.projectPlanId). */
  projectPlanId?: string;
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
  // ---- Fase C3 ----
  /** Tarefas com `Task.meetingId` nas reuniões filtradas — vínculo real,
   *  gravado quando a reunião gera as ações. */
  tasksGenerated: number;
  tasksGeneratedPending: number;
  /** Projetos distintos vinculados às reuniões (`Meeting.projectPlanId`). */
  relatedProjects: number;
  /** Projetos criados A PARTIR das reuniões (`ProjectPlan.meetingId`). */
  originatedProjects: number;
  byProject: ReportCountRow[];
  granularity: ReportGranularity;
  evolution: {
    key: string;
    label: string;
    count: number;
    durationSeconds: number;
  }[];
  meetings: PaginatedResult<ReuniaoReportRow>;
}

// ---------------------------------------------------------------------------
// Fase C3 — linhas genéricas
// ---------------------------------------------------------------------------

export interface ReportCountRow {
  /** Valor cru (status, id…) — `null` = "sem" (sem projeto, sem categoria). */
  key: string | null;
  label: string;
  count: number;
}

// ---------------------------------------------------------------------------
// Fase C3 — Tickets / SLA
// ---------------------------------------------------------------------------

export type TicketSlaState =
  | "WITHIN" // triado dentro do prazo
  | "OUTSIDE" // triado depois do prazo
  | "OVERDUE" // sem triagem, prazo vencido, chamado ainda ativo
  | "PENDING" // sem triagem, ainda no prazo
  | "NO_SLA"; // sem prazo registrado, ou encerrado sem triagem

export interface TicketReportRow {
  id: string;
  code: string;
  title: string;
  categoryLabel: string;
  status: TicketStatus;
  priority: Priority;
  workKind: TicketWorkKind | null;
  billingKind: TicketBillingKind;
  triageState: TicketTriageState;
  projectPlanId: string | null;
  projectName: string | null;
  createdAt: string;
  triageDueAt: string | null;
  triagedAt: string | null;
  slaState: TicketSlaState;
  /** SÓ admin — a chave nem existe para colaborador. */
  estimatedAmountCents?: number | null;
}

export interface TicketsSlaDTO {
  /** Triados com prazo registrado (base do %). */
  triagedWithSla: number;
  withinSla: number;
  outsideSla: number;
  withinPercent: number | null;
  /** Sem triagem, prazo vencido, chamado ainda ativo — agora. */
  overdueNow: number;
  pendingWithinSla: number;
  withoutSla: number;
  avgTriageSeconds: number | null;
  medianTriageSeconds: number | null;
}

export interface TicketsFinancialDTO {
  billableCount: number;
  billableEstimatedMinutes: number;
  billableEstimatedAmountCents: number;
}

export interface TicketsReportDTO {
  from: string;
  to: string;
  totals: {
    created: number;
    /** Resolvidos ou fechados (situação ATUAL dos criados no período). */
    concluded: number;
    open: number;
    cancelled: number;
  };
  byStatus: ReportCountRow[];
  byPriority: ReportCountRow[];
  byCategory: ReportCountRow[];
  byProject: ReportCountRow[];
  byWorkKind: ReportCountRow[];
  byBillingKind: ReportCountRow[];
  classification: {
    billable: number;
    betaBugs: number;
    warrantyBugs: number;
    improvements: number;
    nonBillableOther: number;
    pendingBilling: number;
  };
  sla: TicketsSlaDTO;
  granularity: ReportGranularity;
  /** Por data de ABERTURA: criados e, destes, quantos já estão concluídos. */
  evolution: {
    key: string;
    label: string;
    created: number;
    concluded: number;
  }[];
  /** `null` para colaborador — decidido no servidor. */
  financial: TicketsFinancialDTO | null;
  tickets: PaginatedResult<TicketReportRow>;
}

// ---------------------------------------------------------------------------
// Fase C3 — Projetos
// ---------------------------------------------------------------------------

/**
 * Horas do projeto já no formato da Fase D: baseline + adicional aprovado =
 * autorizado; executado; desvio contra o autorizado. HOJE o adicional é
 * sempre 0 (a aprovação de horas complementares ainda não existe) — o campo
 * existe para a Fase D preencher sem mudar a tela nem o PDF.
 */
export interface ProjectHoursBudgetDTO {
  baselineMinutes: number;
  approvedAdditionalMinutes: number;
  authorizedMinutes: number;
  executedMinutes: number;
  deviationMinutes: number;
  deviationPercent: number | null;
}

export interface ProjectReportRow {
  id: string;
  name: string;
  overallStatus: ProjectOverallStatus;
  currentStageCode: ProjectPlanStageCode | null;
  currentStageLabel: string | null;
  createdAt: string;
  /** Conclusão da última etapa, quando o projeto está concluído. */
  completedAt: string | null;
  progress: {
    plannedTaskCount: number;
    doneTaskCount: number;
    progressPercent: number | null;
  };
  hours: ProjectHoursBudgetDTO;
  /** Chamados de CORREÇÃO (vínculo aprovado) — nunca o chamado de origem. */
  tickets: {
    linkedTotal: number;
    inPeriod: number;
    betaBugsInPeriod: number;
    warrantyInPeriod: number;
    improvementsInPeriod: number;
  };
  betaReserve: BetaReserve;
  warranty: ProjectWarrantyViewDTO & {
    tickets: number;
    trackedSeconds: number;
  };
  /** SÓ admin — valor estimado dos chamados faturáveis abertos no período. */
  billableAmountInPeriodCents?: number;
}

export interface ProjectsReportDTO {
  from: string;
  to: string;
  totals: {
    listed: number;
    createdInPeriod: number;
    completedInPeriod: number;
    active: number;
    inBeta: number;
    inWarranty: number;
    warrantyEnded: number;
    completed: number;
  };
  byStage: ReportCountRow[];
  hours: ProjectHoursBudgetDTO;
  beta: {
    reserveMinutes: number;
    usedMinutes: number;
    remainingMinutes: number;
    overflowMinutes: number;
  };
  warranty: {
    active: number;
    ended: number;
    tickets: number;
    trackedSeconds: number;
  };
  financialVisible: boolean;
  projects: ProjectReportRow[];
}

// ---------------------------------------------------------------------------
// Fase C3 — Executivo
// ---------------------------------------------------------------------------

export interface ExecutiveReportDTO {
  from: string;
  to: string;
  /** `null` quando o espaço não tem a área Projetos. */
  projects: {
    active: number;
    inBeta: number;
    inWarranty: number;
    createdInPeriod: number;
    completedInPeriod: number;
    byStage: ReportCountRow[];
  } | null;
  tasks: {
    created: number;
    done: number;
    pending: number;
    overdue: number;
    cancelled: number;
    completionRatePercent: number | null;
  };
  /** `null` quando o espaço não tem chamados. */
  tickets: {
    created: number;
    concluded: number;
    open: number;
    cancelled: number;
    slaWithinPercent: number | null;
    overdueNow: number;
  } | null;
  hours: {
    /** Estimativa das tarefas criadas no período. */
    plannedSeconds: number;
    /** Executado nessas mesmas tarefas. */
    executedSeconds: number;
    deviationSeconds: number;
    deviationPercent: number | null;
    /** Tempo apontado no período (sessões da Jornada), qualquer tarefa. */
    registeredSeconds: number;
  };
  meetings: {
    count: number;
    durationSeconds: number;
    tasksGenerated: number;
  };
}
