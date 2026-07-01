/**
 * Tipos compartilhados do módulo de Reuniões.
 *
 * Fluxo: iniciar reunião → sala (perguntas + checklist ao vivo, cronometrada e
 * ancorada numa Task para contar na Jornada) → encerrar (cada item vira uma
 * tarefa própria, é agrupado numa tarefa única, ou é ignorado).
 *
 * Seguro para client e server (sem dependências de runtime).
 */

import type { Meeting, MeetingTemplate, Priority } from "@prisma/client";

export type { Priority };

export type MeetingStatus = "IN_PROGRESS" | "ENDED" | "CANCELLED";

export const MEETING_STATUS_LABELS: Record<MeetingStatus, string> = {
  IN_PROGRESS: "Em andamento",
  ENDED: "Encerrada",
  CANCELLED: "Cancelada",
};

/** Tipo de campo de uma pergunta do template. */
export type QuestionType = "text" | "textarea" | "select";

/** Pergunta de um template de reunião. */
export interface MeetingQuestion {
  id: string;
  label: string;
  type: QuestionType;
  /** Opções (apenas para type "select"). */
  options?: string[];
  /** Placeholder/ajuda curta. */
  hint?: string;
  required?: boolean;
}

/** Resposta a uma pergunta (persistida em Meeting.answers). */
export interface MeetingAnswer {
  id: string;
  label: string;
  value: string;
}

/** Item de checklist/pauta montado durante a reunião (Meeting.items). */
export interface MeetingItem {
  id: string;
  text: string;
  /** Nota/decisão curta associada ao item. */
  note?: string;
  done: boolean;
}

/** Item pré-carregado de um template. */
export interface TemplateItem {
  text: string;
}

/** Template built-in (código) ou customizado (banco), normalizado para a UI. */
export interface MeetingTemplateDTO {
  /** Referência estável: slug do built-in ou id do banco. */
  ref: string;
  name: string;
  description?: string;
  questions: MeetingQuestion[];
  defaultItems: TemplateItem[];
  /** true = built-in de código (não pode ser apagado, só duplicado). */
  builtin: boolean;
  /** Escopo do template customizado: espaço específico ou todos (null). */
  space?: string | null;
}

/** Reunião serializada para a UI (datas em ISO, JSON tipado). */
export interface MeetingDTO
  extends Omit<
    Meeting,
    | "answers"
    | "items"
    | "startedAt"
    | "endedAt"
    | "createdAt"
    | "updatedAt"
    | "deletedAt"
    | "status"
  > {
  status: MeetingStatus;
  answers: MeetingAnswer[];
  items: MeetingItem[];
  startedAt: string;
  endedAt: string | null;
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
}

/** Como um item deve ser tratado ao encerrar a reunião. */
export type GeneratedTaskMode = "own" | "group" | "ignore";

/** Especificação por item na tela de encerramento. */
export interface GeneratedTaskSpec {
  itemId: string;
  mode: GeneratedTaskMode;
  /** Prazo (YYYY-MM-DD) — apenas modo "own". */
  dueDate?: string;
  /** Prioridade — apenas modo "own". */
  priority?: Priority;
}

/** Payload de encerramento. */
export interface EndMeetingPayload {
  specs: GeneratedTaskSpec[];
  /** Título da tarefa única que agrupa os itens "group" (opcional). */
  groupTitle?: string;
  /** Prazo/prioridade da tarefa agrupada. */
  groupDueDate?: string;
  groupPriority?: Priority;
}

export type MeetingTemplateRow = MeetingTemplate;
