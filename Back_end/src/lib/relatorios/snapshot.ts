/**
 * Snapshot de relatório (Fase C3) — lógica PURA.
 *
 * PDF e e-mail não leem banco nem recalculam nada: recebem o DTO que a tela
 * recebe (mesma função de read-model, mesmos filtros) e o transformam aqui
 * numa estrutura neutra de seções (indicadores, barras, tabelas). O PDF
 * desenha essas seções; o e-mail as escreve em HTML escapado.
 *
 * Financeiro: o DTO já chega sem os campos para colaborador; ainda assim a
 * seção financeira só é montada com `meta.isAdmin` — duas travas.
 */

import { fmtDuration } from "@backend/lib/tarefas/time";
import { formatCurrencyValue } from "@backend/lib/currency";
import {
  PRIORITY_LABELS,
  TASK_STATUS_LABELS,
} from "@backend/lib/tarefas/types";
import { TICKET_STATUS_LABELS } from "@backend/lib/tickets/types";
import { MEETING_STATUS_LABELS } from "@backend/lib/reunioes/types";
import type { ProjectOverallStatus } from "@backend/lib/planejamentos/workspace";
import { DEFAULT_TIMEZONE } from "@backend/lib/usuarios/schedule";
import type { JornadaIndicatorsDTO } from "./indicators";
import { fmtDateBr, periodLabel } from "./period";
import type { ReportKind } from "./validation";
import type {
  ExecutiveReportDTO,
  ProjectsReportDTO,
  ReportCountRow,
  ReunioesReportDTO,
  TarefasReportDTO,
  TicketSlaState,
  TicketsReportDTO,
} from "./types";

export interface SnapshotKpi {
  label: string;
  value: string;
  hint?: string;
}

export interface SnapshotBarRow {
  label: string;
  values: number[];
  display: string;
}

export type SnapshotSection =
  | { type: "kpis"; title: string; items: SnapshotKpi[] }
  | {
      type: "bars";
      title: string;
      legend?: string[];
      rows: SnapshotBarRow[];
    }
  | {
      type: "table";
      title: string;
      columns: string[];
      rows: string[][];
      note?: string;
    }
  | { type: "note"; text: string };

export interface ReportSnapshot {
  kind: ReportKind;
  title: string;
  spaceName: string;
  periodLabel: string;
  generatedAtLabel: string;
  filterLabels: string[];
  sections: SnapshotSection[];
}

export interface SnapshotMeta {
  spaceName: string;
  from: string;
  to: string;
  generatedAt: Date;
  /** Ex.: "Colaborador: Ana", "Projeto: Portal B2B". */
  filterLabels: string[];
  isAdmin: boolean;
}

export const REPORT_TITLES: Record<ReportKind, string> = {
  executivo: "Resumo Executivo",
  jornada: "Jornada",
  tarefas: "Tarefas",
  projetos: "Projetos",
  tickets: "Tickets e SLA",
  reunioes: "Reuniões",
};

const OVERALL_LABELS: Record<ProjectOverallStatus, string> = {
  IN_PROGRESS: "Em execução",
  IN_WARRANTY: "Em garantia",
  WARRANTY_ENDED: "Garantia encerrada",
  COMPLETED: "Concluído",
  CANCELLED: "Cancelado",
};

const SLA_LABELS: Record<TicketSlaState, string> = {
  WITHIN: "No prazo",
  OUTSIDE: "Fora do prazo",
  OVERDUE: "Vencido",
  PENDING: "Aguardando",
  NO_SLA: "Sem prazo",
};

/** Linhas de tabela no PDF/e-mail — o resto fica na tela, paginado. */
export const SNAPSHOT_TABLE_LIMIT = 100;

export function fmtMoneyCents(cents: number | null | undefined): string {
  if (cents == null) return "—";
  return `R$ ${formatCurrencyValue(cents / 100)}`;
}

export function fmtMinutes(minutes: number): string {
  const sign = minutes < 0 ? "-" : "";
  return `${sign}${fmtDuration(Math.abs(minutes) * 60)}`;
}

function fmtSignedSeconds(seconds: number): string {
  if (seconds === 0) return "0min";
  return `${seconds > 0 ? "+" : "-"}${fmtDuration(Math.abs(seconds))}`;
}

function pct(v: number | null): string {
  return v == null ? "—" : `${v}%`;
}

function fmtDateTimeBr(iso: string | Date): string {
  const d = typeof iso === "string" ? new Date(iso) : iso;
  return new Intl.DateTimeFormat("pt-BR", {
    timeZone: DEFAULT_TIMEZONE,
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(d);
}

function dateOnlyBr(iso: string | null): string {
  if (!iso) return "—";
  return new Intl.DateTimeFormat("pt-BR", {
    timeZone: DEFAULT_TIMEZONE,
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  }).format(new Date(iso));
}

function countBars(title: string, rows: readonly ReportCountRow[]) {
  return {
    type: "bars" as const,
    title,
    rows: rows.map((r) => ({
      label: r.label,
      values: [r.count],
      display: String(r.count),
    })),
  };
}

function limitedTable(
  title: string,
  columns: string[],
  rows: string[][],
  total: number,
): SnapshotSection {
  const shown = rows.slice(0, SNAPSHOT_TABLE_LIMIT);
  return {
    type: "table",
    title,
    columns,
    rows: shown,
    note:
      total > shown.length
        ? `Mostrando ${shown.length} de ${total}. A lista completa está na tela de Relatórios.`
        : undefined,
  };
}

function base(
  kind: ReportKind,
  meta: SnapshotMeta,
  sections: SnapshotSection[],
): ReportSnapshot {
  return {
    kind,
    title: REPORT_TITLES[kind],
    spaceName: meta.spaceName,
    periodLabel: periodLabel(meta.from, meta.to),
    generatedAtLabel: fmtDateTimeBr(meta.generatedAt),
    filterLabels: meta.filterLabels,
    sections,
  };
}

// ---------------------------------------------------------------------------

export function executiveSnapshot(
  dto: ExecutiveReportDTO,
  meta: SnapshotMeta,
): ReportSnapshot {
  const sections: SnapshotSection[] = [];
  if (dto.projects) {
    sections.push({
      type: "kpis",
      title: "Projetos",
      items: [
        { label: "Ativos", value: String(dto.projects.active) },
        { label: "Em Beta", value: String(dto.projects.inBeta) },
        { label: "Em garantia", value: String(dto.projects.inWarranty) },
        {
          label: "Criados no período",
          value: String(dto.projects.createdInPeriod),
        },
        {
          label: "Concluídos no período",
          value: String(dto.projects.completedInPeriod),
        },
      ],
    });
    sections.push(countBars("Projetos por etapa", dto.projects.byStage));
  }
  sections.push({
    type: "kpis",
    title: "Tarefas",
    items: [
      { label: "Criadas", value: String(dto.tasks.created) },
      { label: "Concluídas", value: String(dto.tasks.done) },
      { label: "Pendentes", value: String(dto.tasks.pending) },
      { label: "Atrasadas", value: String(dto.tasks.overdue) },
      {
        label: "Taxa de conclusão",
        value: pct(dto.tasks.completionRatePercent),
      },
    ],
  });
  if (dto.tickets) {
    sections.push({
      type: "kpis",
      title: "Tickets",
      items: [
        { label: "Criados", value: String(dto.tickets.created) },
        { label: "Concluídos", value: String(dto.tickets.concluded) },
        { label: "Em aberto", value: String(dto.tickets.open) },
        { label: "Cancelados", value: String(dto.tickets.cancelled) },
        {
          label: "SLA de triagem",
          value: pct(dto.tickets.slaWithinPercent),
          hint: "dentro do prazo",
        },
        { label: "Triagem vencida", value: String(dto.tickets.overdueNow) },
      ],
    });
  }
  sections.push({
    type: "kpis",
    title: "Horas",
    items: [
      {
        label: "Planejadas",
        value: fmtDuration(dto.hours.plannedSeconds),
        hint: "estimativa das tarefas concluídas no período",
      },
      {
        label: "Executadas",
        value: fmtDuration(dto.hours.executedSeconds),
        hint: "nas mesmas tarefas",
      },
      {
        label: "Desvio",
        value: fmtSignedSeconds(dto.hours.deviationSeconds),
        hint:
          dto.hours.deviationPercent == null
            ? "sem estimativa"
            : `${dto.hours.deviationPercent > 0 ? "+" : ""}${dto.hours.deviationPercent}%`,
      },
      {
        label: "Apontado no período",
        value: fmtDuration(dto.hours.registeredSeconds),
        hint: "sessões da Jornada",
      },
    ],
  });
  sections.push({
    type: "kpis",
    title: "Reuniões",
    items: [
      { label: "Reuniões", value: String(dto.meetings.count) },
      {
        label: "Tempo total",
        value: fmtDuration(dto.meetings.durationSeconds),
      },
      { label: "Tarefas geradas", value: String(dto.meetings.tasksGenerated) },
    ],
  });
  return base("executivo", meta, sections);
}

export function ticketsSnapshot(
  dto: TicketsReportDTO,
  meta: SnapshotMeta,
): ReportSnapshot {
  const showMoney = meta.isAdmin && dto.financial != null;
  const sections: SnapshotSection[] = [
    {
      type: "kpis",
      title: "Chamados",
      items: [
        { label: "Criados", value: String(dto.totals.created) },
        { label: "Concluídos", value: String(dto.totals.concluded) },
        { label: "Em aberto", value: String(dto.totals.open) },
        { label: "Cancelados", value: String(dto.totals.cancelled) },
      ],
    },
    {
      type: "kpis",
      title: "Classificação",
      items: [
        { label: "Faturáveis", value: String(dto.classification.billable) },
        { label: "Bugs do Beta", value: String(dto.classification.betaBugs) },
        {
          label: "Bugs em garantia",
          value: String(dto.classification.warrantyBugs),
        },
        { label: "Melhorias", value: String(dto.classification.improvements) },
        {
          label: "Não faturável (outros)",
          value: String(dto.classification.nonBillableOther),
        },
        {
          label: "Cobrança a definir",
          value: String(dto.classification.pendingBilling),
        },
      ],
    },
    {
      type: "kpis",
      title: "SLA de triagem",
      items: [
        {
          label: "Dentro do prazo",
          value: pct(dto.sla.withinPercent),
          hint: `${dto.sla.withinSla} de ${dto.sla.triagedWithSla} triados`,
        },
        { label: "Fora do prazo", value: String(dto.sla.outsideSla) },
        { label: "Vencidos agora", value: String(dto.sla.overdueNow) },
        {
          label: "Aguardando no prazo",
          value: String(dto.sla.pendingWithinSla),
        },
        { label: "Sem prazo", value: String(dto.sla.withoutSla) },
        {
          label: "Tempo médio até triagem",
          value:
            dto.sla.avgTriageSeconds == null
              ? "—"
              : fmtDuration(dto.sla.avgTriageSeconds),
        },
        {
          label: "Mediana até triagem",
          value:
            dto.sla.medianTriageSeconds == null
              ? "—"
              : fmtDuration(dto.sla.medianTriageSeconds),
        },
      ],
    },
  ];
  if (showMoney && dto.financial) {
    sections.push({
      type: "kpis",
      title: "Financeiro (administração)",
      items: [
        {
          label: "Chamados faturáveis",
          value: String(dto.financial.billableCount),
        },
        {
          label: "Horas estimadas",
          value: fmtMinutes(dto.financial.billableEstimatedMinutes),
        },
        {
          label: "Valor estimado",
          value: fmtMoneyCents(dto.financial.billableEstimatedAmountCents),
        },
      ],
    });
  }
  sections.push({
    type: "bars",
    title: "Evolução: criados × concluídos",
    legend: ["Criados", "Concluídos"],
    rows: dto.evolution.map((p) => ({
      label: p.label,
      values: [p.created, p.concluded],
      display: `${p.created} / ${p.concluded}`,
    })),
  });
  sections.push(countBars("Por status", dto.byStatus));
  sections.push(countBars("Por prioridade", dto.byPriority));
  sections.push(countBars("Por categoria", dto.byCategory));
  sections.push(countBars("Por projeto", dto.byProject));
  sections.push(countBars("Bug × melhoria", dto.byWorkKind));
  sections.push(countBars("Por cobrança", dto.byBillingKind));
  const columns = [
    "Código",
    "Título",
    "Status",
    "Prioridade",
    "Projeto",
    "Aberto em",
    "SLA",
  ];
  if (showMoney) columns.push("Valor estimado");
  sections.push(
    limitedTable(
      "Chamados do período",
      columns,
      dto.tickets.items.map((t) => {
        const row = [
          t.code,
          t.title,
          TICKET_STATUS_LABELS[t.status],
          PRIORITY_LABELS[t.priority],
          t.projectName ?? "—",
          dateOnlyBr(t.createdAt),
          SLA_LABELS[t.slaState],
        ];
        if (showMoney) row.push(fmtMoneyCents(t.estimatedAmountCents));
        return row;
      }),
      dto.tickets.total,
    ),
  );
  sections.push({
    type: "note",
    text: "Concluídos = situação atual dos chamados abertos no período. Tempo de resolução não é calculado: o chamado não registra a data em que foi resolvido.",
  });
  return base("tickets", meta, sections);
}

export function tarefasSnapshot(
  dto: TarefasReportDTO,
  meta: SnapshotMeta,
): ReportSnapshot {
  return base("tarefas", meta, [
    {
      type: "kpis",
      title: "Tarefas no período",
      items: [
        { label: "Criadas", value: String(dto.totalCreated) },
        { label: "Concluídas", value: String(dto.done) },
        {
          label: "Pendentes",
          value: String(dto.inProgress),
          hint: "em aberto hoje",
        },
        { label: "Atrasadas", value: String(dto.overdue) },
        { label: "Canceladas", value: String(dto.cancelled) },
        { label: "Taxa de conclusão", value: pct(dto.completionRatePercent) },
        {
          label: "Tempo executado",
          value: fmtDuration(dto.trackedSeconds),
          hint: "apontado no período",
        },
        {
          label: "Estimado",
          value: fmtDuration(dto.estimatedSeconds),
          hint: "das concluídas",
        },
        {
          label: "Estimado × executado",
          value: pct(dto.adherencePercent),
          hint: `executado nas concluídas: ${fmtDuration(dto.doneTrackedSeconds)}`,
        },
      ],
    },
    {
      type: "note",
      text: "Cada indicador conta o que aconteceu no período: criadas pela data de criação, concluídas pela data de conclusão, canceladas pela data de cancelamento, tempo pelos apontamentos. Pendentes = em aberto hoje.",
    },
    {
      type: "bars",
      title: "Evolução: criadas × concluídas",
      legend: ["Criadas", "Concluídas"],
      rows: dto.evolution.map((p) => ({
        label: p.label,
        values: [p.created, p.completed],
        display: `${p.created} / ${p.completed}`,
      })),
    },
    countBars("Por status", dto.byStatus),
    {
      type: "bars",
      title: "Por responsável",
      legend: ["Criadas", "Concluídas"],
      rows: dto.byAssignee.map((a) => ({
        label: a.label,
        values: [a.total, a.done],
        display: `${a.total} / ${a.done}`,
      })),
    },
    {
      type: "table",
      title: "Estimado × executado por responsável",
      columns: [
        "Responsável",
        "Criadas",
        "Concluídas",
        "Pendentes",
        "Estimado (concluídas)",
        "Apontado no período",
      ],
      rows: dto.byAssignee.map((a) => [
        a.label,
        String(a.total),
        String(a.done),
        String(a.pending),
        fmtDuration(a.estimatedSeconds),
        fmtDuration(a.trackedSeconds),
      ]),
    },
    {
      type: "bars",
      title: "Por projeto",
      legend: ["Criadas", "Concluídas"],
      rows: dto.byProject.map((p) => ({
        label: p.label,
        values: [p.total, p.done],
        display: `${p.total} / ${p.done}`,
      })),
    },
    limitedTable(
      "Tarefas do período",
      [
        "Tarefa",
        "Status",
        "Responsável",
        "Prazo",
        "Apontado no período",
        "Projeto",
      ],
      dto.tasks.items.map((t) => [
        t.title,
        TASK_STATUS_LABELS[t.status] ?? t.status,
        t.assigneeName ?? "—",
        t.dueDate ? fmtDateBr(t.dueDate) : "—",
        fmtDuration(t.periodSeconds),
        t.projectPlanName ?? "—",
      ]),
      dto.tasks.total,
    ),
  ]);
}

export function projetosSnapshot(
  dto: ProjectsReportDTO,
  meta: SnapshotMeta,
): ReportSnapshot {
  const showMoney = meta.isAdmin && dto.financialVisible;
  const columns = [
    "Projeto",
    "Situação",
    "Progresso",
    "Autorizado",
    "Executado",
    "Chamados no período",
    "Reserva restante",
  ];
  if (showMoney) columns.push("Estimado faturável (chamados)");
  return base("projetos", meta, [
    {
      type: "kpis",
      title: "Projetos",
      items: [
        { label: "No período", value: String(dto.totals.listed) },
        { label: "Criados", value: String(dto.totals.createdInPeriod) },
        { label: "Concluídos", value: String(dto.totals.completedInPeriod) },
        { label: "Ativos", value: String(dto.totals.active) },
        { label: "Em Beta", value: String(dto.totals.inBeta) },
        { label: "Em garantia", value: String(dto.totals.inWarranty) },
        {
          label: "Garantia encerrada",
          value: String(dto.totals.warrantyEnded),
        },
      ],
    },
    {
      type: "kpis",
      title: "Horas",
      items: [
        { label: "Baseline", value: fmtMinutes(dto.hours.baselineMinutes) },
        {
          label: "Adicional aprovado",
          value: fmtMinutes(dto.hours.approvedAdditionalMinutes),
        },
        { label: "Autorizado", value: fmtMinutes(dto.hours.authorizedMinutes) },
        { label: "Executado", value: fmtMinutes(dto.hours.executedMinutes) },
        {
          label: "Desvio",
          value: fmtMinutes(dto.hours.deviationMinutes),
          hint: pct(dto.hours.deviationPercent),
        },
      ],
    },
    {
      type: "kpis",
      title: "Reserva do Beta e garantia",
      items: [
        { label: "Reserva", value: fmtMinutes(dto.beta.reserveMinutes) },
        { label: "Consumido", value: fmtMinutes(dto.beta.usedMinutes) },
        { label: "Restante", value: fmtMinutes(dto.beta.remainingMinutes) },
        { label: "Excedente", value: fmtMinutes(dto.beta.overflowMinutes) },
        { label: "Garantias ativas", value: String(dto.warranty.active) },
        { label: "Garantias encerradas", value: String(dto.warranty.ended) },
        { label: "Chamados em garantia", value: String(dto.warranty.tickets) },
        {
          label: "Horas em garantia",
          value: fmtDuration(dto.warranty.trackedSeconds),
        },
      ],
    },
    countBars("Por etapa", dto.byStage),
    {
      type: "bars",
      title: "Autorizado × executado",
      legend: ["Autorizado", "Executado"],
      rows: dto.projects.map((p) => ({
        label: p.name,
        values: [p.hours.authorizedMinutes, p.hours.executedMinutes],
        display: `${fmtMinutes(p.hours.authorizedMinutes)} / ${fmtMinutes(p.hours.executedMinutes)}`,
      })),
    },
    {
      type: "bars",
      title: "Chamados de correção no período",
      rows: dto.projects.map((p) => ({
        label: p.name,
        values: [p.tickets.inPeriod],
        display: String(p.tickets.inPeriod),
      })),
    },
    {
      type: "bars",
      title: "Bugs do Beta no período",
      rows: dto.projects.map((p) => ({
        label: p.name,
        values: [p.tickets.betaBugsInPeriod],
        display: String(p.tickets.betaBugsInPeriod),
      })),
    },
    {
      type: "bars",
      title: "Consumo da reserva do Beta",
      legend: ["Consumido", "Restante"],
      rows: dto.projects
        .filter((p) => p.betaReserve.reserveMinutes > 0)
        .map((p) => ({
          label: p.name,
          values: [p.betaReserve.usedMinutes, p.betaReserve.remainingMinutes],
          display: `${fmtMinutes(p.betaReserve.usedMinutes)} / ${fmtMinutes(p.betaReserve.remainingMinutes)}`,
        })),
    },
    limitedTable(
      "Projetos",
      columns,
      dto.projects.map((p) => {
        const row = [
          p.name,
          p.overallStatus === "COMPLETED"
            ? OVERALL_LABELS.COMPLETED
            : (p.currentStageLabel ?? OVERALL_LABELS[p.overallStatus]),
          pct(p.progress.progressPercent),
          fmtMinutes(p.hours.authorizedMinutes),
          fmtMinutes(p.hours.executedMinutes),
          String(p.tickets.inPeriod),
          p.betaReserve.reserveMinutes > 0
            ? fmtMinutes(p.betaReserve.remainingMinutes)
            : "—",
        ];
        if (showMoney) row.push(fmtMoneyCents(p.billableAmountInPeriodCents));
        return row;
      }),
      dto.projects.length,
    ),
    {
      type: "note",
      text: "Etapa, reserva e garantia mostram a situação atual. Chamados contam só correções com vínculo aprovado. Adicional aprovado fica em 0 até existir aprovação de horas complementares.",
    },
  ]);
}

export function jornadaSnapshot(
  ind: JornadaIndicatorsDTO,
  meta: SnapshotMeta,
): ReportSnapshot {
  return base("jornada", meta, [
    {
      type: "kpis",
      title: "Tempo apontado",
      items: [
        { label: "Humano", value: fmtDuration(ind.humanSeconds) },
        { label: "Horas regulares", value: fmtDuration(ind.regularSeconds) },
        { label: "Horas extras", value: fmtDuration(ind.overtimeSeconds) },
        {
          label: "Não classificado",
          value: fmtDuration(ind.unclassifiedSeconds),
        },
        { label: "IA", value: fmtDuration(ind.aiSeconds) },
        { label: "Sistema", value: fmtDuration(ind.systemSeconds) },
        { label: "Monitoramento", value: fmtDuration(ind.monitoringSeconds) },
        { label: "Total", value: fmtDuration(ind.totalSeconds) },
      ],
    },
    {
      type: "kpis",
      title: "Médias",
      items: [
        { label: "Dias com trabalho", value: String(ind.daysWithWork) },
        {
          label: "Humano por dia trabalhado",
          value:
            ind.avgHumanPerWorkedDaySeconds == null
              ? "—"
              : fmtDuration(ind.avgHumanPerWorkedDaySeconds),
        },
        {
          label: "Humano por colaborador",
          value:
            ind.avgHumanPerCollaboratorSeconds == null
              ? "—"
              : fmtDuration(ind.avgHumanPerCollaboratorSeconds),
        },
        { label: "Sessões", value: String(ind.sessionCount) },
        { label: "Tarefas", value: String(ind.taskCount) },
      ],
    },
    {
      type: "bars",
      title: "Por executor",
      rows: ind.byExecutor.map((e) => ({
        label: e.label,
        values: [e.seconds],
        display: fmtDuration(e.seconds),
      })),
    },
    {
      type: "bars",
      title:
        ind.granularity === "day"
          ? "Por dia"
          : ind.granularity === "week"
            ? "Por semana"
            : "Por mês",
      legend: ["Humano", "Assistido"],
      rows: ind.byBucket.map((b) => ({
        label: b.label,
        values: [b.humanSeconds, b.assistedSeconds],
        display: fmtDuration(b.totalSeconds),
      })),
    },
    {
      type: "table",
      title: "Por colaborador",
      columns: ["Colaborador", "Total", "Regulares", "Extras", "Sessões"],
      rows: ind.byUser.map((u) => [
        u.name,
        fmtDuration(u.totalSeconds),
        fmtDuration(u.regularSeconds),
        fmtDuration(u.overtimeSeconds),
        String(u.sessionCount),
      ]),
    },
  ]);
}

export function reunioesSnapshot(
  dto: ReunioesReportDTO,
  meta: SnapshotMeta,
): ReportSnapshot {
  return base("reunioes", meta, [
    {
      type: "kpis",
      title: "Reuniões",
      items: [
        { label: "Reuniões", value: String(dto.totalMeetings) },
        { label: "Tempo total", value: fmtDuration(dto.totalDurationSeconds) },
        { label: "Encerradas", value: String(dto.byStatus.ENDED) },
        { label: "Em andamento", value: String(dto.byStatus.IN_PROGRESS) },
        { label: "Canceladas", value: String(dto.byStatus.CANCELLED) },
        { label: "Tarefas geradas", value: String(dto.tasksGenerated) },
        {
          label: "Tarefas pendentes",
          value: String(dto.tasksGeneratedPending),
        },
        { label: "Projetos relacionados", value: String(dto.relatedProjects) },
        { label: "Projetos originados", value: String(dto.originatedProjects) },
      ],
    },
    {
      type: "bars",
      title: "Reuniões por período",
      rows: dto.evolution.map((p) => ({
        label: p.label,
        values: [p.count],
        display: `${p.count} · ${fmtDuration(p.durationSeconds)}`,
      })),
    },
    countBars("Por projeto", dto.byProject),
    limitedTable(
      "Reuniões do período",
      ["Reunião", "Início", "Duração", "Responsável", "Tarefas", "Status"],
      dto.meetings.items.map((m) => [
        m.title,
        fmtDateTimeBr(m.startedAt),
        fmtDuration(m.durationSeconds),
        m.responsavelName ?? "—",
        String(m.tasksGenerated),
        MEETING_STATUS_LABELS[m.status],
      ]),
      dto.meetings.total,
    ),
  ]);
}
