/**
 * Indicadores dos relatórios MyFamily (Fase C3) — lógica PURA.
 *
 * As queries agrupam no banco (groupBy/SUM/date_trunc) e entregam poucas
 * linhas; aqui essas linhas viram os números da tela, do PDF e do e-mail.
 * Um único lugar decide o que é "concluído", "em aberto", "bug do Beta" ou
 * "dentro do SLA" — a tela e os exports nunca recalculam por conta própria.
 */

import type {
  Priority,
  ProjectPlanStageStatus,
  TaskStatus,
  TicketBillingKind,
  TicketStatus,
  TicketWorkKind,
} from "@prisma/client";
import {
  BILLING_KIND_LABELS,
  TICKET_STATUSES,
  TICKET_STATUS_LABELS,
  WORK_KIND_LABELS,
} from "@backend/lib/tickets/types";
import {
  EXECUTOR_LABELS,
  PRIORITIES,
  PRIORITY_LABELS,
  TASK_STATUS_LABELS,
} from "@backend/lib/tarefas/types";
import type { JornadaDTO } from "@backend/lib/jornada/types";
import {
  bucketKeyOf,
  percentOf,
  pickGranularity,
  reportBuckets,
  type ReportGranularity,
} from "./period";
import type {
  ProjectHoursBudgetDTO,
  ReportCountRow,
  TaskGroupRow,
  TicketSlaState,
  TicketsReportDTO,
} from "./types";

// ---------------------------------------------------------------------------
// Tickets
// ---------------------------------------------------------------------------

/** Resolvido ou fechado = concluído. Cancelado fica à parte. */
export const TICKET_CONCLUDED_STATUSES: readonly TicketStatus[] = [
  "RESOLVED",
  "CLOSED",
];

/** Encerrados (concluídos ou cancelados): não "vencem" mais a triagem. */
export const TICKET_ENDED_STATUSES: readonly TicketStatus[] = [
  "RESOLVED",
  "CLOSED",
  "CANCELLED",
];

/**
 * Situação do chamado frente ao SLA de TRIAGEM (`createdAt` → `triageDueAt`
 * → `triagedAt`). A query agregada do relatório usa exatamente estas regras
 * (ver `tickets-report.ts`); o teste de integração prova que as duas batem.
 */
export function ticketSlaState(
  t: {
    status: TicketStatus;
    triageDueAt: Date | null;
    triagedAt: Date | null;
  },
  now: Date,
): TicketSlaState {
  if (!t.triageDueAt) return "NO_SLA";
  if (t.triagedAt) {
    return t.triagedAt.getTime() <= t.triageDueAt.getTime()
      ? "WITHIN"
      : "OUTSIDE";
  }
  if (TICKET_ENDED_STATUSES.includes(t.status)) return "NO_SLA";
  return t.triageDueAt.getTime() < now.getTime() ? "OVERDUE" : "PENDING";
}

export interface TicketGroupInput {
  status: TicketStatus;
  priority: Priority;
  category: string | null;
  workKind: TicketWorkKind | null;
  billingKind: TicketBillingKind;
  projectPlanId: string | null;
  _count: { _all: number };
}

const PRIORITY_ORDER: readonly Priority[] = [...PRIORITIES].reverse();
const BILLING_ORDER: readonly TicketBillingKind[] = [
  "BILLABLE",
  "NON_BILLABLE_PROJECT",
  "NON_BILLABLE_WARRANTY",
  "NON_BILLABLE_OTHER",
  "PENDING",
];

function bump(map: Map<string | null, number>, key: string | null, n: number) {
  map.set(key, (map.get(key) ?? 0) + n);
}

function byCountDesc(a: ReportCountRow, b: ReportCountRow) {
  return b.count - a.count || a.label.localeCompare(b.label, "pt-BR");
}

/**
 * Dobra o groupBy multi-dimensão dos chamados em totais, cortes e
 * classificação. Uma linha por combinação — somar por dimensão aqui evita
 * seis queries separadas.
 */
export function foldTicketGroups(
  rows: readonly TicketGroupInput[],
  labels: {
    projectName: (id: string) => string | undefined;
    categoryLabel: (value: string) => string;
  },
): Pick<
  TicketsReportDTO,
  | "totals"
  | "byStatus"
  | "byPriority"
  | "byCategory"
  | "byProject"
  | "byWorkKind"
  | "byBillingKind"
  | "classification"
> {
  const status = new Map<string | null, number>();
  const priority = new Map<string | null, number>();
  const category = new Map<string | null, number>();
  const project = new Map<string | null, number>();
  const workKind = new Map<string | null, number>();
  const billing = new Map<string | null, number>();
  const classification = {
    billable: 0,
    betaBugs: 0,
    warrantyBugs: 0,
    improvements: 0,
    nonBillableOther: 0,
    pendingBilling: 0,
  };
  let created = 0;
  let concluded = 0;
  let cancelled = 0;

  for (const r of rows) {
    const n = r._count._all;
    created += n;
    if (TICKET_CONCLUDED_STATUSES.includes(r.status)) concluded += n;
    if (r.status === "CANCELLED") cancelled += n;
    bump(status, r.status, n);
    bump(priority, r.priority, n);
    bump(category, r.category || null, n);
    bump(project, r.projectPlanId, n);
    bump(workKind, r.workKind, n);
    bump(billing, r.billingKind, n);

    if (r.billingKind === "BILLABLE") classification.billable += n;
    if (r.billingKind === "NON_BILLABLE_OTHER")
      classification.nonBillableOther += n;
    if (r.billingKind === "PENDING") classification.pendingBilling += n;
    if (r.workKind === "IMPROVEMENT") classification.improvements += n;
    if (r.workKind === "BUG" && r.billingKind === "NON_BILLABLE_PROJECT")
      classification.betaBugs += n;
    if (r.workKind === "BUG" && r.billingKind === "NON_BILLABLE_WARRANTY")
      classification.warrantyBugs += n;
  }

  return {
    totals: {
      created,
      concluded,
      cancelled,
      open: created - concluded - cancelled,
    },
    byStatus: TICKET_STATUSES.filter((s) => status.has(s)).map((s) => ({
      key: s,
      label: TICKET_STATUS_LABELS[s],
      count: status.get(s) ?? 0,
    })),
    byPriority: PRIORITY_ORDER.filter((p) => priority.has(p)).map((p) => ({
      key: p,
      label: PRIORITY_LABELS[p],
      count: priority.get(p) ?? 0,
    })),
    byCategory: [...category.entries()]
      .map(([key, count]) => ({
        key,
        label: key ? labels.categoryLabel(key) : "Sem categoria",
        count,
      }))
      .sort(byCountDesc),
    byProject: [...project.entries()]
      .map(([key, count]) => ({
        key,
        label: key
          ? (labels.projectName(key) ?? "Projeto removido")
          : "Sem projeto",
        count,
      }))
      .sort(byCountDesc),
    byWorkKind: (["BUG", "IMPROVEMENT", null] as const)
      .filter((k) => workKind.has(k))
      .map((k) => ({
        key: k,
        label: k ? WORK_KIND_LABELS[k] : "Não classificado",
        count: workKind.get(k) ?? 0,
      })),
    byBillingKind: BILLING_ORDER.filter((b) => billing.has(b)).map((b) => ({
      key: b,
      label: BILLING_KIND_LABELS[b],
      count: billing.get(b) ?? 0,
    })),
    classification,
  };
}

// ---------------------------------------------------------------------------
// Tarefas
// ---------------------------------------------------------------------------

/**
 * Uma fatia (responsável × projeto) de UM indicador do período. Cada
 * indicador vem da sua própria consulta, com a sua própria data — por isso
 * os campos são opcionais e somados aqui:
 * - `created`: criadas no período (`createdAt`);
 * - `done` / `estimatedSeconds`: concluídas no período (`completedAt`) e a
 *   estimativa delas;
 * - `pending`: em aberto hoje, criadas até o fim do período;
 * - `trackedSeconds`: apontado no período (`TaskTimeEntry.startedAt`).
 */
export interface TaskActivitySlice {
  assigneeId: string | null;
  projectPlanId: string | null;
  created?: number;
  done?: number;
  pending?: number;
  estimatedSeconds?: number;
  trackedSeconds?: number;
}

/**
 * Tarefas por status, responsável e projeto. `TaskGroupRow.total` = criadas
 * no período; as demais colunas seguem a régua de `TaskActivitySlice` — a
 * mesma dos cards, só quebrada por responsável/projeto.
 */
export function foldTaskActivity(
  slices: readonly TaskActivitySlice[],
  statusRows: readonly { status: TaskStatus; _count: { _all: number } }[],
  labels: {
    userName: (id: string) => string | undefined;
    projectName: (id: string) => string | undefined;
  },
): {
  byStatus: ReportCountRow[];
  byAssignee: TaskGroupRow[];
  byProject: TaskGroupRow[];
} {
  const status = new Map<TaskStatus, number>();
  const assignee = new Map<string | null, TaskGroupRow>();
  const project = new Map<string | null, TaskGroupRow>();

  const add = (
    map: Map<string | null, TaskGroupRow>,
    key: string | null,
    label: string,
    s: TaskActivitySlice,
  ) => {
    const acc = map.get(key) ?? {
      key,
      label,
      total: 0,
      done: 0,
      pending: 0,
      estimatedSeconds: 0,
      trackedSeconds: 0,
    };
    acc.total += s.created ?? 0;
    acc.done += s.done ?? 0;
    acc.pending += s.pending ?? 0;
    acc.estimatedSeconds += s.estimatedSeconds ?? 0;
    acc.trackedSeconds += s.trackedSeconds ?? 0;
    map.set(key, acc);
  };

  for (const r of statusRows) {
    status.set(r.status, (status.get(r.status) ?? 0) + r._count._all);
  }

  for (const r of slices) {
    add(
      assignee,
      r.assigneeId,
      r.assigneeId
        ? (labels.userName(r.assigneeId) ?? "Usuário removido")
        : "Sem responsável",
      r,
    );
    add(
      project,
      r.projectPlanId,
      r.projectPlanId
        ? (labels.projectName(r.projectPlanId) ?? "Projeto removido")
        : "Sem projeto",
      r,
    );
  }

  const hasActivity = (r: TaskGroupRow) =>
    r.total + r.done + r.pending + r.trackedSeconds > 0;
  // "Por projeto" é um gráfico de criadas × concluídas: projeto só com
  // pendentes (todo projeto com tarefa aberta) viraria barra vazia.
  const hasCreatedOrDone = (r: TaskGroupRow) => r.total + r.done > 0;
  const byActivity = (a: TaskGroupRow, b: TaskGroupRow) =>
    b.done - a.done ||
    b.total - a.total ||
    b.pending - a.pending ||
    a.label.localeCompare(b.label, "pt-BR");

  return {
    byStatus: [...status.entries()]
      .map(([key, count]) => ({
        key,
        label: TASK_STATUS_LABELS[key] ?? key,
        count,
      }))
      .sort(byCountDesc),
    byAssignee: [...assignee.values()].filter(hasActivity).sort(byActivity),
    byProject: [...project.values()].filter(hasCreatedOrDone).sort(byActivity),
  };
}

// ---------------------------------------------------------------------------
// Projetos
// ---------------------------------------------------------------------------

/**
 * Orçamento de horas no formato da Fase D. `approvedAdditionalMinutes` é 0
 * até existir aprovação de horas complementares — nunca inferido aqui.
 */
export function projectHoursBudget(input: {
  baselineMinutes: number;
  executedSeconds: number;
  approvedAdditionalMinutes?: number;
}): ProjectHoursBudgetDTO {
  const approvedAdditionalMinutes = input.approvedAdditionalMinutes ?? 0;
  const authorizedMinutes = input.baselineMinutes + approvedAdditionalMinutes;
  const executedMinutes = Math.round(input.executedSeconds / 60);
  const deviationMinutes = executedMinutes - authorizedMinutes;
  return {
    baselineMinutes: input.baselineMinutes,
    approvedAdditionalMinutes,
    authorizedMinutes,
    executedMinutes,
    deviationMinutes,
    deviationPercent: percentOf(deviationMinutes, authorizedMinutes),
  };
}

export function sumHoursBudgets(
  budgets: readonly ProjectHoursBudgetDTO[],
): ProjectHoursBudgetDTO {
  const baselineMinutes = budgets.reduce((s, b) => s + b.baselineMinutes, 0);
  const approvedAdditionalMinutes = budgets.reduce(
    (s, b) => s + b.approvedAdditionalMinutes,
    0,
  );
  const executedMinutes = budgets.reduce((s, b) => s + b.executedMinutes, 0);
  const authorizedMinutes = baselineMinutes + approvedAdditionalMinutes;
  const deviationMinutes = executedMinutes - authorizedMinutes;
  return {
    baselineMinutes,
    approvedAdditionalMinutes,
    authorizedMinutes,
    executedMinutes,
    deviationMinutes,
    deviationPercent: percentOf(deviationMinutes, authorizedMinutes),
  };
}

/** Quando o projeto terminou: a última conclusão entre as etapas — só se
 *  todas estão concluídas ou dispensadas. */
export function projectCompletedAt(
  stages: readonly {
    status: ProjectPlanStageStatus;
    completedAt: string | null;
  }[],
): string | null {
  if (
    stages.length === 0 ||
    !stages.every((s) => s.status === "DONE" || s.status === "SKIPPED")
  ) {
    return null;
  }
  const dates = stages
    .map((s) => s.completedAt)
    .filter((d): d is string => Boolean(d))
    .sort();
  return dates.length ? dates[dates.length - 1] : null;
}

/** Projeto "existiu" no período: criado antes do fim e não concluído antes
 *  do início. */
export function projectAliveInPeriod(
  project: { createdAt: Date; completedAt: string | null },
  bounds: { gte: Date; lt: Date },
): boolean {
  if (project.createdAt.getTime() >= bounds.lt.getTime()) return false;
  if (!project.completedAt) return true;
  return new Date(project.completedAt).getTime() >= bounds.gte.getTime();
}

// ---------------------------------------------------------------------------
// Jornada
// ---------------------------------------------------------------------------

export interface JornadaIndicatorsDTO {
  from: string;
  to: string;
  humanSeconds: number;
  regularSeconds: number;
  overtimeSeconds: number;
  unclassifiedSeconds: number;
  aiSeconds: number;
  systemSeconds: number;
  monitoringSeconds: number;
  assistedSeconds: number;
  totalSeconds: number;
  sessionCount: number;
  taskCount: number;
  daysWithWork: number;
  /** Jornada humana ÷ dias com trabalho humano. */
  avgHumanPerWorkedDaySeconds: number | null;
  /** Jornada humana atribuída ÷ colaboradores com apontamento. */
  avgHumanPerCollaboratorSeconds: number | null;
  byExecutor: { key: string; label: string; seconds: number }[];
  byUser: {
    userId: string;
    name: string;
    totalSeconds: number;
    regularSeconds: number;
    overtimeSeconds: number;
    unclassifiedSeconds: number;
    sessionCount: number;
    taskCount: number;
  }[];
  granularity: ReportGranularity;
  byBucket: {
    key: string;
    label: string;
    humanSeconds: number;
    assistedSeconds: number;
    totalSeconds: number;
  }[];
}

/**
 * Indicadores da Jornada a partir do `JornadaDTO` que a tela já recebe.
 * Soma só o que o DTO já agregou (dias e executores) — nunca relê
 * `TaskTimeEntry` nem soma `trackedSeconds` de tarefa por cima, o que
 * contaria o mesmo tempo duas vezes.
 */
export function summarizeJornada(dto: JornadaDTO): JornadaIndicatorsDTO {
  const exec = (e: string) =>
    dto.byExecutor.find((x) => x.executor === e)?.seconds ?? 0;
  const granularity = pickGranularity(dto.from, dto.to);
  const buckets = reportBuckets(dto.from, dto.to, granularity);
  const acc = new Map(
    buckets.map((b) => [
      b.key,
      {
        key: b.key,
        label: b.label,
        humanSeconds: 0,
        assistedSeconds: 0,
        totalSeconds: 0,
      },
    ]),
  );
  for (const day of dto.byDay) {
    const row = acc.get(bucketKeyOf(day.date, granularity));
    if (!row) continue;
    row.humanSeconds += day.humanSeconds;
    row.assistedSeconds += day.assistedSeconds;
    row.totalSeconds += day.totalSeconds;
  }
  const attributedHuman = dto.byUser.reduce((s, u) => s + u.totalSeconds, 0);

  return {
    from: dto.from,
    to: dto.to,
    humanSeconds: dto.humanSeconds,
    regularSeconds: dto.humanRegularSeconds,
    overtimeSeconds: dto.humanOvertimeSeconds,
    unclassifiedSeconds: dto.humanUnclassifiedSeconds,
    aiSeconds: exec("AI"),
    systemSeconds: exec("SYSTEM"),
    monitoringSeconds: exec("MONITORING"),
    assistedSeconds: dto.assistedSeconds,
    totalSeconds: dto.totalSeconds,
    sessionCount: dto.sessionCount,
    taskCount: dto.taskCount,
    daysWithWork: dto.daysWithWork,
    avgHumanPerWorkedDaySeconds:
      dto.daysWithWork > 0
        ? Math.round(dto.humanSeconds / dto.daysWithWork)
        : null,
    avgHumanPerCollaboratorSeconds:
      dto.byUser.length > 0
        ? Math.round(attributedHuman / dto.byUser.length)
        : null,
    byExecutor: dto.byExecutor.map((e) => ({
      key: e.executor,
      // "Eu (humano)" é o rótulo do cronômetro pessoal; relatório é da equipe.
      label:
        e.executor === "HUMAN"
          ? "Humano"
          : (EXECUTOR_LABELS[e.executor] ?? e.executor),
      seconds: e.seconds,
    })),
    byUser: dto.byUser
      .map((u) => ({
        userId: u.userId,
        name: u.name,
        totalSeconds: u.totalSeconds,
        regularSeconds: u.regularSeconds,
        overtimeSeconds: u.overtimeSeconds,
        unclassifiedSeconds: u.unclassifiedSeconds,
        sessionCount: u.sessionCount,
        taskCount: u.taskCount,
      }))
      .sort((a, b) => b.totalSeconds - a.totalSeconds),
    granularity,
    byBucket: [...acc.values()],
  };
}
