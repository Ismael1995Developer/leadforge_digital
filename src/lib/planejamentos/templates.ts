/**
 * Modelos de projeto (Fase C2.2) — regras PURAS.
 *
 * Template só serve para CRIAR: as tarefas viram CÓPIAS no projeto novo. Nada
 * aqui lê banco, e nada aqui vira vínculo vivo — mudar o template depois não
 * altera projeto já criado (o projeto guarda o snapshot).
 *
 * A estimativa de cada etapa segue a MESMA regra do resto da área Projetos
 * (`stageBaselineMinutes`): Planejamento e Beta valem a estimativa própria da
 * etapa (horas de planejamento e reserva escolhidas na criação); as demais
 * somam as tarefas.
 */

import type { ProjectComplexity, ProjectPlanStageCode } from "@prisma/client";
import { PROJECT_PLAN_STAGE_TEMPLATE } from "./stages";

/** Teto de itens por template/projeto — evita payload absurdo. */
export const TEMPLATE_TASK_LIMIT = 200;
export const TEMPLATE_TASK_MINUTES_MAX = 100_000;

export interface TemplateTaskInput {
  stageCode: ProjectPlanStageCode;
  title: string;
  description?: string | null;
  estimatedMinutes: number;
  requiredForStageCompletion: boolean;
}

export interface ProjectTemplateTaskDTO extends TemplateTaskInput {
  id: string;
  position: number;
}

export interface ProjectTemplateDTO {
  id: string;
  name: string;
  description: string | null;
  active: boolean;
  isDefault: boolean;
  complexity: ProjectComplexity | null;
  tasks: ProjectTemplateTaskDTO[];
  /** Derivados, para a listagem não recontar na tela. */
  taskCount: number;
  totalTaskMinutes: number;
}

export interface StagePreviewRow {
  code: ProjectPlanStageCode;
  label: string;
  /** Minutos que entram no baseline da etapa. */
  minutes: number;
  taskCount: number;
  /** Veio das horas escolhidas na criação (Planejamento/Beta), não das tarefas. */
  fromSetting: boolean;
}

export interface TemplatePreview {
  rows: StagePreviewRow[];
  totalMinutes: number;
  taskCount: number;
}

/**
 * Prévia do que será criado: horas por etapa, total e quantidade de tarefas.
 * Mesmo cálculo que a aba Horas do projeto vai mostrar depois — a tela não
 * inventa um total que o projeto não teria.
 */
export function templatePreview(input: {
  tasks: readonly TemplateTaskInput[];
  planningMinutes: number;
  betaReserveMinutes: number;
}): TemplatePreview {
  const rows = PROJECT_PLAN_STAGE_TEMPLATE.map((stage) => {
    const tasks = input.tasks.filter((t) => t.stageCode === stage.code);
    const taskMinutes = tasks.reduce(
      (sum, t) => sum + Math.max(0, t.estimatedMinutes),
      0,
    );
    const fromSetting = stage.estimateFrom !== "none";
    const minutes =
      stage.estimateFrom === "planning"
        ? input.planningMinutes
        : stage.estimateFrom === "betaReserve"
          ? input.betaReserveMinutes
          : taskMinutes;
    return {
      code: stage.code,
      label: stage.label,
      minutes,
      taskCount: tasks.length,
      fromSetting,
    };
  });
  return {
    rows,
    totalMinutes: rows.reduce((sum, r) => sum + r.minutes, 0),
    taskCount: input.tasks.length,
  };
}

/** Itens do template como ponto de partida editável do novo projeto. */
export function instanceTasksFromTemplate(
  template: Pick<ProjectTemplateDTO, "tasks">,
): TemplateTaskInput[] {
  return template.tasks.map((t) => ({
    stageCode: t.stageCode,
    title: t.title,
    description: t.description ?? null,
    estimatedMinutes: t.estimatedMinutes,
    requiredForStageCompletion: t.requiredForStageCompletion,
  }));
}

/** Template pré-selecionado: o padrão ativo, ou o único ativo que existir. */
export function preselectedTemplateId(
  templates: readonly ProjectTemplateDTO[],
): string | null {
  const actives = templates.filter((t) => t.active);
  return (
    actives.find((t) => t.isDefault)?.id ??
    (actives.length === 1 ? actives[0].id : null)
  );
}
