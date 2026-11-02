/**
 * Tipos compartilhados do módulo de Tarefas/Kanban (LeadForge OS — Fase 1).
 */

import type {
  Task,
  TaskStatus,
  Priority,
  ApprovalType,
  TaskType,
  FollowUpResult,
  TaskRecurrence,
  TaskCategory,
  TaskWorkContext,
  TimeEntryOrigin,
  ProjectPlanStageCode,
  TaskStageOutcome,
} from "@prisma/client";
import type { SpaceId } from "@backend/lib/spaces/config";

export type {
  TaskStatus,
  Priority,
  ApprovalType,
  TaskType,
  FollowUpResult,
  TaskRecurrence,
  TaskCategory,
  TaskWorkContext,
  TimeEntryOrigin,
  ProjectPlanStageCode,
  TaskStageOutcome,
};

/** Veredito estruturado da fase (Rodada 3) — label genérico, usado tanto no
 *  select de QA/Beta do formulário quanto no chip do card. Qual SUBCONJUNTO
 *  fica disponível por etapa é `STAGE_OUTCOME_ALLOWED`
 *  (lib/planejamentos/stages.ts), nunca decidido aqui. */
export const TASK_STAGE_OUTCOME_LABELS: Record<TaskStageOutcome, string> = {
  PENDING: "Pendente",
  APPROVED: "Aprovado",
  REJECTED: "Reprovado",
  CHANGES_REQUESTED: "Ajustes necessários",
};

/** Origem de uma TaskTimeEntry (Fase 8.6/8.7) — Timer (Start/Stop) ou
 *  lançamento/correção Manual. Histórico anterior não tem valor (null). */
export const TIME_ENTRY_ORIGIN_LABELS: Record<TimeEntryOrigin, string> = {
  TIMER: "Timer",
  MANUAL: "Manual",
};

/** Classificação do tipo de trabalho de uma tarefa (Fase 8.4). */
export const TASK_CATEGORIES: TaskCategory[] = [
  "COMERCIAL",
  "DESENVOLVIMENTO",
  "AUTOMACAO",
  "SOCIAL_MEDIA",
  "DESIGN",
  "TRAFEGO_PAGO",
  "ATENDIMENTO",
  "FINANCEIRO",
  "ADMINISTRATIVO",
  "REUNIAO",
  "SUPORTE",
];

export const TASK_CATEGORY_LABELS: Record<TaskCategory, string> = {
  COMERCIAL: "Comercial",
  DESENVOLVIMENTO: "Desenvolvimento",
  AUTOMACAO: "Automação",
  SOCIAL_MEDIA: "Social Media",
  DESIGN: "Design",
  TRAFEGO_PAGO: "Tráfego Pago",
  ATENDIMENTO: "Atendimento",
  FINANCEIRO: "Financeiro",
  ADMINISTRATIVO: "Administrativo",
  REUNIAO: "Reunião",
  SUPORTE: "Suporte",
};

/** "Contexto da tarefa" (PR12) — para quem/qual contexto é o trabalho,
 *  distinto de `category` (que tipo de trabalho). Ver Task.workContext. */
export const TASK_WORK_CONTEXTS: TaskWorkContext[] = [
  "INTERNAL",
  "COMMERCIAL",
  "CLIENT_OPERATIONAL",
];

export const TASK_WORK_CONTEXT_LABELS: Record<TaskWorkContext, string> = {
  INTERNAL: "Interna",
  COMMERCIAL: "Comercial",
  CLIENT_OPERATIONAL: "Cliente",
};

/** Tipos de atividade (briefing CRM §9). */
export const TASK_TYPES: TaskType[] = [
  "TASK",
  "CALL",
  "MEETING",
  "FOLLOW_UP",
  "SEND_PROPOSAL",
  "SEND_MESSAGE",
  "VISIT",
  "REMINDER",
  "OTHER",
];

export const TASK_TYPE_LABELS: Record<TaskType, string> = {
  TASK: "Tarefa",
  CALL: "Ligação",
  MEETING: "Reunião",
  FOLLOW_UP: "Follow-up",
  SEND_PROPOSAL: "Enviar proposta",
  SEND_MESSAGE: "Enviar mensagem",
  VISIT: "Visita",
  REMINDER: "Lembrete",
  OTHER: "Outra atividade",
};

/** Resultados de follow-up comercial (briefing CRM §10). */
export const FOLLOW_UP_RESULTS: FollowUpResult[] = [
  "RESPONDEU",
  "PEDIU_RETORNO_DEPOIS",
  "SEM_RESPOSTA",
  "NUMERO_INVALIDO",
  "SEM_INTERESSE",
  "EM_ANALISE",
  "PROPOSTA_ENVIADA",
  "REUNIAO_MARCADA",
];

export const FOLLOW_UP_RESULT_LABELS: Record<FollowUpResult, string> = {
  RESPONDEU: "Respondeu",
  PEDIU_RETORNO_DEPOIS: "Pediu retorno depois",
  SEM_RESPOSTA: "Sem resposta",
  NUMERO_INVALIDO: "Número inválido",
  SEM_INTERESSE: "Não possui interesse",
  EM_ANALISE: "Em análise",
  PROPOSTA_ENVIADA: "Proposta enviada",
  REUNIAO_MARCADA: "Reunião marcada",
};

export const TASK_RECURRENCES: TaskRecurrence[] = [
  "DAILY",
  "WEEKLY",
  "BIWEEKLY",
  "MONTHLY",
];

export const TASK_RECURRENCE_LABELS: Record<TaskRecurrence, string> = {
  DAILY: "Diária",
  WEEKLY: "Semanal",
  BIWEEKLY: "Quinzenal",
  MONTHLY: "Mensal",
};

export const APPROVAL_TYPES: ApprovalType[] = ["NONE", "INTERNAL", "CLIENT"];

export const APPROVAL_TYPE_LABELS: Record<ApprovalType, string> = {
  NONE: "Sem aprovação",
  INTERNAL: "Aprovação interna",
  CLIENT: "Aprovação do cliente",
};

/** Universo de status (as colunas exibidas por espaço vêm de lib/spaces/config). */
export const TASK_STATUSES: TaskStatus[] = [
  "BACKLOG",
  "TODO",
  "IN_PROGRESS",
  "WAITING_CLIENT",
  "REVIEW",
  "DONE",
  "CANCELLED",
  "SOLAR_LEAD",
  "SOLAR_TECH_VISIT",
  "SOLAR_PROPOSAL",
  "SOLAR_NEGOTIATION",
  "SOLAR_CONTRACT",
  "SOLAR_PROJECT",
  "SOLAR_INSTALL",
  "SOLAR_DONE",
];

/** Rótulos PT-BR de todos os status (usados em qualquer espaço). */
export const TASK_STATUS_LABELS: Record<TaskStatus, string> = {
  // Marketing & Software
  BACKLOG: "Backlog",
  TODO: "A Fazer",
  IN_PROGRESS: "Em Andamento",
  WAITING_CLIENT: "Aguardando Cliente",
  REVIEW: "Em Revisão",
  DONE: "Concluído",
  CANCELLED: "Cancelado",
  // Energia Solar (Ultratech)
  SOLAR_LEAD: "Lead",
  SOLAR_TECH_VISIT: "Visita Técnica",
  SOLAR_PROPOSAL: "Proposta",
  SOLAR_NEGOTIATION: "Negociação",
  SOLAR_CONTRACT: "Contrato",
  SOLAR_PROJECT: "Projeto/Homologação",
  SOLAR_INSTALL: "Instalação",
  SOLAR_DONE: "Concluído",
};

export const PRIORITIES: Priority[] = ["LOW", "MEDIUM", "HIGH", "URGENT"];

export const PRIORITY_LABELS: Record<Priority, string> = {
  LOW: "Baixa",
  MEDIUM: "Média",
  HIGH: "Alta",
  URGENT: "Urgente",
};

/**
 * Executor de uma sessão de cronômetro — espelha o enum TimeExecutor do schema.
 * Permite rodar várias tarefas ao mesmo tempo declarando quem executa cada uma:
 * a própria pessoa, uma IA, um sistema/automação ou monitoramento.
 */
export const EXECUTORS = ["HUMAN", "AI", "SYSTEM", "MONITORING"] as const;
export type Executor = (typeof EXECUTORS)[number];

export const EXECUTOR_LABELS: Record<Executor, string> = {
  HUMAN: "Eu (humano)",
  AI: "IA",
  SYSTEM: "Sistema",
  MONITORING: "Monitoramento",
};

/**
 * Sessão de cronômetro ativa (TaskActiveSession), serializada pra UI —
 * Start/Stop/Recuperação (Fase 8.2). `baseSeconds` é `Task.trackedSeconds`
 * no momento em que o backend confirmou a sessão (Start ou GET de
 * recuperação) — a UI soma o tempo decorrido em cima disso pro relógio ao
 * vivo, sem nunca precisar confiar num valor calculado só no browser.
 */
export interface ActiveTimerSessionDTO {
  taskId: string;
  taskTitle: string;
  executor: Executor;
  /** ISO 8601 — sempre o relógio do servidor no Start. */
  startedAt: string;
  baseSeconds: number;
  /** Quem abriu a sessão (humano ou quem disparou IA/sistema). */
  userId: string;
  userName: string;
  /** Espaço da tarefa — o dock marca o cronômetro que roda em outro espaço. */
  space: SpaceId;
}

/** Item de checklist (persistido em Task.checklist como JSON). */
export interface ChecklistItem {
  text: string;
  done: boolean;
  /** Quem marcou como concluído (auditoria) — presente só quando `done`. */
  completedById?: string | null;
  completedByName?: string | null;
  completedAt?: string | null;
}

/** Registro de tarefa serializado para a UI (datas em ISO, checklist tipado). */
export interface TaskDTO
  extends Omit<
    Task,
    | "dueDate"
    | "nextActionAt"
    | "createdAt"
    | "updatedAt"
    | "deletedAt"
    | "checklist"
    | "completedAt"
    | "startedAt"
    | "recurrenceBaseDate"
    // Decisão do Financeiro (adicional autorizado em projeto HYBRID) — não
    // pertence ao Kanban; lida em lib/faturamento-horas/billing-model.ts.
    | "additionalBillingAuthorizedAt"
    | "additionalBillingAuthorizedById"
    // Só os relatórios leem ("canceladas no período", tarefas-report.ts).
    | "cancelledAt"
  > {
  dueDate: string | null;
  nextActionAt: string | null;
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
  /** Quando entrou num status "concluído" do espaço (null = nunca concluída
   *  desde que o campo passou a existir — ver nota no schema). */
  completedAt: string | null;
  /** Quando saiu pela 1ª vez do status inicial do Kanban do espaço (Fase
   *  8.4) — null = nunca começou. Nunca sobrescrito depois de setado. */
  startedAt: string | null;
  /** Âncora imutável da recorrência (Fase 9) — dia da semana/mês + horário
   *  originais, nunca recalculada a partir da ocorrência anterior. Só
   *  presente quando `recurrence` está configurado. Somente leitura pela UI
   *  (usada só pra exibir "dia/horário aplicável" e a prévia da próxima
   *  ocorrência) — nunca aceita direto do client. */
  recurrenceBaseDate: string | null;
  checklist: ChecklistItem[];
  /** Nome do cliente vinculado (quando houver) — para exibir no card. */
  clientName?: string | null;
  /** Código do chamado que originou esta task (ex.: "MF-0001"), quando ela
   *  veio de um Ticket. É o que deixa o card se identificar como CHAMADO no
   *  Kanban — `ticketId` sozinho é um cuid, ilegível pra quem triar. */
  ticketCode?: string | null;
  /** Nome do colaborador responsável (quando houver) — para exibir no card. */
  assigneeName?: string | null;
  /** Tempo estimado (minutos). */
  estimatedMinutes: number | null;
  /** Tempo executado acumulado (segundos). */
  trackedSeconds: number;
  // ---- Fase 10: ativação automática + responsável por função (§17-19) ----
  /** Nome da função (quando `teamRoleId` setado e sem `assigneeId` direto). */
  teamRoleName?: string | null;
  /** Quem exerce a função agora (TeamRole.currentUserId resolvido). */
  teamRoleCurrentUserName?: string | null;
  /** Título da task da qual esta depende (quando `dependsOnId` setado). */
  dependsOnTitle?: string | null;
  /** True quando há dependência e ela ainda não está num status "concluído" do espaço. */
  blockedByDependency?: boolean;
  /** Nome do contato do CRM vinculado (quando houver). */
  contactName?: string | null;
  /** Título do negócio do CRM vinculado (quando houver) — PR11, botão
   *  "Iniciar Kickoff" (só exibição, mesmo padrão de clientName). */
  dealTitle?: string | null;
  /** `code` da ProjectPlanStage vinculada (quando `projectPlanStageId`
   *  presente) — resolvido em lote, nunca lido do label editável (Rodada 2:
   *  Tasks orientadas às etapas do Projeto). É o que decide qual metadata de
   *  `PROJECT_PLAN_STAGE_FIELD_META`/`PROJECT_PLAN_STAGE_VISUAL` (ver
   *  lib/planejamentos/stages.ts) esta Task usa — nunca o `label`, que é
   *  editável por projeto. `null`/ausente = Task avulsa OU de projeto ainda
   *  sem etapa classificada; nesses casos o comportamento é o de sempre. */
  projectPlanStageCode?: ProjectPlanStageCode | null;
  /** Label ATUAL da ProjectPlanStage vinculada — só exibição (badge do card,
   *  bloco "Etapa" do formulário). Distinto do `code`: o label é editável
   *  por projeto, então só serve pra mostrar texto, nunca pra decidir
   *  comportamento. */
  projectPlanStageLabel?: string | null;
  /** Nome do cliente do ProjectPlan vinculado (quando `projectPlanId`
   *  presente E o projeto tem cliente) — Rodada 3, §4. Resolvido AO VIVO em
   *  todo read (`attachProjectPlanClientInfo`), nunca copiado/persistido na
   *  Task: se o cliente do projeto mudar, o próximo read já reflete o
   *  novo. `null` = Task avulsa, ou projeto interno sem cliente. */
  projectPlanClientName?: string | null;
  /** Reteste VIGENTE desta tentativa de QA/Beta (Rodada 4) — resolvido em
   *  lote (`attachRetestInfo`). Presente = esta tentativa foi substituída
   *  como representante do critério (continua como evidência histórica). */
  activeRetestTaskId?: string | null;
  /** Título da tentativa anterior quando esta Task é um reteste. */
  retestOfTaskTitle?: string | null;
}

export interface TaskListFilters {
  q?: string;
  status?: TaskStatus;
  clientId?: string;
  /** Negócio do CRM ao qual a atividade pertence (aba "Tarefas" do detalhe do negócio). */
  dealId?: string;
  priority?: Priority;
  type?: TaskType;
  assigneeId?: string;
}

/** Board agrupado por status (uma lista ordenada por posição em cada coluna). */
export type TaskBoard = Record<TaskStatus, TaskDTO[]>;

/**
 * Ordenação exibida no quadro (client-side, dentro de cada coluna). "manual"
 * preserva a ordem por `position` e é a única que permite arrastar-e-soltar
 * persistir a nova posição — ver TarefasBoard.
 */
export const TASK_SORT_KEYS = [
  "manual",
  "priority",
  "dueSoon",
  "dueFar",
  "newest",
  "oldest",
  "updatedRecent",
  "az",
  "za",
  "assignee",
] as const;
export type TaskSortKey = (typeof TASK_SORT_KEYS)[number];

export const TASK_SORT_LABELS: Record<TaskSortKey, string> = {
  manual: "Ordem manual",
  priority: "Prioridade",
  dueSoon: "Prazo mais próximo",
  dueFar: "Prazo mais distante",
  newest: "Mais recentes",
  oldest: "Mais antigas",
  updatedRecent: "Atualizadas recentemente",
  az: "A – Z",
  za: "Z – A",
  assignee: "Responsável",
};

/** Ordem de urgência (menor = mais urgente) usada pela ordenação por prioridade. */
export const PRIORITY_RANK: Record<Priority, number> = {
  URGENT: 0,
  HIGH: 1,
  MEDIUM: 2,
  LOW: 3,
};

/** Estado dos filtros do quadro (client-side). Todo array vazio = sem filtro
 *  naquela dimensão; todos os booleanos "false" = sem filtro. */
export interface TaskBoardFilters {
  /** Colunas (status) a exibir — vazio = todas as colunas do espaço. */
  status: TaskStatus[];
  priority: Priority[];
  assigneeId: string[];
  /** Tipo de atividade — vazio = todos. Filtrar por FOLLOW_UP dá a "fila de follow-up" (briefing §10). */
  type: TaskType[];
  tags: string[];
  createdFrom?: string;
  createdTo?: string;
  dueFrom?: string;
  dueTo?: string;
  overdue: boolean;
  dueToday: boolean;
  dueThisWeek: boolean;
  noDueDate: boolean;
  /** Somente tarefas realmente vinculadas a ProjectPlan (projectPlanId). */
  hasProject: boolean;
  hasChecklist: boolean;
  checklistPending: boolean;
  checklistDone: boolean;
}

export const EMPTY_BOARD_FILTERS: TaskBoardFilters = {
  status: [],
  priority: [],
  assigneeId: [],
  type: [],
  tags: [],
  createdFrom: undefined,
  createdTo: undefined,
  dueFrom: undefined,
  dueTo: undefined,
  overdue: false,
  dueToday: false,
  dueThisWeek: false,
  noDueDate: false,
  hasProject: false,
  hasChecklist: false,
  checklistPending: false,
  checklistDone: false,
};
