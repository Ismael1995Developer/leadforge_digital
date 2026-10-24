/**
 * Relatório de Tickets / SLA (MyFamily Fase C3).
 *
 * Conjunto = chamados do tenant+espaço ABERTOS no período (`createdAt`),
 * refinado por projeto (vínculo de correção aprovado — nunca o chamado que
 * originou um projeto) e por colaborador (responsável pela tarefa do
 * chamado). Tudo agregado no banco, em número fixo de queries:
 *
 * 1. groupBy multi-dimensão → totais, cortes e classificação (`indicators`);
 * 2. SLA de triagem numa query com `FILTER` (média e mediana no Postgres);
 * 3. evolução por dia/semana/mês com `date_trunc`;
 * 4. uma página de linhas + nomes de projeto em lote;
 * 5. (admin) soma dos valores estimados faturáveis.
 *
 * "Concluído" é a situação ATUAL (resolvido/fechado) dos chamados abertos no
 * período: o chamado não guarda data de resolução confiável, então o
 * relatório não inventa "tempo de resolução".
 */

import { Prisma, type TicketStatus } from "@prisma/client";
import { prisma } from "@backend/lib/prisma";
import { getTicketForm, labelOf } from "@backend/lib/tickets/form-config";
import {
  foldTicketGroups,
  TICKET_CONCLUDED_STATUSES,
  TICKET_ENDED_STATUSES,
  ticketSlaState,
} from "./indicators";
import {
  fillBuckets,
  percentOf,
  pickGranularity,
  reportBuckets,
  reportPeriodBounds,
} from "./period";
import { sqlAnd, sqlBucket, sqlTs } from "./sql";
import type { ReportContext, ReportFilters } from "./context";
import type {
  Pagination,
  TicketReportRow,
  TicketsFinancialDTO,
  TicketsReportDTO,
  TicketsSlaDTO,
} from "./types";

export interface TicketScope {
  where: Prisma.TicketWhereInput;
  sql: Prisma.Sql;
}

/** Escopo único do relatório — o MESMO filtro vira `where` do Prisma e SQL. */
export async function ticketScope(
  ctx: ReportContext,
  filters: ReportFilters,
): Promise<TicketScope> {
  const bounds = reportPeriodBounds(filters.from, filters.to);

  // Colaborador = responsável pela tarefa do chamado. Uma query só, com os
  // ids das tarefas dele que vieram de chamado.
  let taskIds: string[] | undefined;
  if (filters.userId) {
    const tasks = await prisma.task.findMany({
      where: {
        tenantId: ctx.tenantId,
        space: ctx.space.id,
        assigneeId: filters.userId,
        ticketId: { not: null },
        deletedAt: null,
      },
      select: { id: true },
    });
    taskIds = tasks.map((t) => t.id);
  }

  const where: Prisma.TicketWhereInput = {
    tenantId: ctx.tenantId,
    space: ctx.space.id,
    deletedAt: null,
    createdAt: bounds,
    ...(filters.projectPlanId ? { projectPlanId: filters.projectPlanId } : {}),
    ...(filters.clientId ? { clientId: filters.clientId } : {}),
    ...(taskIds ? { taskId: { in: taskIds } } : {}),
  };

  const parts: Prisma.Sql[] = [
    Prisma.sql`"tenantId" = ${ctx.tenantId}`,
    Prisma.sql`"space" = ${ctx.space.id}`,
    Prisma.sql`"deletedAt" IS NULL`,
    Prisma.sql`"createdAt" >= ${sqlTs(bounds.gte)}`,
    Prisma.sql`"createdAt" < ${sqlTs(bounds.lt)}`,
  ];
  if (filters.projectPlanId) {
    parts.push(Prisma.sql`"projectPlanId" = ${filters.projectPlanId}`);
  }
  if (filters.clientId) {
    parts.push(Prisma.sql`"clientId" = ${filters.clientId}`);
  }
  if (taskIds) {
    parts.push(
      taskIds.length
        ? Prisma.sql`"taskId" IN (${Prisma.join(taskIds)})`
        : Prisma.sql`FALSE`,
    );
  }
  return { where, sql: sqlAnd(parts) };
}

const ENDED_SQL = Prisma.join(
  TICKET_ENDED_STATUSES.map((s) => Prisma.sql`${s}`),
);
const CONCLUDED_SQL = Prisma.join(
  TICKET_CONCLUDED_STATUSES.map((s) => Prisma.sql`${s}`),
);

interface SlaRow {
  within: number;
  outside: number;
  overdue: number;
  pending: number;
  total: number;
  avg_seconds: number | null;
  median_seconds: number | null;
}

/** Mesmas regras de `ticketSlaState`, agregadas no banco. */
export async function loadSla(
  scope: TicketScope,
  now: Date,
): Promise<TicketsSlaDTO> {
  const [row] = await prisma.$queryRaw<SlaRow[]>(Prisma.sql`
    SELECT
      count(*) FILTER (WHERE "triageDueAt" IS NOT NULL AND "triagedAt" IS NOT NULL
        AND "triagedAt" <= "triageDueAt")::int AS within,
      count(*) FILTER (WHERE "triageDueAt" IS NOT NULL AND "triagedAt" IS NOT NULL
        AND "triagedAt" > "triageDueAt")::int AS outside,
      count(*) FILTER (WHERE "triageDueAt" IS NOT NULL AND "triagedAt" IS NULL
        AND "status"::text NOT IN (${ENDED_SQL})
        AND "triageDueAt" < ${sqlTs(now)})::int AS overdue,
      count(*) FILTER (WHERE "triageDueAt" IS NOT NULL AND "triagedAt" IS NULL
        AND "status"::text NOT IN (${ENDED_SQL})
        AND "triageDueAt" >= ${sqlTs(now)})::int AS pending,
      count(*)::int AS total,
      (avg(EXTRACT(EPOCH FROM ("triagedAt" - "createdAt")))
        FILTER (WHERE "triagedAt" IS NOT NULL))::float8 AS avg_seconds,
      (percentile_cont(0.5) WITHIN GROUP
        (ORDER BY EXTRACT(EPOCH FROM ("triagedAt" - "createdAt")))
        FILTER (WHERE "triagedAt" IS NOT NULL))::float8 AS median_seconds
    FROM "Ticket"
    WHERE ${scope.sql}
  `);
  const within = row?.within ?? 0;
  const outside = row?.outside ?? 0;
  const overdue = row?.overdue ?? 0;
  const pending = row?.pending ?? 0;
  const total = row?.total ?? 0;
  const round = (v: number | null | undefined) =>
    v == null ? null : Math.max(0, Math.round(Number(v)));
  return {
    triagedWithSla: within + outside,
    withinSla: within,
    outsideSla: outside,
    withinPercent: percentOf(within, within + outside),
    overdueNow: overdue,
    pendingWithinSla: pending,
    withoutSla: total - within - outside - overdue - pending,
    avgTriageSeconds: round(row?.avg_seconds),
    medianTriageSeconds: round(row?.median_seconds),
  };
}

/**
 * Totais + SLA — o que o Executivo precisa, sem linhas nem evolução.
 */
export async function loadTicketKpis(
  ctx: ReportContext,
  filters: ReportFilters,
): Promise<Pick<TicketsReportDTO, "totals" | "sla">> {
  const scope = await ticketScope(ctx, filters);
  const [statusGroups, sla] = await Promise.all([
    prisma.ticket.groupBy({
      by: ["status"],
      where: scope.where,
      _count: { _all: true },
    }),
    loadSla(scope, ctx.now),
  ]);
  let created = 0;
  let concluded = 0;
  let cancelled = 0;
  for (const g of statusGroups) {
    created += g._count._all;
    if (TICKET_CONCLUDED_STATUSES.includes(g.status)) {
      concluded += g._count._all;
    }
    if (g.status === "CANCELLED") cancelled += g._count._all;
  }
  return {
    totals: {
      created,
      concluded,
      cancelled,
      open: created - concluded - cancelled,
    },
    sla,
  };
}

export async function getTicketsReport(
  ctx: ReportContext,
  filters: ReportFilters & Pagination,
): Promise<TicketsReportDTO> {
  const scope = await ticketScope(ctx, filters);
  const granularity = pickGranularity(filters.from, filters.to);
  const { page, pageSize } = filters;

  const [groups, sla, evolutionRows, rows, financialAgg] = await Promise.all([
    prisma.ticket.groupBy({
      by: [
        "status",
        "priority",
        "category",
        "workKind",
        "billingKind",
        "projectPlanId",
      ],
      where: scope.where,
      _count: { _all: true },
    }),
    loadSla(scope, ctx.now),
    prisma.$queryRaw<{ bucket: string; created: number; concluded: number }[]>(
      Prisma.sql`
        SELECT ${sqlBucket('"createdAt"', granularity)} AS bucket,
          count(*)::int AS created,
          count(*) FILTER (WHERE "status"::text IN (${CONCLUDED_SQL}))::int AS concluded
        FROM "Ticket"
        WHERE ${scope.sql}
        GROUP BY 1
        ORDER BY 1
      `,
    ),
    prisma.ticket.findMany({
      where: scope.where,
      orderBy: [{ createdAt: "desc" }],
      skip: (page - 1) * pageSize,
      take: pageSize,
      select: {
        id: true,
        code: true,
        subject: true,
        type: true,
        category: true,
        status: true,
        priority: true,
        workKind: true,
        billingKind: true,
        triageState: true,
        triageDueAt: true,
        triagedAt: true,
        createdAt: true,
        projectPlanId: true,
        estimatedAmountCents: true,
      },
    }),
    // Financeiro: a query nem roda para colaborador.
    ctx.isAdmin
      ? prisma.ticket.aggregate({
          where: { ...scope.where, billingKind: "BILLABLE" },
          _count: { _all: true },
          _sum: { estimatedMinutes: true, estimatedAmountCents: true },
        })
      : Promise.resolve(null),
  ]);

  const projectIds = [
    ...new Set(
      [
        ...groups.map((g) => g.projectPlanId),
        ...rows.map((r) => r.projectPlanId),
      ].filter((id): id is string => Boolean(id)),
    ),
  ];
  const projects = projectIds.length
    ? await prisma.projectPlan.findMany({
        where: {
          id: { in: projectIds },
          tenantId: ctx.tenantId,
          space: ctx.space.id,
        },
        select: { id: true, name: true },
      })
    : [];
  const projectName = new Map(projects.map((p) => [p.id, p.name]));

  const form = getTicketForm(ctx.space.id);
  const categoryLabel = (v: string) => labelOf(form?.categories ?? [], v);
  const typeLabel = (v: string) => labelOf(form?.types ?? [], v);

  const folded = foldTicketGroups(groups, {
    projectName: (id) => projectName.get(id),
    categoryLabel,
  });

  const items: TicketReportRow[] = rows.map((r) => ({
    id: r.id,
    code: r.code,
    title: r.subject?.trim() || typeLabel(r.type),
    categoryLabel: r.category ? categoryLabel(r.category) : "—",
    status: r.status as TicketStatus,
    priority: r.priority,
    workKind: r.workKind,
    billingKind: r.billingKind,
    triageState: r.triageState,
    projectPlanId: r.projectPlanId,
    projectName: r.projectPlanId
      ? (projectName.get(r.projectPlanId) ?? null)
      : null,
    createdAt: r.createdAt.toISOString(),
    triageDueAt: r.triageDueAt ? r.triageDueAt.toISOString() : null,
    triagedAt: r.triagedAt ? r.triagedAt.toISOString() : null,
    slaState: ticketSlaState(r, ctx.now),
    ...(ctx.isAdmin ? { estimatedAmountCents: r.estimatedAmountCents } : {}),
  }));

  const financial: TicketsFinancialDTO | null = financialAgg
    ? {
        billableCount: financialAgg._count._all,
        billableEstimatedMinutes: financialAgg._sum.estimatedMinutes ?? 0,
        billableEstimatedAmountCents:
          financialAgg._sum.estimatedAmountCents ?? 0,
      }
    : null;

  return {
    from: filters.from,
    to: filters.to,
    ...folded,
    sla,
    granularity,
    evolution: fillBuckets(
      reportBuckets(filters.from, filters.to, granularity),
      evolutionRows,
      { created: 0, concluded: 0 },
    ),
    financial,
    tickets: { items, total: folded.totals.created, page, pageSize },
  };
}
