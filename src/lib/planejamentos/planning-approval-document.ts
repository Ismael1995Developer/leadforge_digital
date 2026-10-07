/**
 * O que o Client vê ao aprovar o planejamento — e-mail e página pública leem
 * o MESMO documento, montado a partir do snapshot congelado da revisão.
 * Puro: sem banco, sem React. Quem exibe só formata; ninguém recalcula.
 *
 * Snapshot antigo (sem as seções novas) continua válido: o que falta vira
 * seção vazia e simplesmente não aparece.
 */

import type {
  ProjectComplexity,
  ProjectPlanDependencyType,
  ProjectPlanRiskLevel,
  ProjectPlanStageCode,
} from "@prisma/client";
import { PROJECT_COMPLEXITY_LABELS } from "./complexity-labels";
import { hoursLabel, type PlanningEstimate } from "./planning-finance";

export const RISK_LEVEL_LABEL: Record<ProjectPlanRiskLevel, string> = {
  LOW: "Baixa",
  LOW_MEDIUM: "Baixa/Média",
  MEDIUM: "Média",
  MEDIUM_HIGH: "Média/Alta",
  HIGH: "Alta",
};

export const DEPENDENCY_TYPE_LABEL: Record<ProjectPlanDependencyType, string> =
  {
    TOOL: "Ferramenta",
    ACCESS: "Acesso",
    EXTERNAL_SERVICE: "Serviço externo",
    PEOPLE: "Pessoas",
    INFRASTRUCTURE: "Infraestrutura",
    OTHER: "Outro",
  };

/** Tipos que interessam ao Client; os demais só aparecem se forem críticos. */
const CLIENT_DEPENDENCY_TYPES = new Set<ProjectPlanDependencyType>([
  "TOOL",
  "ACCESS",
  "EXTERNAL_SERVICE",
]);

/** Dependência que pode aparecer num documento do Client. */
export function isClientRelevantDependency(d: {
  type: ProjectPlanDependencyType;
  critical: boolean;
}): boolean {
  return d.critical || CLIENT_DEPENDENCY_TYPES.has(d.type);
}

/** Títulos e ordem das seções — iguais no e-mail e na página. */
export const PLANNING_APPROVAL_SECTIONS = {
  stages: "Etapas do projeto",
  definition: "Definição do projeto",
  schedule: "Cronograma",
  investment: "Investimento estimado",
  tasks: "Atividades principais",
  risks: "Riscos",
  dependencies: "Dependências",
  qa: "Plano de QA",
} as const;

export const PLANNING_APPROVAL_INTRO =
  "Concluímos o planejamento técnico. Revise abaixo o escopo, cronograma, investimento estimado e principais riscos.";
export const PLANNING_APPROVAL_CTA = "Revisar e aprovar planejamento";
export const PLANNING_APPROVAL_CTA_HELPER =
  "Você também poderá solicitar ajustes antes do início do desenvolvimento.";

/** Máximo de atividades listadas; o resto vira "+ N atividades". */
export const MAX_LISTED_TASKS = 15;

// ---- Etapas (exibição fixa por e-mail; nenhuma regra nova) ----

const CLIENT_STAGES: { code: ProjectPlanStageCode; label: string }[] = [
  { code: "BACKLOG", label: "Backlog" },
  { code: "PLANNING", label: "Planejamento" },
  { code: "DEVELOPMENT", label: "Desenvolvimento" },
  { code: "QA", label: "QA" },
  { code: "BETA", label: "Beta" },
  { code: "WARRANTY", label: "Garantia" },
  { code: "CLOSING", label: "Encerramento" },
];

export type StageStepState = "done" | "current" | "next";

export const STAGE_STEP_TEXT: Record<StageStepState, string> = {
  done: "concluída",
  current: "etapa atual",
  next: "",
};

export function projectStageSteps(
  current: ProjectPlanStageCode,
): { label: string; state: StageStepState }[] {
  const idx = CLIENT_STAGES.findIndex((s) => s.code === current);
  return CLIENT_STAGES.map((s, i) => ({
    label: s.label,
    state: i < idx ? "done" : i === idx ? "current" : "next",
  }));
}

// ---- Snapshot ----

export interface PlanningApprovalTaskItem {
  title: string;
  estimatedMinutes: number | null;
  critical: boolean;
}

export interface PlanningApprovalRiskItem {
  title: string;
  probability: ProjectPlanRiskLevel;
  impact: ProjectPlanRiskLevel;
  mitigation: string | null;
  contingencyPlan: string | null;
}

export interface PlanningApprovalDependencyItem {
  type: ProjectPlanDependencyType;
  name: string;
  critical: boolean;
}

/** Conteúdo congelado no `ProjectPlanningApproval.snapshot` (JSON). */
export interface PlanningApprovalSnapshot {
  clientId: string | null;
  name: string;
  revision: number;
  objective: string | null;
  problemStatement: string | null;
  description: string | null;
  scopeIn: string | null;
  scopeOut: string | null;
  executionStrategy: string | null;
  complexity: ProjectComplexity | null;
  qaPlan: string | null;
  /** YYYY-MM-DD (data de calendário, sem fuso). */
  startDate: string | null;
  endDate: string | null;
  betaActive: boolean;
  betaDays: number | null;
  warrantyDays: number | null;
  estimate: PlanningEstimate;
  tasks: PlanningApprovalTaskItem[];
  tasksTotal: number;
  risks: PlanningApprovalRiskItem[];
  dependencies: PlanningApprovalDependencyItem[];
}

/**
 * Monta o snapshot a partir do projeto. Dependências: só as relevantes ao
 * Client, sem descrição (texto livre pode carregar dado de acesso).
 */
export function buildPlanningApprovalSnapshot(input: {
  plan: {
    clientId: string | null;
    name: string;
    planningRevision: number;
    objective: string | null;
    problemStatement: string | null;
    description: string | null;
    scopeIn: string | null;
    scopeOut: string | null;
    executionStrategy: string | null;
    complexity: ProjectComplexity | null;
    qaPlan: string | null;
    startDate: Date;
    endDate: Date;
    betaActive: boolean;
    betaDays: number | null;
    warrantyDays: number | null;
  };
  estimate: PlanningEstimate;
  tasks: {
    title: string;
    estimatedMinutes: number | null;
    isCritical: boolean;
  }[];
  risks: PlanningApprovalRiskItem[];
  dependencies: PlanningApprovalDependencyItem[];
}): PlanningApprovalSnapshot {
  const { plan } = input;
  const tasks = [...input.tasks]
    .sort((a, b) => Number(b.isCritical) - Number(a.isCritical))
    .slice(0, MAX_LISTED_TASKS)
    .map((t) => ({
      title: t.title,
      estimatedMinutes: t.estimatedMinutes,
      critical: t.isCritical,
    }));
  return {
    clientId: plan.clientId,
    name: plan.name,
    revision: plan.planningRevision,
    objective: plan.objective,
    problemStatement: plan.problemStatement,
    description: plan.description,
    scopeIn: plan.scopeIn,
    scopeOut: plan.scopeOut,
    executionStrategy: plan.executionStrategy,
    complexity: plan.complexity,
    qaPlan: plan.qaPlan,
    startDate: plan.startDate.toISOString().slice(0, 10),
    endDate: plan.endDate.toISOString().slice(0, 10),
    betaActive: plan.betaActive,
    betaDays: plan.betaDays,
    warrantyDays: plan.warrantyDays,
    estimate: { ...input.estimate },
    tasks,
    tasksTotal: input.tasks.length,
    risks: input.risks.map((r) => ({
      title: r.title,
      probability: r.probability,
      impact: r.impact,
      mitigation: r.mitigation,
      contingencyPlan: r.contingencyPlan,
    })),
    dependencies: input.dependencies
      .filter(isClientRelevantDependency)
      .map((d) => ({ type: d.type, name: d.name, critical: d.critical })),
  };
}

// ---- Documento exibido ----

export interface PlanningApprovalDocument {
  projectName: string;
  revision: number;
  definition: {
    problemStatement: string | null;
    objective: string | null;
    description: string | null;
    scopeIn: string | null;
    scopeOut: string | null;
    executionStrategy: string | null;
    complexity: string | null;
  };
  /** Rótulo → valor, na ordem de exibição. Beta/Garantia sempre em dias. */
  schedule: { label: string; value: string }[];
  estimate: PlanningEstimate | null;
  tasks: {
    title: string;
    estimate: string | null;
    critical: boolean;
  }[];
  hiddenTasks: number;
  risks: {
    title: string;
    probability: string;
    impact: string;
    mitigation: string | null;
    contingencyPlan: string | null;
  }[];
  dependencies: { name: string; type: string; critical: boolean }[];
  qaPlan: string | null;
}

const str = (v: unknown): string | null =>
  typeof v === "string" && v.trim() ? v.trim() : null;
const num = (v: unknown): number | null =>
  typeof v === "number" && Number.isFinite(v) ? v : null;
const arr = (v: unknown): Record<string, unknown>[] =>
  Array.isArray(v)
    ? v.filter(
        (x): x is Record<string, unknown> => !!x && typeof x === "object",
      )
    : [];

/** "2026-09-25" → "25/09/2026". */
export function formatCalendarDate(iso: string | null): string | null {
  const m = iso?.match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : null;
}

function scheduleRows(
  s: Record<string, unknown>,
  estimate: PlanningEstimate | null,
): { label: string; value: string }[] {
  const rows: { label: string; value: string }[] = [];
  if (estimate) {
    rows.push({
      label: "Execução estimada",
      value: hoursLabel(estimate.plannedMinutes),
    });
  }
  const start = formatCalendarDate(str(s.startDate));
  const end = formatCalendarDate(str(s.endDate));
  if (start && end)
    rows.push({ label: "Cronograma", value: `${start} → ${end}` });
  const betaActive =
    typeof s.betaActive === "boolean" ? s.betaActive : num(s.betaDays) != null;
  const betaDays = num(s.betaDays);
  rows.push({
    label: "Beta",
    value: betaActive
      ? betaDays != null
        ? `${betaDays} dias de monitoramento`
        : "Monitoramento (dias a definir)"
      : "Sem período Beta",
  });
  rows.push({
    label: "Garantia",
    value: `${num(s.warrantyDays) ?? 30} dias`,
  });
  return rows;
}

function snapshotEstimate(v: unknown): PlanningEstimate | null {
  const e = v as Partial<PlanningEstimate> | null | undefined;
  return e && typeof e.plannedMinutes === "number"
    ? (e as PlanningEstimate)
    : null;
}

export function planningApprovalDocumentFromSnapshot(
  snapshot: unknown,
  fallback: { revision: number },
): PlanningApprovalDocument {
  const s =
    snapshot && typeof snapshot === "object"
      ? (snapshot as Record<string, unknown>)
      : {};
  const estimate = snapshotEstimate(s.estimate);
  const complexity = str(s.complexity) as ProjectComplexity | null;
  const tasks = arr(s.tasks).flatMap((t) => {
    const title = str(t.title);
    if (!title) return [];
    const minutes = num(t.estimatedMinutes);
    return [
      {
        title,
        estimate: minutes != null && minutes > 0 ? hoursLabel(minutes) : null,
        critical: t.critical === true,
      },
    ];
  });
  const risks = arr(s.risks).flatMap((r) => {
    const title = str(r.title);
    if (!title) return [];
    return [
      {
        title,
        probability:
          RISK_LEVEL_LABEL[r.probability as ProjectPlanRiskLevel] ?? "—",
        impact: RISK_LEVEL_LABEL[r.impact as ProjectPlanRiskLevel] ?? "—",
        mitigation: str(r.mitigation),
        contingencyPlan: str(r.contingencyPlan),
      },
    ];
  });
  const dependencies = arr(s.dependencies).flatMap((d) => {
    const name = str(d.name);
    if (!name) return [];
    return [
      {
        name,
        type:
          DEPENDENCY_TYPE_LABEL[d.type as ProjectPlanDependencyType] ?? "Outro",
        critical: d.critical === true,
      },
    ];
  });
  return {
    projectName: str(s.name) ?? "Projeto",
    revision: num(s.revision) ?? fallback.revision,
    definition: {
      problemStatement: str(s.problemStatement),
      objective: str(s.objective),
      description: str(s.description),
      scopeIn: str(s.scopeIn),
      scopeOut: str(s.scopeOut),
      executionStrategy: str(s.executionStrategy),
      complexity: complexity
        ? (PROJECT_COMPLEXITY_LABELS[complexity] ?? null)
        : null,
    },
    schedule: scheduleRows(s, estimate),
    estimate,
    tasks,
    hiddenTasks: Math.max(
      0,
      (num(s.tasksTotal) ?? tasks.length) - tasks.length,
    ),
    risks,
    dependencies,
    qaPlan: str(s.qaPlan),
  };
}

/**
 * Texto livre → linhas de lista. Marcadores comuns ("-", "•", "*", "1.")
 * saem; uma linha só continua sendo parágrafo.
 */
export function textToLines(text: string): string[] {
  return text
    .split(/\r?\n/)
    .map((l) => l.replace(/^\s*(?:[-•*]|\d+[.)])\s+/, "").trim())
    .filter(Boolean);
}
