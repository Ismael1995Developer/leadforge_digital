/**
 * Regras PURAS da área Projetos (MyFamily Fase C2) — sem Prisma, sem I/O.
 *
 * A tela consome o backend fechado no C1 (etapas, reserva do Beta, garantia,
 * faturabilidade dos chamados); este arquivo só decide APRESENTAÇÃO derivada
 * dessas regras: qual filtro um projeto satisfaz, o status geral, as horas
 * por etapa e o aviso de horas complementares. Nada aqui reclassifica
 * cobrança nem mexe em etapa.
 *
 * Importável no navegador: só depende de tipos do Prisma e das funções puras
 * de `stage-flow.ts`.
 */

import type {
  ProjectComplexity,
  ProjectPlanOrigin,
  ProjectPlanStageCode,
  ProjectPlanStageStatus,
  ProjectPlanStageTransitionKind,
  ProjectPlanStatus,
  TaskStageOutcome,
  TaskStatus,
  TicketBillingKind,
  TicketStatus,
  TicketTriageState,
  TicketWorkKind,
  MeetingStatus,
} from "@prisma/client";
import type { BetaReserve } from "@backend/lib/tickets/project-link";
import type { ProjectTemplateDTO } from "./templates";
import type { ProjectLifecycleDTO } from "./planning-lifecycle";
import {
  currentStage,
  STAGE_ORDER,
  warrantyWindow,
  type RemainingRequiredTasks,
  type StageSnapshot,
} from "./stage-flow";

// ---------------------------------------------------------------------------
// Filtros por etapa
// ---------------------------------------------------------------------------

export const PROJECT_STAGE_FILTERS = [
  "ALL",
  "PLANNING",
  "DEVELOPMENT",
  "QA",
  "BETA",
  "WARRANTY",
  "COMPLETED",
  "CANCELLED",
] as const;

export type ProjectStageFilter = (typeof PROJECT_STAGE_FILTERS)[number];

/**
 * Quais etapas ATUAIS cada filtro abrange — sempre por `code`, nunca pelo
 * rótulo exibido (que é livre para ser renomeado). "Planejamento" inclui o
 * BACKLOG: projeto recém-criado começa ali e ainda está sendo planejado.
 */
const FILTER_CODES: Record<
  Exclude<ProjectStageFilter, "ALL" | "COMPLETED" | "CANCELLED">,
  readonly ProjectPlanStageCode[]
> = {
  PLANNING: ["BACKLOG", "PLANNING"],
  DEVELOPMENT: ["DEVELOPMENT"],
  QA: ["QA"],
  BETA: ["BETA"],
  WARRANTY: ["WARRANTY"],
};

// ---------------------------------------------------------------------------
// Kanban (Fase C2.2)
// ---------------------------------------------------------------------------

export type KanbanMove =
  | { kind: "FORWARD" }
  | { kind: "BACKWARD" }
  | { kind: "INVALID"; reason: string };

/**
 * O que um arraste de card significa. Só vizinho: a etapa seguinte (avanço)
 * ou a imediatamente anterior (retorno, com justificativa). Pular etapa não
 * existe — nem aqui, nem no servidor, que é quem decide de fato.
 */
export function planKanbanMove(
  fromCode: ProjectPlanStageCode | null,
  toCode: ProjectPlanStageCode,
): KanbanMove {
  if (!fromCode) {
    return {
      kind: "INVALID",
      reason: "Projeto sem etapas: inicialize as etapas padrão primeiro.",
    };
  }
  const from = STAGE_ORDER.indexOf(fromCode);
  const to = STAGE_ORDER.indexOf(toCode);
  if (from < 0 || to < 0) {
    return { kind: "INVALID", reason: "Etapa desconhecida." };
  }
  if (to === from) return { kind: "INVALID", reason: "O card já está aqui." };
  if (to === from + 1) return { kind: "FORWARD" };
  if (to === from - 1) return { kind: "BACKWARD" };
  return {
    kind: "INVALID",
    reason:
      "Só dá para mover uma etapa por vez — para a seguinte ou para a anterior.",
  };
}

// ---------------------------------------------------------------------------
// Status geral
// ---------------------------------------------------------------------------

export type ProjectOverallStatus =
  | "IN_PROGRESS"
  | "IN_WARRANTY"
  | "WARRANTY_ENDED"
  | "COMPLETED"
  | "CANCELLED";

/**
 * Status geral a partir das ETAPAS — não do ciclo de revisão do planejamento
 * (`ProjectPlanStatus`), que é outro eixo. Cancelado vence tudo: as etapas
 * ficam como estavam, para a reativação voltar ao mesmo ponto.
 *
 * Concluído = todas as etapas concluídas ou dispensadas. Na etapa de
 * garantia, a própria janela decide entre "em garantia" e "garantia
 * encerrada" (a etapa só fecha quando alguém a conclui).
 */
export function projectOverallStatus(input: {
  stages: readonly StageSnapshot[];
  warrantyDaysSnapshot: number | null;
  now: Date;
  cancelled?: boolean;
}): ProjectOverallStatus {
  const { stages } = input;
  if (input.cancelled) return "CANCELLED";
  if (
    stages.length > 0 &&
    stages.every((s) => s.status === "DONE" || s.status === "SKIPPED")
  ) {
    return "COMPLETED";
  }
  if (currentStage(stages)?.code === "WARRANTY") {
    const window = warrantyWindow({
      betaCompletedAt:
        stages.find((s) => s.code === "BETA")?.completedAt ?? null,
      warrantyDaysSnapshot: input.warrantyDaysSnapshot,
      now: input.now,
    });
    if (window) return window.active ? "IN_WARRANTY" : "WARRANTY_ENDED";
  }
  return "IN_PROGRESS";
}

export function matchesStageFilter(
  filter: ProjectStageFilter,
  project: {
    currentStageCode: ProjectPlanStageCode | null;
    overallStatus: ProjectOverallStatus;
  },
): boolean {
  // Cancelado só aparece na própria aba — nem em "Todos" nem no Kanban,
  // onde arrastar um card cancelado seria recusado pelo servidor.
  if (filter === "CANCELLED") return project.overallStatus === "CANCELLED";
  if (project.overallStatus === "CANCELLED") return false;
  if (filter === "ALL") return true;
  if (filter === "COMPLETED") return project.overallStatus === "COMPLETED";
  // Projeto concluído não aparece como "em QA" só porque a última etapa
  // ficou registrada.
  if (project.overallStatus === "COMPLETED") return false;
  return (
    project.currentStageCode != null &&
    FILTER_CODES[filter].includes(project.currentStageCode)
  );
}

/** Contagem por filtro — calculada da mesma lista, nunca de outra query. */
export function countByStageFilter(
  projects: readonly {
    currentStageCode: ProjectPlanStageCode | null;
    overallStatus: ProjectOverallStatus;
  }[],
): Record<ProjectStageFilter, number> {
  const counts = Object.fromEntries(
    PROJECT_STAGE_FILTERS.map((f) => [f, 0]),
  ) as Record<ProjectStageFilter, number>;
  for (const p of projects) {
    for (const f of PROJECT_STAGE_FILTERS) {
      if (matchesStageFilter(f, p)) counts[f] += 1;
    }
  }
  return counts;
}

// ---------------------------------------------------------------------------
// Horas por etapa
// ---------------------------------------------------------------------------

/** Trabalho PLANEJADO de uma etapa (chamados nunca entram aqui). */
export interface StageWorkloadDTO {
  id: string;
  code: ProjectPlanStageCode;
  label: string;
  status: ProjectPlanStageStatus;
  startedAt: string | null;
  completedAt: string | null;
  /** Estimativa própria da etapa (PLANNING = planejamento, BETA = reserva). */
  estimatedMinutes: number | null;
  plannedTaskCount: number;
  doneTaskCount: number;
  plannedTaskEstimatedMinutes: number;
  plannedTaskTrackedSeconds: number;
  /** Gate (C2.2): tarefas planejadas obrigatórias desta etapa. */
  requiredTaskCount: number;
  requiredDoneCount: number;
  /** Obrigatórias nem concluídas nem canceladas — o que trava o avanço. */
  requiredOpenCount: number;
}

/** Tarefas planejadas do projeto sem etapa definida. */
export interface UnstagedWorkloadDTO {
  plannedTaskCount: number;
  doneTaskCount: number;
  plannedTaskEstimatedMinutes: number;
  plannedTaskTrackedSeconds: number;
}

/**
 * Estimativa de uma etapa: a estimativa PRÓPRIA quando existe (planejamento
 * e reserva do Beta são baseline aprovada), senão a soma das tarefas
 * planejadas nela.
 */
export function stageBaselineMinutes(stage: StageWorkloadDTO): number {
  return stage.estimatedMinutes ?? stage.plannedTaskEstimatedMinutes;
}

/**
 * Executado de uma etapa. No BETA, o consumo da reserva (horas REAIS dos
 * bugs vinculados no Beta) conta junto: a reserva É o orçamento aprovado da
 * etapa. Melhorias e garantia nunca entram — são ocorrências, não baseline.
 */
export function stageExecutedSeconds(
  stage: StageWorkloadDTO,
  betaBugTrackedSeconds: number,
): number {
  return (
    stage.plannedTaskTrackedSeconds +
    (stage.code === "BETA" ? betaBugTrackedSeconds : 0)
  );
}

/**
 * Fontes de horas REAIS que compõem o total do projeto. São conjuntos
 * disjuntos por construção: tarefa planejada tem `ticketId` nulo, e a tarefa
 * de um chamado só entra em `betaBugSeconds` se o chamado é BUG vinculado no
 * Beta.
 */
export interface ProjectExecutedSources {
  /** Tarefas planejadas de todas as etapas + sem etapa. */
  plannedTaskSeconds: number;
  /** Bugs vinculados no Beta = consumo da reserva. */
  betaBugSeconds: number;
}

/**
 * TOTAL executado do projeto — ponto ÚNICO desta soma.
 *
 * Soma FONTES, nunca linhas de tela. A linha Beta da aba Horas (reserva ×
 * consumo) e a ocorrência "Bugs Beta" são duas VISÕES das mesmas horas;
 * somar as duas contaria o mesmo lançamento duas vezes. Aqui cada fonte entra
 * uma vez: trabalho planejado + consumo da reserva do Beta (orçamento
 * aprovado). Melhorias (faturáveis à parte) e bugs de garantia ficam fora do
 * total e aparecem só como ocorrências.
 */
export function projectExecutedSeconds(
  sources: ProjectExecutedSources,
): number {
  return sources.plannedTaskSeconds + sources.betaBugSeconds;
}

export function projectPlannedHours(input: {
  stages: readonly StageWorkloadDTO[];
  unstaged: UnstagedWorkloadDTO;
  betaBugTrackedSeconds: number;
}): { estimatedMinutes: number; executedSeconds: number } {
  let estimatedMinutes = input.unstaged.plannedTaskEstimatedMinutes;
  let plannedTaskSeconds = input.unstaged.plannedTaskTrackedSeconds;
  for (const stage of input.stages) {
    estimatedMinutes += stageBaselineMinutes(stage);
    plannedTaskSeconds += stage.plannedTaskTrackedSeconds;
  }
  return {
    estimatedMinutes,
    executedSeconds: projectExecutedSeconds({
      plannedTaskSeconds,
      betaBugSeconds: input.betaBugTrackedSeconds,
    }),
  };
}

// ---------------------------------------------------------------------------
// Horas complementares (aviso — a aprovação é Fase D)
// ---------------------------------------------------------------------------

export interface ComplementaryHoursView {
  required: boolean;
  /** Bugs que o backend marcou com `complementaryHoursRequired`. */
  flaggedTicketCount: number;
  reserveRemainingMinutes: number;
  /** Estimativa ainda não executada dos bugs marcados. */
  additionalEstimateMinutes: number;
  /** Quanto passa da reserva: o que falta estimado + o que já estourou. */
  excessMinutes: number;
}

/**
 * Consolida o aviso a partir do que o backend já decidiu. Não marca nem
 * desmarca chamado nenhum e não vira cobrança: só soma para exibir.
 */
export function complementaryHoursView(input: {
  reserve: BetaReserve;
  flaggedTickets: readonly {
    estimatedMinutes: number | null;
    trackedSeconds: number;
  }[];
}): ComplementaryHoursView {
  const additionalEstimateMinutes = input.flaggedTickets.reduce(
    (sum, t) =>
      sum +
      Math.max(
        0,
        (t.estimatedMinutes ?? 0) - Math.round(t.trackedSeconds / 60),
      ),
    0,
  );
  const excessMinutes =
    Math.max(0, additionalEstimateMinutes - input.reserve.remainingMinutes) +
    input.reserve.overflowMinutes;
  return {
    required:
      input.flaggedTickets.length > 0 || input.reserve.overflowMinutes > 0,
    flaggedTicketCount: input.flaggedTickets.length,
    reserveRemainingMinutes: input.reserve.remainingMinutes,
    additionalEstimateMinutes,
    excessMinutes,
  };
}

// ---------------------------------------------------------------------------
// DTOs da área Projetos
// ---------------------------------------------------------------------------

export interface ProjectCurrentStageDTO {
  code: ProjectPlanStageCode;
  label: string;
  status: ProjectPlanStageStatus;
  /** Posição 1-based entre as etapas do projeto ("Etapa X de N"). */
  number: number;
}

/** Gate da etapa atual, para card, lista e detalhe (C2.2). */
export interface ProjectStageGateDTO {
  requiredTotal: number;
  requiredDone: number;
  /** > 0 = avanço bloqueado no backend. */
  requiredOpen: number;
  /** O que trava, com títulos e detalhe de QA/Beta (Rodada 4) — saída de
   *  `summarizeStageGate`, a MESMA que o backend devolve ao recusar. */
  remaining?: RemainingRequiredTasks;
}

export interface ProjectProgressDTO {
  /** Só tarefas PLANEJADAS: chamado relacionado nunca entra aqui. */
  plannedTaskCount: number;
  doneTaskCount: number;
  /** `null` quando não há tarefa planejada — nunca divide por zero. */
  progressPercent: number | null;
  estimatedMinutes: number;
  trackedSeconds: number;
}

export interface ProjectTicketTallyDTO {
  total: number;
  /** Bugs com vínculo aprovado na etapa BETA (consomem a reserva). */
  betaBugs: number;
  /** Melhorias vinculadas durante o Beta — faturáveis, fora da reserva. */
  betaImprovements: number;
  /** Bugs cobertos pela garantia. */
  warrantyBugs: number;
  /** Melhorias pedidas durante a garantia — faturáveis. */
  warrantyImprovements: number;
  /** Segundos REAIS gastos em bugs do Beta. */
  betaBugTrackedSeconds: number;
  /** Chamados que já sinalizaram necessidade de horas complementares. */
  complementaryHoursRequired: number;
}

/** Horas REAIS de chamados — ocorrências, separadas do baseline. */
export interface ProjectOccurrenceHoursDTO {
  betaBugSeconds: number;
  improvementSeconds: number;
  warrantyBugSeconds: number;
  warrantyTicketSeconds: number;
}

export interface ProjectWarrantyViewDTO {
  startAt: string | null;
  endAt: string | null;
  daysRemaining: number | null;
  status: "NOT_STARTED" | "ACTIVE" | "EXPIRED";
}

export interface ProjectCardDTO {
  id: string;
  name: string;
  objective: string | null;
  /** Cliente do projeto (Rodada 3) — `null` = projeto interno, sem cliente. */
  client: { id: string; companyName: string } | null;
  origin: ProjectPlanOrigin;
  planStatus: ProjectPlanStatus;
  complexity: ProjectComplexity | null;
  startDate: string; // YYYY-MM-DD
  endDate: string; // YYYY-MM-DD
  /** Prazo vencido com o projeto ainda não concluído. */
  overdue: boolean;
  overallStatus: ProjectOverallStatus;
  /** Presente só com o projeto cancelado. */
  cancellation: { cancelledAt: string; reason: string | null } | null;
  currentStage: ProjectCurrentStageDTO | null;
  /** 0 = projeto legado sem etapas (precisa inicializar). */
  stageCount: number;
  /** Gate da etapa atual; `null` sem etapas ou com o projeto concluído. */
  stageGate: ProjectStageGateDTO | null;
  progress: ProjectProgressDTO;
  /** Baseline planejado × executado (ver `projectPlannedHours`). */
  hours: { estimatedMinutes: number; executedSeconds: number };
  tickets: ProjectTicketTallyDTO;
  betaReserve: BetaReserve;
  warranty: ProjectWarrantyViewDTO;
}

export interface ProjectTaskRowDTO {
  id: string;
  title: string;
  status: TaskStatus;
  assigneeName: string | null;
  estimatedMinutes: number | null;
  trackedSeconds: number;
  dueDate: string | null;
  /** `null` = tarefa planejada sem etapa definida. */
  projectPlanStageId: string | null;
  /** Bloqueia a conclusão da etapa enquanto aberta (C2.2). */
  requiredForStageCompletion: boolean;
  /** Veredito de QA/Beta (Rodada 3) — `null` fora dessas etapas. */
  stageOutcome: TaskStageOutcome | null;
  /** Tentativa anterior quando esta Task é um reteste (Rodada 4). */
  retestOfTaskId: string | null;
  /** Reteste VIGENTE desta tentativa — presente = substituída no gate. */
  activeRetestTaskId: string | null;
}

export interface ProjectStageTransitionRowDTO {
  id: string;
  kind: ProjectPlanStageTransitionKind;
  fromCode: ProjectPlanStageCode | null;
  toCode: ProjectPlanStageCode | null;
  reason: string | null;
  actorName: string | null;
  createdAt: string;
}

export interface ProjectTicketRowDTO {
  id: string;
  code: string;
  subject: string | null;
  requesterName: string;
  status: TicketStatus;
  triageState: TicketTriageState;
  projectStageCodeAtLink: ProjectPlanStageCode | null;
  workKind: TicketWorkKind | null;
  billingKind: TicketBillingKind;
  estimatedMinutes: number | null;
  trackedSeconds: number;
  complementaryHoursRequired: boolean;
  taskId: string | null;
}

export interface ProjectMeetingRowDTO {
  id: string;
  title: string;
  status: MeetingStatus;
  startedAt: string;
  endedAt: string | null;
  durationSeconds: number;
}

export interface ProjectWorkspaceDetailDTO {
  project: ProjectCardDTO;
  /** Chamado que ORIGINOU o projeto — rastreabilidade, não correção. */
  originTicket: { id: string; code: string; subject: string | null } | null;
  /**
   * Portal público de chamados. `visible` é a decisão do admin; o projeto só
   * APARECE no select quando também `acceptsCorrectionNow` (Beta ou garantia
   * válida) — valor calculado no servidor, nunca na tela.
   */
  ticketPortal: { visible: boolean; acceptsCorrectionNow: boolean };
  stages: StageWorkloadDTO[];
  unstaged: UnstagedWorkloadDTO;
  occurrenceHours: ProjectOccurrenceHoursDTO;
  complementaryHours: ComplementaryHoursView;
  tasks: ProjectTaskRowDTO[];
  tickets: ProjectTicketRowDTO[];
  meetings: ProjectMeetingRowDTO[];
  /** Histórico de transições de etapa, mais recente primeiro (C2.2). */
  transitions: ProjectStageTransitionRowDTO[];
  /**
   * Definição BACKLOG + planejamento técnico (riscos, deps, fees, aprovação).
   * Nullable só se o projeto sumir entre as queries (não esperado).
   */
  lifecycle: ProjectLifecycleDTO | null;
}

export interface ProjectWorkspaceListDTO {
  filter: ProjectStageFilter;
  /** Quantos projetos cada filtro mostraria — para os chips. */
  counts: Record<ProjectStageFilter, number>;
  projects: ProjectCardDTO[];
}

/** Opções do formulário "Novo projeto" — tudo vem da configuração. */
export interface ProjectCreateOptionsDTO {
  planning: {
    defaultMinutes: number;
    maxMinutes: number;
    presetMinutes: number[];
  };
  betaReserve: { defaultMinutes: number; presetMinutes: number[] };
  /** Teto configurado da estimativa de UMA tarefa (minutos). */
  taskEstimateMaxMinutes: number;
  /** Modelos ATIVOS do espaço (C2.2) — servem só para criar. */
  templates: ProjectTemplateDTO[];
  /** Pré-selecionado: o padrão, ou o único ativo. */
  defaultTemplateId: string | null;
  /** Clientes DESTE tenant/espaço (Rodada 3) — select opcional de "Novo
   *  projeto". Lista vazia = espaço sem cliente cadastrado; projeto interno
   *  continua uma opção válida. */
  clients: { id: string; companyName: string }[];
}

/** Reunião que pode ser vinculada ao projeto (sem projeto, não cancelada). */
export interface LinkableMeetingDTO {
  id: string;
  title: string;
  status: MeetingStatus;
  startedAt: string;
}
