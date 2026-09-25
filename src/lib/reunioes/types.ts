/**
 * Tipos compartilhados do módulo de Reuniões.
 *
 * Fluxo: iniciar reunião → sala (perguntas + checklist ao vivo, cronometrada e
 * ancorada numa Task para contar na Jornada) → encerrar (cada item vira uma
 * tarefa própria, é agrupado numa tarefa única, ou é ignorado).
 *
 * Seguro para client e server (sem dependências de runtime).
 */

import type {
  Meeting,
  MeetingTemplate,
  Priority,
  ProjectComplexity,
  ProjectPlan,
} from "@prisma/client";

export type { Priority, ProjectComplexity };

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
  /** Labels de exibição resolvidos em lote na leitura (PR10) — nunca
   *  persistidos como snapshot; `null`/ausentes quando a Meeting não tem
   *  contexto ou quando o Client/Deal não foi encontrado. */
  clientName?: string | null;
  dealTitle?: string | null;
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
  /** Evolução MyFamily (space.showMeetingProjectPlanning) — sobrescreve o
   *  título da tarefa (default: texto do item). Só modo "own". */
  title?: string;
  /** Responsável pela tarefa gerada. Só modo "own". */
  assigneeId?: string;
  /** Observação livre, além do texto/nota do item — vira parte da
   *  descrição da tarefa, junto do carimbo de origem da reunião. */
  note?: string;
  /** Quando `actionMode` do payload é "project"/"both": inclui esta tarefa
   *  no plano de projeto (Task.projectPlanId). Default `true` quando o
   *  payload tem `projectPlan`. */
  includeInProjectPlan?: boolean;
}

/** Como a reunião gera trabalho ao encerrar — "Gerar ações da reunião"
 *  (Evolução MyFamily). Default "tasks": comportamento idêntico ao anterior
 *  à evolução (só tarefas, sem plano de projeto). */
export type MeetingActionMode = "tasks" | "project" | "both";

/** Especificação do plano de projeto — obrigatória quando `actionMode` é
 *  "project" ou "both". */
export interface ProjectPlanSpec {
  name: string;
  /** YYYY-MM-DD */
  startDate: string;
  /** YYYY-MM-DD — calculado no client a partir do atalho de duração
   *  escolhido (7/15 dias, 1/2 meses) ou informado direto em "Personalizado". */
  endDate: string;
  /** Sugestão sem IA (lib/planejamentos/complexity.ts) — só pré-preenche
   *  `plannedEstimatedMinutes`/prazo no client; o usuário pode alterar ou
   *  ignorar livremente antes de enviar. */
  complexity?: ProjectComplexity;
  /** Baseline inicial aprovada no planejamento, em minutos — distinta da
   *  soma de Task.estimatedMinutes e do tempo executado (TaskTimeEntry). */
  plannedEstimatedMinutes?: number;
}

/** Payload de encerramento. */
export interface EndMeetingPayload {
  specs: GeneratedTaskSpec[];
  /** Título da tarefa única que agrupa os itens "group" (opcional). */
  groupTitle?: string;
  /** Prazo/prioridade/responsável da tarefa agrupada. */
  groupDueDate?: string;
  groupPriority?: Priority;
  groupAssigneeId?: string;
  /** Evolução MyFamily. Ausente/"tasks" = comportamento anterior. */
  actionMode?: MeetingActionMode;
  /** Obrigatório quando `actionMode` é "project" ou "both". */
  projectPlan?: ProjectPlanSpec;
}

/** Plano de projeto serializado para a UI (datas em ISO). */
export interface ProjectPlanDTO
  extends Omit<
    ProjectPlan,
    | "startDate"
    | "endDate"
    | "reviewedAt"
    | "completedAt"
    | "betaEndsAt"
    | "createdAt"
    | "updatedAt"
    | "deletedAt"
  > {
  startDate: string;
  endDate: string;
  reviewedAt: string | null;
  completedAt: string | null;
  betaEndsAt: string | null;
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
}

export type MeetingTemplateRow = MeetingTemplate;
