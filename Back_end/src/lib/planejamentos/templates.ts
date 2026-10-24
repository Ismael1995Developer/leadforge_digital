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
  /** Estimativa FINAL da tarefa — a decisão humana, em minutos. */
  estimatedMinutes: number;
  requiredForStageCompletion: boolean;
  /**
   * Complexidade de REFERÊNCIA desta tarefa. `null`/ausente = segue a
   * complexidade do projeto. Registra de onde veio a sugestão; quem manda no
   * tempo continua sendo `estimatedMinutes`.
   */
  complexity?: ProjectComplexity | null;
}

/**
 * Sugestão por complexidade do item do modelo. Cada nível tem (ou não) o seu
 * tempo: é uma TABELA, não uma fórmula — nenhum multiplicador escondido.
 * Nível em branco cai na estimativa base (`estimatedMinutes`).
 */
export interface TemplateTaskEstimates {
  estimatedMinutes: number;
  simpleEstimatedMinutes: number | null;
  mediumEstimatedMinutes: number | null;
  highEstimatedMinutes: number | null;
  veryHighEstimatedMinutes: number | null;
}

/** Nível de complexidade → coluna de estimativa do modelo. */
export const COMPLEXITY_ESTIMATE_FIELD: Record<
  ProjectComplexity,
  keyof Omit<TemplateTaskEstimates, "estimatedMinutes">
> = {
  SIMPLE: "simpleEstimatedMinutes",
  MEDIUM: "mediumEstimatedMinutes",
  HIGH: "highEstimatedMinutes",
  VERY_HIGH: "veryHighEstimatedMinutes",
};

/**
 * Tempo SUGERIDO para o nível pedido. Sem valor no nível (ou sem nível),
 * vale a estimativa base do item — nunca um palpite calculado.
 */
export function suggestedMinutes(
  estimates: TemplateTaskEstimates,
  complexity: ProjectComplexity | null | undefined,
): number {
  if (complexity) {
    const value = estimates[COMPLEXITY_ESTIMATE_FIELD[complexity]];
    if (value != null && value > 0) return value;
  }
  return estimates.estimatedMinutes;
}

/**
 * Item do MODELO como o admin salva: título, etapa e a TABELA de tempos.
 * Complexidade aqui não é campo do item — ela escolhe a coluna da tabela.
 */
export interface TemplateItemInput
  extends Omit<TemplateTaskInput, "complexity">,
    Partial<Omit<TemplateTaskEstimates, "estimatedMinutes">> {}

export interface ProjectTemplateTaskDTO
  extends TemplateTaskInput,
    TemplateTaskEstimates {
  id: string;
  position: number;
}

/**
 * Teto de tempo por tarefa. O limite NÃO é constante de código: quem chama
 * passa o valor configurado (`PricingSettings.taskEstimateMaxMinutes`).
 * Devolve a mensagem do erro, ou `null` quando o tempo é aceitável.
 */
export function assertEstimateWithinLimit(
  minutes: number | null | undefined,
  maxMinutes: number,
  title: string,
): string | null {
  if (minutes == null) return null;
  if (!Number.isInteger(minutes)) {
    return `"${title}": informe a estimativa em minutos inteiros.`;
  }
  if (minutes > maxMinutes) {
    const horas = Math.round((maxMinutes / 60) * 10) / 10;
    return `"${title}": a estimativa passa do limite de ${horas}h por tarefa. Ajuste o tempo ou o limite em Configurações.`;
  }
  return null;
}

export interface ProjectTemplateDTO {
  id: string;
  name: string;
  description: string | null;
  active: boolean;
  isDefault: boolean;
  /** Complexidade PADRÃO do modelo — pré-seleciona a do projeto novo. */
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
  /** Entra no total estimado do projeto. */
  countsInTotal: boolean;
}

/** Garantia é JANELA DE TEMPO, não esforço: não soma no total estimado. */
export const EFFORT_EXCLUDED_STAGES: readonly ProjectPlanStageCode[] = [
  "WARRANTY",
];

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
      countsInTotal: !EFFORT_EXCLUDED_STAGES.includes(stage.code),
    };
  });
  return {
    rows,
    totalMinutes: rows.reduce(
      (sum, r) => (r.countsInTotal ? sum + r.minutes : sum),
      0,
    ),
    taskCount: input.tasks.length,
  };
}

/**
 * Uma linha do editor "Revisar tarefas": o que vai virar tarefa, mais o que a
 * tela precisa para recalcular a sugestão sem perder decisão do usuário.
 */
export interface ProjectTaskDraft extends TemplateTaskInput {
  /** Tabela do modelo, para resugerir ao trocar a complexidade. `null` =
   *  tarefa acrescentada à mão (sem sugestão de onde sair). */
  estimates: TemplateTaskEstimates | null;
  /** O usuário digitou o tempo: sugestão nenhuma sobrescreve mais. */
  manualEstimate: boolean;
}

/** Itens do modelo como formulário editável (Configurações → Modelos). */
export function templateItemsFromTemplate(
  template: Pick<ProjectTemplateDTO, "tasks">,
): TemplateItemInput[] {
  return template.tasks.map((t) => ({
    stageCode: t.stageCode,
    title: t.title,
    description: t.description ?? null,
    estimatedMinutes: t.estimatedMinutes,
    simpleEstimatedMinutes: t.simpleEstimatedMinutes,
    mediumEstimatedMinutes: t.mediumEstimatedMinutes,
    highEstimatedMinutes: t.highEstimatedMinutes,
    veryHighEstimatedMinutes: t.veryHighEstimatedMinutes,
    requiredForStageCompletion: t.requiredForStageCompletion,
  }));
}

function estimatesOf(task: ProjectTemplateTaskDTO): TemplateTaskEstimates {
  return {
    estimatedMinutes: task.estimatedMinutes,
    simpleEstimatedMinutes: task.simpleEstimatedMinutes,
    mediumEstimatedMinutes: task.mediumEstimatedMinutes,
    highEstimatedMinutes: task.highEstimatedMinutes,
    veryHighEstimatedMinutes: task.veryHighEstimatedMinutes,
  };
}

/** Rascunhos do projeto novo a partir do modelo, já na complexidade pedida. */
export function draftsFromTemplate(
  template: Pick<ProjectTemplateDTO, "tasks">,
  complexity: ProjectComplexity | null,
): ProjectTaskDraft[] {
  return template.tasks.map((t) => {
    const estimates = estimatesOf(t);
    return {
      stageCode: t.stageCode,
      title: t.title,
      description: t.description ?? null,
      estimatedMinutes: suggestedMinutes(estimates, complexity),
      requiredForStageCompletion: t.requiredForStageCompletion,
      complexity: null,
      estimates,
      manualEstimate: false,
    };
  });
}

/**
 * Trocar a complexidade do PROJETO resugere só o que ainda é sugestão:
 * tempo digitado à mão e tarefa com complexidade própria ficam como estão.
 */
export function applyProjectComplexity(
  drafts: readonly ProjectTaskDraft[],
  complexity: ProjectComplexity | null,
): ProjectTaskDraft[] {
  return drafts.map((d) =>
    d.manualEstimate || d.complexity || !d.estimates
      ? d
      : { ...d, estimatedMinutes: suggestedMinutes(d.estimates, complexity) },
  );
}

/**
 * Override individual: a tarefa passa a seguir OUTRA complexidade (ou volta a
 * seguir a do projeto, com `null`) e recebe a sugestão desse nível. Não toca
 * em nenhuma outra tarefa.
 */
export function applyTaskComplexity(
  drafts: readonly ProjectTaskDraft[],
  index: number,
  complexity: ProjectComplexity | null,
  projectComplexity: ProjectComplexity | null,
): ProjectTaskDraft[] {
  return drafts.map((d, i) => {
    if (i !== index) return d;
    const effective = complexity ?? projectComplexity;
    return {
      ...d,
      complexity,
      manualEstimate: false,
      estimatedMinutes: d.estimates
        ? suggestedMinutes(d.estimates, effective)
        : d.estimatedMinutes,
    };
  });
}

/** Tempo digitado pelo usuário: vira a decisão final daquela tarefa. */
export function applyManualEstimate(
  drafts: readonly ProjectTaskDraft[],
  index: number,
  estimatedMinutes: number,
): ProjectTaskDraft[] {
  return drafts.map((d, i) =>
    i === index ? { ...d, estimatedMinutes, manualEstimate: true } : d,
  );
}

/** Volta a tarefa para a sugestão da tabela (desfaz o tempo manual). */
export function resetToSuggestion(
  drafts: readonly ProjectTaskDraft[],
  index: number,
  projectComplexity: ProjectComplexity | null,
): ProjectTaskDraft[] {
  return drafts.map((d, i) =>
    i === index && d.estimates
      ? {
          ...d,
          manualEstimate: false,
          estimatedMinutes: suggestedMinutes(
            d.estimates,
            d.complexity ?? projectComplexity,
          ),
        }
      : d,
  );
}

/** O que vai no corpo da criação — sem o estado só de tela. */
export function draftsToTaskInputs(
  drafts: readonly ProjectTaskDraft[],
): TemplateTaskInput[] {
  return drafts.map((d) => ({
    stageCode: d.stageCode,
    title: d.title,
    description: d.description ?? null,
    estimatedMinutes: d.estimatedMinutes,
    requiredForStageCompletion: d.requiredForStageCompletion,
    complexity: d.complexity ?? null,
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
