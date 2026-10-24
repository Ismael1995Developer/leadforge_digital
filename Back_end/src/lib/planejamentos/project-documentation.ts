/**
 * Documentação do projeto — o PDF entregue ao Client quando o Beta é
 * concluído (e arquivado na aba Arquivos). Lógica PURA: recebe o que o
 * loader leu e devolve o `DocumentPdfSpec` que `renderDocumentPdf` desenha.
 * Sem banco e sem I/O, testável sem Postgres.
 *
 * Conteúdo (decisão do proprietário, 2026-10-07): definição do projeto
 * (Backlog), planejamento técnico, riscos, dependências relevantes ao Client
 * e as tarefas de TODAS as etapas com descrição e resultado. Horas, só as
 * ESTIMADAS: nenhum valor em R$, nenhuma hora apontada. Canceladas ficam de
 * fora; tarefas de chamado nem chegam aqui (o loader filtra). Dependência
 * entra sem descrição — texto livre pode carregar dado de acesso.
 */

import type {
  ProjectComplexity,
  ProjectPlanDependencyType,
  ProjectPlanRiskLevel,
  ProjectPlanStageCode,
  ProjectPlanStageStatus,
  TaskStageOutcome,
  TaskStatus,
} from "@prisma/client";
import { STAGE_STATUS_LABELS } from "@frontend/components/panel/planejamentos/labels";
import { slugify } from "@backend/lib/planejamento-editorial/seasonal-relevance";
import type {
  DocumentPdfSection,
  DocumentPdfSpec,
  DocumentTextEntry,
} from "@backend/lib/relatorios/report-pdf";
import {
  TASK_STAGE_OUTCOME_LABELS,
  TASK_STATUS_LABELS,
} from "@backend/lib/tarefas/types";
import { DEFAULT_TIMEZONE } from "@backend/lib/usuarios/schedule";
import { PROJECT_COMPLEXITY_LABELS } from "./complexity-labels";
import {
  DEPENDENCY_TYPE_LABEL,
  formatCalendarDate,
  isClientRelevantDependency,
  RISK_LEVEL_LABEL,
  textToLines,
} from "./planning-approval-document";
import { hoursLabel } from "./planning-finance";
import { STAGE_ORDER, stagePosition, warrantyWindow } from "./stage-flow";
import {
  PROJECT_PLAN_STAGE_FIELD_META,
  PROJECT_PLAN_STAGE_TEMPLATE,
} from "./stages";

export const PROJECT_DOCUMENTATION_TITLE = "Documentação do projeto";

/** Mesmo default operacional do resto do ciclo de vida. */
const DEFAULT_WARRANTY_DAYS = 30;

export interface ProjectDocumentationTask {
  title: string;
  description: string | null;
  outcome: string | null;
  status: TaskStatus;
  /** Status concluído do espaço (`board.doneStatuses`), resolvido no loader. */
  done: boolean;
  stageCode: ProjectPlanStageCode | null;
  estimatedMinutes: number | null;
  isCritical: boolean;
  stageOutcome: TaskStageOutcome | null;
}

export interface ProjectDocumentationSource {
  brandName: string;
  clientName: string | null;
  plan: {
    name: string;
    planningRevision: number;
    problemStatement: string | null;
    objective: string | null;
    description: string | null;
    scopeIn: string | null;
    scopeOut: string | null;
    executionStrategy: string | null;
    complexity: ProjectComplexity | null;
    qaPlan: string | null;
    criticalPathSummary: string | null;
    startDate: Date;
    endDate: Date;
    betaActive: boolean;
    betaDays: number | null;
    warrantyDays: number | null;
    warrantyDaysSnapshot: number | null;
  };
  stages: {
    code: ProjectPlanStageCode;
    label: string;
    status: ProjectPlanStageStatus;
    startedAt: Date | null;
    completedAt: Date | null;
  }[];
  /** Na ordem de exibição dentro de cada etapa. */
  tasks: ProjectDocumentationTask[];
  risks: {
    title: string;
    probability: ProjectPlanRiskLevel;
    impact: ProjectPlanRiskLevel;
    mitigation: string | null;
    contingencyPlan: string | null;
  }[];
  dependencies: {
    type: ProjectPlanDependencyType;
    name: string;
    critical: boolean;
  }[];
  /** Conclusão do Beta: data de referência do documento e início da garantia. */
  betaCompletedAt: Date;
  generatedAt: Date;
  timeZone?: string;
}

function instantDate(d: Date | null, timeZone: string): string {
  return d ? d.toLocaleDateString("pt-BR", { timeZone }) : "—";
}

/** `startDate`/`endDate` são datas de calendário (sem fuso). */
function calendarDate(d: Date): string {
  return formatCalendarDate(d.toISOString().slice(0, 10)) ?? "—";
}

function lines(text: string | null): string[] {
  return text?.trim() ? textToLines(text) : [];
}

function filled(
  fields: DocumentTextEntry["fields"],
): DocumentTextEntry["fields"] {
  return fields.filter((f) => f.lines.length > 0);
}

function stageLabel(
  src: ProjectDocumentationSource,
  code: ProjectPlanStageCode,
): string {
  return (
    src.stages.find((s) => s.code === code)?.label ??
    PROJECT_PLAN_STAGE_TEMPLATE.find((s) => s.code === code)?.label ??
    code
  );
}

function taskMeta(t: ProjectDocumentationTask): string {
  const parts = [TASK_STATUS_LABELS[t.status] ?? t.status];
  if (t.stageOutcome && t.stageOutcome !== "PENDING") {
    parts.push(`Resultado: ${TASK_STAGE_OUTCOME_LABELS[t.stageOutcome]}`);
  }
  if (t.estimatedMinutes && t.estimatedMinutes > 0) {
    parts.push(`Estimativa: ${hoursLabel(t.estimatedMinutes)}`);
  }
  if (t.isCritical) parts.push("Caminho crítico");
  return parts.join(" · ");
}

/** Rótulos de descrição/resultado mudam por etapa (`stages.ts`). */
function taskEntry(t: ProjectDocumentationTask): DocumentTextEntry {
  const meta = t.stageCode ? PROJECT_PLAN_STAGE_FIELD_META[t.stageCode] : null;
  return {
    heading: t.title,
    meta: taskMeta(t),
    fields: filled([
      {
        label: meta?.descriptionLabel ?? "Descrição",
        lines: lines(t.description),
      },
      { label: meta?.outcomeLabel ?? "Resultado", lines: lines(t.outcome) },
    ]),
  };
}

function definitionSections(
  plan: ProjectDocumentationSource["plan"],
): DocumentPdfSection[] {
  const fields = filled([
    { label: "Problema", lines: lines(plan.problemStatement) },
    { label: "Objetivo", lines: lines(plan.objective) },
    { label: "Descrição", lines: lines(plan.description) },
    { label: "Escopo incluído", lines: lines(plan.scopeIn) },
    { label: "Fora do escopo", lines: lines(plan.scopeOut) },
    { label: "Estratégia de execução", lines: lines(plan.executionStrategy) },
    {
      label: "Complexidade",
      lines: plan.complexity
        ? [PROJECT_COMPLEXITY_LABELS[plan.complexity]]
        : [],
    },
  ]);
  return fields.length
    ? [{ type: "text", title: "Definição do projeto", entries: [{ fields }] }]
    : [];
}

function planningSections(
  src: ProjectDocumentationSource,
): DocumentPdfSection[] {
  const { plan } = src;
  const beta = plan.betaActive
    ? plan.betaDays != null
      ? `${plan.betaDays} dias de monitoramento`
      : "Monitoramento (dias a definir)"
    : "Sem período Beta";
  const sections: DocumentPdfSection[] = [
    {
      type: "text",
      title: "Planejamento técnico",
      entries: [
        {
          fields: filled([
            {
              label: "Cronograma planejado",
              lines: [
                `${calendarDate(plan.startDate)} a ${calendarDate(plan.endDate)}`,
              ],
            },
            { label: "Beta", lines: [beta] },
            {
              label: "Caminho crítico",
              lines: lines(plan.criticalPathSummary),
            },
            { label: "Plano de QA", lines: lines(plan.qaPlan) },
          ]),
        },
      ],
    },
  ];

  if (src.risks.length > 0) {
    sections.push({
      type: "text",
      title: "Riscos",
      entries: src.risks.map((r) => ({
        heading: r.title,
        meta: `Probabilidade: ${RISK_LEVEL_LABEL[r.probability]} · Impacto: ${RISK_LEVEL_LABEL[r.impact]}`,
        fields: filled([
          { label: "Mitigação", lines: lines(r.mitigation) },
          { label: "Plano B", lines: lines(r.contingencyPlan) },
        ]),
      })),
    });
  }

  const deps = src.dependencies.filter(isClientRelevantDependency);
  if (deps.length > 0) {
    sections.push({
      type: "table",
      title: "Dependências",
      columns: ["Dependência", "Tipo", "Crítica"],
      rows: deps.map((d) => [
        d.name,
        DEPENDENCY_TYPE_LABEL[d.type],
        d.critical ? "Sim" : "Não",
      ]),
    });
  }
  return sections;
}

export function buildProjectDocumentation(
  src: ProjectDocumentationSource,
): DocumentPdfSpec {
  const tz = src.timeZone ?? DEFAULT_TIMEZONE;
  const { plan } = src;
  const tasks = src.tasks.filter((t) => t.status !== "CANCELLED");

  const warrantyDays =
    plan.warrantyDaysSnapshot ?? plan.warrantyDays ?? DEFAULT_WARRANTY_DAYS;
  const warranty = warrantyWindow({
    betaCompletedAt: src.betaCompletedAt,
    warrantyDaysSnapshot: warrantyDays,
    now: src.generatedAt,
  });
  const estimatedMinutes = tasks.reduce(
    (sum, t) => sum + (t.estimatedMinutes ?? 0),
    0,
  );

  const sections: DocumentPdfSection[] = [
    {
      type: "kpis",
      title: "Resumo",
      items: [
        { label: "Cliente", value: src.clientName ?? "Projeto interno" },
        {
          label: "Cronograma planejado",
          value: `${calendarDate(plan.startDate)} a ${calendarDate(plan.endDate)}`,
        },
        {
          label: "Beta concluído em",
          value: instantDate(src.betaCompletedAt, tz),
        },
        {
          label: "Garantia",
          value: `${warrantyDays} dias`,
          hint: warranty ? `até ${instantDate(warranty.endAt, tz)}` : undefined,
        },
        {
          label: "Tarefas concluídas",
          value: `${tasks.filter((t) => t.done).length} de ${tasks.length}`,
        },
        {
          label: "Horas estimadas",
          value: estimatedMinutes > 0 ? hoursLabel(estimatedMinutes) : "—",
          hint: "Soma das estimativas das tarefas",
        },
      ],
    },
  ];

  const stages = [...src.stages].sort(
    (a, b) => stagePosition(a.code) - stagePosition(b.code),
  );
  if (stages.length > 0) {
    sections.push({
      type: "table",
      title: "Etapas do projeto",
      columns: ["Etapa", "Situação", "Início", "Conclusão"],
      rows: stages.map((s) => [
        s.label,
        STAGE_STATUS_LABELS[s.status],
        instantDate(s.startedAt, tz),
        instantDate(s.completedAt, tz),
      ]),
    });
  }

  const byStage = new Map<ProjectPlanStageCode | null, DocumentTextEntry[]>();
  for (const t of tasks) {
    const list = byStage.get(t.stageCode) ?? [];
    list.push(taskEntry(t));
    byStage.set(t.stageCode, list);
  }
  const taskSection = (title: string, entries: DocumentTextEntry[]) =>
    ({ type: "text", title, entries }) as const;

  // Ordem do próprio projeto: o que cada etapa decidiu, seguido das tarefas
  // dela — Backlog traz a definição; Planejamento, plano, riscos e dependências.
  for (const code of STAGE_ORDER) {
    if (code === "BACKLOG") sections.push(...definitionSections(plan));
    if (code === "PLANNING") sections.push(...planningSections(src));
    const entries = byStage.get(code);
    if (entries?.length) {
      sections.push(taskSection(`Tarefas — ${stageLabel(src, code)}`, entries));
    }
  }
  const loose = byStage.get(null);
  if (loose?.length) sections.push(taskSection("Outras tarefas", loose));

  const generatedAt = src.generatedAt.toLocaleString("pt-BR", {
    timeZone: tz,
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });

  return {
    eyebrow: `${src.brandName} · ${PROJECT_DOCUMENTATION_TITLE}`,
    title: plan.name,
    headerLines: [
      ...(src.clientName ? [`Cliente: ${src.clientName}`] : []),
      `Beta concluído em ${instantDate(src.betaCompletedAt, tz)} · Revisão do planejamento ${plan.planningRevision}`,
      `Gerado em ${generatedAt}`,
    ],
    runningHeader: `${src.brandName} · ${PROJECT_DOCUMENTATION_TITLE} · ${plan.name}`,
    pdfTitle: `${PROJECT_DOCUMENTATION_TITLE} — ${plan.name}`,
    sections,
  };
}

/** `documentacao-{projeto}-{AAAA-MM-DD}.pdf`, data da conclusão do Beta. */
export function projectDocumentationFileName(
  projectName: string,
  betaCompletedAt: Date,
  timeZone: string = DEFAULT_TIMEZONE,
): string {
  const slug = slugify(projectName).slice(0, 50).replace(/-$/, "") || "projeto";
  const day = betaCompletedAt.toLocaleDateString("en-CA", { timeZone });
  return `documentacao-${slug}-${day}.pdf`;
}

/** Título exibido na aba Arquivos. */
export function projectDocumentationTitle(projectName: string): string {
  return `${PROJECT_DOCUMENTATION_TITLE} — ${projectName.trim()}`;
}
