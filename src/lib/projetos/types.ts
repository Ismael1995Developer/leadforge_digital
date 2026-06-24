/**
 * Tipos compartilhados do módulo de Projetos de Engenharia (espaço solar).
 * As colunas/etapas e campos vêm de lib/projetos/config (fonte única).
 */

import type { Project, Priority } from "@prisma/client";
import type { ProjectFlowId } from "./config";

export type { Priority };

/** Projeto serializado para a UI (datas em ISO, data tipado). */
export interface ProjectDTO
  extends Omit<
    Project,
    | "data"
    | "stagesOverride"
    | "dueDate"
    | "createdAt"
    | "updatedAt"
    | "deletedAt"
  > {
  data: Record<string, unknown>;
  stagesOverride: unknown;
  dueDate: string | null;
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
  /** Nome do cliente vinculado (quando houver) — para exibir no card. */
  clientName?: string | null;
}

export interface ProjectListFilters {
  q?: string;
  flow?: ProjectFlowId;
  serviceType?: string;
  concessionaria?: string;
  clientId?: string;
  priority?: Priority;
}

/** Board agrupado por etapa (uma lista ordenada por posição em cada coluna). */
export type ProjectBoard = Record<string, ProjectDTO[]>;
