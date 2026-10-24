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

/** Documento anexado a um projeto (e, por denormalização, ao cliente). */
export interface ProjectDocumentDTO {
  id: string;
  projectId: string;
  clientId: string | null;
  kind: string;
  label: string | null;
  fileName: string | null;
  mimeType: string | null;
  size: number | null;
  status: string;
  notes: string | null;
  createdAt: string;
  /** URL de download (rota autenticada). */
  downloadUrl: string;
}

/** Projeto arquivado (concluído) com seus anexos. */
export interface ArchivedProject extends ProjectDTO {
  documents: ProjectDocumentDTO[];
  /** URL do PDF de resumo do formulário. */
  pdfUrl: string;
}

/** Pasta de cliente na aba Arquivos (todo projeto, qualquer etapa). */
export interface ArchivedGroup {
  clientId: string | null;
  clientName: string;
  projects: ArchivedProject[];
}
