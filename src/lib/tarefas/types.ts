/**
 * Tipos compartilhados do módulo de Tarefas/Kanban (LeadForge OS — Fase 1).
 */

import type { Task, TaskStatus, Priority, ApprovalType } from "@prisma/client";

export type { TaskStatus, Priority, ApprovalType };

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
  > {
  dueDate: string | null;
  nextActionAt: string | null;
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
  /** Quando entrou num status "concluído" do espaço (null = nunca concluída
   *  desde que o campo passou a existir — ver nota no schema). */
  completedAt: string | null;
  checklist: ChecklistItem[];
  /** Nome do cliente vinculado (quando houver) — para exibir no card. */
  clientName?: string | null;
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
}

export interface TaskListFilters {
  q?: string;
  status?: TaskStatus;
  clientId?: string;
  /** Negócio do CRM ao qual a atividade pertence (aba "Tarefas" do detalhe do negócio). */
  dealId?: string;
  priority?: Priority;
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
  tags: string[];
  createdFrom?: string;
  createdTo?: string;
  dueFrom?: string;
  dueTo?: string;
  overdue: boolean;
  dueToday: boolean;
  dueThisWeek: boolean;
  noDueDate: boolean;
  hasChecklist: boolean;
  checklistPending: boolean;
  checklistDone: boolean;
}

export const EMPTY_BOARD_FILTERS: TaskBoardFilters = {
  status: [],
  priority: [],
  assigneeId: [],
  tags: [],
  createdFrom: undefined,
  createdTo: undefined,
  dueFrom: undefined,
  dueTo: undefined,
  overdue: false,
  dueToday: false,
  dueThisWeek: false,
  noDueDate: false,
  hasChecklist: false,
  checklistPending: false,
  checklistDone: false,
};
