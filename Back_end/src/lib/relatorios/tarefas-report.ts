/**
 * Relatório de Tarefas — agregação sobre `Task` (mesmo model do Kanban),
 * escopada por tenant+espaço. Cada indicador conta o que ACONTECEU no
 * período, pela sua própria data (decisão do proprietário, 2026-10-02 —
 * antes tudo era "das criadas no período", e um mês sem tarefa nova saía
 * zerado mesmo com trabalho feito e tarefas concluídas):
 *
 * - criadas: `createdAt` no período;
 * - concluídas: `completedAt` no período (a mesma série do gráfico);
 * - pendentes: em aberto HOJE, criadas até o fim do período — não há
 *   histórico de status para saber o que estava aberto no passado;
 * - atrasadas: pendentes com prazo antes de hoje;
 * - canceladas: `cancelledAt` no período; as canceladas antes da coluna
 *   existir (null) caem para `updatedAt`;
 * - tempo executado: `TaskTimeEntry` iniciada no período (mesma fonte da
 *   Jornada e do fechamento por horas), de qualquer tarefa do recorte;
 * - estimado × executado: estimativa das concluídas no período contra o
 *   tempo total delas.
 *
 * Os filtros (status, responsável, prioridade, projeto) refinam todos os
 * indicadores igualmente. "Tarefas do período" (lista e "por status") = as
 * que tiveram movimento: criadas, concluídas, canceladas ou com apontamento
 * no período. Só leitura: counts/groupBy no banco (nunca o board inteiro em
 * memória) + uma página de linhas.
 */

import { prisma } from "@backend/lib/prisma";
import { Prisma } from "@prisma/client";
import { getActiveSpace } from "@backend/lib/spaces/server";
import { getCurrentTenantId } from "@backend/lib/tenant/context";
import { todayDateOnlyUtc } from "@backend/lib/usuarios/classify-hours";
import { DEFAULT_TIMEZONE } from "@backend/lib/usuarios/schedule";
import { computeAdherencePercent } from "@backend/lib/tarefas/time";
import { foldTaskActivity, type TaskActivitySlice } from "./indicators";
import {
  fillBuckets,
  percentOf,
  pickGranularity,
  reportBuckets,
  reportPeriodBounds,
} from "./period";
import { sqlAnd, sqlBucket, sqlTs } from "./sql";
import type { ReportContext } from "./context";
import type {
  TarefasReportFilters,
  TarefasReportDTO,
  TarefaReportRow,
} from "./types";

type TaskKpiFilters = Omit<TarefasReportFilters, "page" | "pageSize">;

/** Recorte de tenant+espaço+filtros, SEM data — cada indicador põe a sua. */
function scopeWhere(
  ctx: ReportContext,
  filters: TaskKpiFilters,
): Prisma.TaskWhereInput {
  return {
    tenantId: ctx.tenantId,
    space: ctx.space.id,
    deletedAt: null,
    ...(filters.status ? { status: filters.status } : {}),
    ...(filters.assigneeId ? { assigneeId: filters.assigneeId } : {}),
    ...(filters.priority ? { priority: filters.priority } : {}),
    ...(filters.projectPlanId ? { projectPlanId: filters.projectPlanId } : {}),
  };
}

/**
 * O recorte de cada indicador (ver cabeçalho). `AND` em vez de spread: o
 * filtro de status da tela nunca é sobrescrito pelo status do indicador —
 * filtrar "Concluída" zera pendentes, em vez de contá-las.
 */
function periodWheres(
  ctx: ReportContext,
  filters: TaskKpiFilters,
): {
  bounds: { gte: Date; lt: Date };
  created: Prisma.TaskWhereInput;
  done: Prisma.TaskWhereInput;
  pending: Prisma.TaskWhereInput;
  overdue: Prisma.TaskWhereInput;
  cancelled: Prisma.TaskWhereInput;
  activity: Prisma.TaskWhereInput;
  entries: Prisma.TaskTimeEntryWhereInput;
} {
  const scope = scopeWhere(ctx, filters);
  const bounds = reportPeriodBounds(filters.from, filters.to);
  const cancelledInPeriod: Prisma.TaskWhereInput = {
    status: "CANCELLED",
    OR: [{ cancelledAt: bounds }, { cancelledAt: null, updatedAt: bounds }],
  };
  const pending: Prisma.TaskWhereInput = {
    AND: [
      scope,
      { createdAt: { lt: bounds.lt } },
      { status: { notIn: ctx.space.board.inactiveStatuses } },
    ],
  };
  return {
    bounds,
    created: { AND: [scope, { createdAt: bounds }] },
    done: { AND: [scope, { completedAt: bounds }] },
    pending,
    // "Atrasada" = prazo ANTES de hoje em America/Sao_Paulo (nunca hoje —
    // `todayDateOnlyUtc` é meia-noite de HOJE, não de amanhã) — mesma fonte
    // de `dashboard/kpis.ts`.
    overdue: {
      AND: [pending, { dueDate: { lt: todayDateOnlyUtc(DEFAULT_TIMEZONE) } }],
    },
    cancelled: { AND: [scope, cancelledInPeriod] },
    activity: {
      AND: [
        scope,
        {
          OR: [
            { createdAt: bounds },
            { completedAt: bounds },
            cancelledInPeriod,
            { timeEntries: { some: { startedAt: bounds } } },
          ],
        },
      ],
    },
    entries: {
      tenantId: ctx.tenantId,
      space: ctx.space.id,
      startedAt: bounds,
      task: scope,
    },
  };
}

/** Indicadores do período — o que o Executivo usa, sem linhas. */
export async function loadTaskKpis(
  ctx: ReportContext,
  filters: TaskKpiFilters,
) {
  const w = periodWheres(ctx, filters);

  const [totalCreated, doneAgg, inProgress, overdue, cancelled, entries] =
    await Promise.all([
      prisma.task.count({ where: w.created }),
      prisma.task.aggregate({
        where: w.done,
        _count: { _all: true },
        _sum: { estimatedMinutes: true, trackedSeconds: true },
      }),
      prisma.task.count({ where: w.pending }),
      prisma.task.count({ where: w.overdue }),
      prisma.task.count({ where: w.cancelled }),
      prisma.taskTimeEntry.aggregate({
        where: w.entries,
        _sum: { seconds: true },
      }),
    ]);

  const done = doneAgg._count._all;
  const estimatedSeconds = (doneAgg._sum.estimatedMinutes ?? 0) * 60;
  const doneTrackedSeconds = doneAgg._sum.trackedSeconds ?? 0;

  return {
    totalCreated,
    done,
    inProgress,
    overdue,
    cancelled,
    estimatedSeconds,
    doneTrackedSeconds,
    trackedSeconds: entries._sum.seconds ?? 0,
    adherencePercent: computeAdherencePercent(
      estimatedSeconds,
      doneTrackedSeconds,
    ),
    // Sobre o que esteve na mesa no período (concluído + ainda aberto) —
    // `done / criadas` passaria de 100% num mês que fecha tarefa antiga.
    completionRatePercent: percentOf(done, done + inProgress),
  };
}

/** Contexto a partir da sessão — para quem ainda chama só com filtros. */
async function defaultContext(): Promise<ReportContext> {
  const [space, tenantId] = await Promise.all([
    getActiveSpace(),
    getCurrentTenantId(),
  ]);
  return { tenantId, space, viewerId: "", isAdmin: false, now: new Date() };
}

export async function getTarefasReport(
  filters: TarefasReportFilters,
  context?: ReportContext,
): Promise<TarefasReportDTO> {
  const ctx = context ?? (await defaultContext());
  const w = periodWheres(ctx, filters);
  const granularity = pickGranularity(filters.from, filters.to);
  const bounds = w.bounds;

  // Mesmos filtros em SQL para a evolução (criadas por createdAt, concluídas
  // por completedAt — duas séries de evento sobre o mesmo recorte).
  const base: Prisma.Sql[] = [
    Prisma.sql`"tenantId" = ${ctx.tenantId}`,
    Prisma.sql`"space" = ${ctx.space.id}`,
    Prisma.sql`"deletedAt" IS NULL`,
  ];
  if (filters.status) base.push(Prisma.sql`"status"::text = ${filters.status}`);
  if (filters.assigneeId)
    base.push(Prisma.sql`"assigneeId" = ${filters.assigneeId}`);
  if (filters.priority)
    base.push(Prisma.sql`"priority"::text = ${filters.priority}`);
  if (filters.projectPlanId)
    base.push(Prisma.sql`"projectPlanId" = ${filters.projectPlanId}`);

  const page = filters.page;
  const pageSize = filters.pageSize;

  const [
    kpis,
    createdGroups,
    doneGroups,
    pendingGroups,
    entryGroups,
    statusRows,
    createdSeries,
    completedSeries,
    activityTotal,
    rows,
  ] = await Promise.all([
    loadTaskKpis(ctx, filters),
    prisma.task.groupBy({
      by: ["assigneeId", "projectPlanId"],
      where: w.created,
      _count: { _all: true },
    }),
    prisma.task.groupBy({
      by: ["assigneeId", "projectPlanId"],
      where: w.done,
      _count: { _all: true },
      _sum: { estimatedMinutes: true },
    }),
    prisma.task.groupBy({
      by: ["assigneeId", "projectPlanId"],
      where: w.pending,
      _count: { _all: true },
    }),
    // Apontado no período por tarefa: alimenta o "por responsável/projeto"
    // e a coluna "Executado" da lista (sem uma consulta por linha).
    prisma.taskTimeEntry.groupBy({
      by: ["taskId"],
      where: w.entries,
      _sum: { seconds: true },
    }),
    prisma.task.groupBy({
      by: ["status"],
      where: w.activity,
      _count: { _all: true },
    }),
    prisma.$queryRaw<{ bucket: string; created: number }[]>(Prisma.sql`
        SELECT ${sqlBucket('"createdAt"', granularity)} AS bucket,
          count(*)::int AS created
        FROM "Task"
        WHERE ${sqlAnd([
          ...base,
          Prisma.sql`"createdAt" >= ${sqlTs(bounds.gte)}`,
          Prisma.sql`"createdAt" < ${sqlTs(bounds.lt)}`,
        ])}
        GROUP BY 1
      `),
    prisma.$queryRaw<{ bucket: string; completed: number }[]>(Prisma.sql`
        SELECT ${sqlBucket('"completedAt"', granularity)} AS bucket,
          count(*)::int AS completed
        FROM "Task"
        WHERE ${sqlAnd([
          ...base,
          Prisma.sql`"completedAt" >= ${sqlTs(bounds.gte)}`,
          Prisma.sql`"completedAt" < ${sqlTs(bounds.lt)}`,
        ])}
        GROUP BY 1
      `),
    prisma.task.count({ where: w.activity }),
    prisma.task.findMany({
      where: w.activity,
      orderBy: [{ createdAt: "desc" }],
      skip: (page - 1) * pageSize,
      take: pageSize,
      select: {
        id: true,
        title: true,
        status: true,
        priority: true,
        dueDate: true,
        estimatedMinutes: true,
        trackedSeconds: true,
        meetingId: true,
        projectPlanId: true,
        assignee: { select: { name: true } },
      },
    }),
  ]);

  // Responsável/projeto das tarefas com apontamento no período — o groupBy
  // de TaskTimeEntry só conhece a tarefa.
  const periodSecondsByTask = new Map(
    entryGroups.map((g) => [g.taskId, g._sum.seconds ?? 0]),
  );
  const workedTasks = periodSecondsByTask.size
    ? await prisma.task.findMany({
        where: { id: { in: [...periodSecondsByTask.keys()] } },
        select: { id: true, assigneeId: true, projectPlanId: true },
      })
    : [];

  const slices: TaskActivitySlice[] = [
    ...createdGroups.map((g) => ({
      assigneeId: g.assigneeId,
      projectPlanId: g.projectPlanId,
      created: g._count._all,
    })),
    ...doneGroups.map((g) => ({
      assigneeId: g.assigneeId,
      projectPlanId: g.projectPlanId,
      done: g._count._all,
      estimatedSeconds: (g._sum.estimatedMinutes ?? 0) * 60,
    })),
    ...pendingGroups.map((g) => ({
      assigneeId: g.assigneeId,
      projectPlanId: g.projectPlanId,
      pending: g._count._all,
    })),
    ...workedTasks.map((t) => ({
      assigneeId: t.assigneeId,
      projectPlanId: t.projectPlanId,
      trackedSeconds: periodSecondsByTask.get(t.id) ?? 0,
    })),
  ];

  // Batch de nomes de reunião/planejamento/responsável — mesmo padrão de
  // attachContactNames em lib/tarefas/repository.ts (nunca N+1 por linha).
  const meetingIds = [
    ...new Set(rows.map((r) => r.meetingId).filter(Boolean)),
  ] as string[];
  const planIds = [
    ...new Set(
      [
        ...rows.map((r) => r.projectPlanId),
        ...slices.map((s) => s.projectPlanId),
      ].filter(Boolean),
    ),
  ] as string[];
  const userIds = [
    ...new Set(slices.map((s) => s.assigneeId).filter(Boolean)),
  ] as string[];
  const [meetings, plans, users] = await Promise.all([
    meetingIds.length
      ? prisma.meeting.findMany({
          where: { id: { in: meetingIds } },
          select: { id: true, title: true },
        })
      : Promise.resolve([]),
    planIds.length
      ? prisma.projectPlan.findMany({
          where: { id: { in: planIds } },
          select: { id: true, name: true },
        })
      : Promise.resolve([]),
    userIds.length
      ? prisma.user.findMany({
          where: { id: { in: userIds } },
          select: { id: true, name: true },
        })
      : Promise.resolve([]),
  ]);
  const meetingTitleById = new Map(meetings.map((m) => [m.id, m.title]));
  const planNameById = new Map(plans.map((p) => [p.id, p.name]));
  const userNameById = new Map(users.map((u) => [u.id, u.name]));

  const items: TarefaReportRow[] = rows.map((r) => ({
    id: r.id,
    title: r.title,
    status: r.status,
    priority: r.priority,
    assigneeName: r.assignee?.name ?? null,
    dueDate: r.dueDate ? r.dueDate.toISOString() : null,
    estimatedMinutes: r.estimatedMinutes,
    trackedSeconds: r.trackedSeconds,
    periodSeconds: periodSecondsByTask.get(r.id) ?? 0,
    meetingTitle: r.meetingId
      ? (meetingTitleById.get(r.meetingId) ?? null)
      : null,
    projectPlanName: r.projectPlanId
      ? (planNameById.get(r.projectPlanId) ?? null)
      : null,
  }));

  const folded = foldTaskActivity(slices, statusRows, {
    userName: (id) => userNameById.get(id),
    projectName: (id) => planNameById.get(id),
  });
  const buckets = reportBuckets(filters.from, filters.to, granularity);
  const created = fillBuckets(buckets, createdSeries, { created: 0 });
  const completed = fillBuckets(buckets, completedSeries, { completed: 0 });

  return {
    from: filters.from,
    to: filters.to,
    ...kpis,
    ...folded,
    granularity,
    evolution: created.map((c, i) => ({
      key: c.key,
      label: c.label,
      created: c.created,
      completed: completed[i].completed,
    })),
    tasks: { items, total: activityTotal, page, pageSize },
  };
}
