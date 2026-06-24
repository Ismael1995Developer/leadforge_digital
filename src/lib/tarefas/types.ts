/**
 * Tipos compartilhados do módulo de Tarefas/Kanban (LeadForge OS — Fase 1).
 */

import type { Task, TaskStatus, Priority } from "@prisma/client";

export type { TaskStatus, Priority };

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

/** Item de checklist (persistido em Task.checklist como JSON). */
export interface ChecklistItem {
  text: string;
  done: boolean;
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
  > {
  dueDate: string | null;
  nextActionAt: string | null;
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
  checklist: ChecklistItem[];
  /** Nome do cliente vinculado (quando houver) — para exibir no card. */
  clientName?: string | null;
  /** Tempo estimado (minutos). */
  estimatedMinutes: number | null;
  /** Tempo executado acumulado (segundos). */
  trackedSeconds: number;
}

export interface TaskListFilters {
  q?: string;
  status?: TaskStatus;
  clientId?: string;
  priority?: Priority;
}

/** Board agrupado por status (uma lista ordenada por posição em cada coluna). */
export type TaskBoard = Record<TaskStatus, TaskDTO[]>;
