/**
 * Relatório de Tarefas — agregação sobre `Task` (mesmo model do Kanban),
 * escopada por tenant+espaço. Período sempre por `createdAt` ("total criado"
 * no intervalo); os demais filtros refinam o MESMO conjunto. Só leitura:
 * counts/aggregate no banco (nunca carrega o board inteiro em memória) +
 * uma página de linhas para a listagem.
 *
 * Fase C3: por status/responsável/projeto num único groupBy e evolução
 * criadas × concluídas agrupada por data no banco (`date_trunc`) — a série
 * de concluídas usa `completedAt`, carimbado na transição para concluída e
 * limpo ao reabrir.
 */

import { prisma } from "@/lib/prisma";
import { Prisma } from "@prisma/client";
import { getActiveSpace } from "@/lib/spaces/server";
import { getCurrentTenantId } from "@/lib/tenant/context";
import { todayDateOnlyUtc } from "@/lib/usuarios/classify-hours";
import { DEFAULT_TIMEZONE } from "@/lib/usuarios/schedule";
import { computeAdherencePercent } from "@/lib/tarefas/time";
import { summarizeTaskStatuses } from "./calc";
import { foldTaskGroups } from "./indicators";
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

function taskWhere(
  ctx: ReportContext,
  filters: TaskKpiFilters,
): Prisma.TaskWhereInput {
  return {
    tenantId: ctx.tenantId,
    space: ctx.space.id,
    deletedAt: null,
    createdAt: reportPeriodBounds(filters.from, filters.to),
    ...(filters.status ? { status: filters.status } : {}),
    ...(filters.assigneeId ? { assigneeId: filters.assigneeId } : {}),
    ...(filters.priority ? { priority: filters.priority } : {}),
    ...(filters.projectPlanId ? { projectPlanId: filters.projectPlanId } : {}),
  };
}

/** Contagens do conjunto filtrado — o que o Executivo usa, sem linhas. */
export async function loadTaskKpis(
  ctx: ReportContext,
  filters: TaskKpiFilters,
) {
  const where = taskWhere(ctx, filters);

  // "Atrasada" = prazo ANTES de hoje em America/Sao_Paulo (nunca hoje —
  // `todayDateOnlyUtc` é meia-noite de HOJE, não de amanhã) — mesma fonte
  // de `dashboard/kpis.ts`. Só faz sentido para status ativo — quando o
  // filtro já travou um status específico (ex.: DONE), a contagem de
  // atrasadas herda esse mesmo filtro (spread mantém `status` de `where`);
  // só quando nenhum status foi escolhido é que restringimos aos ativos aqui.
  const overdueWhere: Prisma.TaskWhereInput = {
    ...where,
    dueDate: { lt: todayDateOnlyUtc(DEFAULT_TIMEZONE) },
    ...(filters.status
      ? {}
      : { status: { notIn: ctx.space.board.inactiveStatuses } }),
  };

  const [totalCreated, statusGroups, overdue, sums] = await Promise.all([
    prisma.task.count({ where }),
    prisma.task.groupBy({ by: ["status"], where, _count: { _all: true } }),
    prisma.task.count({ where: overdueWhere }),
    prisma.task.aggregate({
      where,
      _sum: { estimatedMinutes: true, trackedSeconds: true },
    }),
  ]);

  const { done, cancelled, inProgress } = summarizeTaskStatuses(
    statusGroups,
    ctx.space.board.doneStatuses,
    totalCreated,
  );
  const estimatedSeconds = (sums._sum.estimatedMinutes ?? 0) * 60;
  const trackedSeconds = sums._sum.trackedSeconds ?? 0;

  return {
    totalCreated,
    done,
    inProgress,
    overdue,
    cancelled,
    estimatedSeconds,
    trackedSeconds,
    adherencePercent: computeAdherencePercent(estimatedSeconds, trackedSeconds),
    completionRatePercent: percentOf(done, totalCreated),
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
  const where = taskWhere(ctx, filters);
  const granularity = pickGranularity(filters.from, filters.to);
  const bounds = reportPeriodBounds(filters.from, filters.to);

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

  const [kpis, groups, createdSeries, completedSeries, rows] =
    await Promise.all([
      loadTaskKpis(ctx, filters),
      prisma.task.groupBy({
        by: ["assigneeId", "projectPlanId", "status"],
        where,
        _count: { _all: true },
        _sum: { estimatedMinutes: true, trackedSeconds: true },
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
      prisma.task.findMany({
        where,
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

  // Batch de nomes de reunião/planejamento/responsável — mesmo padrão de
  // attachContactNames em lib/tarefas/repository.ts (nunca N+1 por linha).
  const meetingIds = [
    ...new Set(rows.map((r) => r.meetingId).filter(Boolean)),
  ] as string[];
  const planIds = [
    ...new Set(
      [
        ...rows.map((r) => r.projectPlanId),
        ...groups.map((g) => g.projectPlanId),
      ].filter(Boolean),
    ),
  ] as string[];
  const userIds = [
    ...new Set(groups.map((g) => g.assigneeId).filter(Boolean)),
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
    meetingTitle: r.meetingId
      ? (meetingTitleById.get(r.meetingId) ?? null)
      : null,
    projectPlanName: r.projectPlanId
      ? (planNameById.get(r.projectPlanId) ?? null)
      : null,
  }));

  const folded = foldTaskGroups(groups, ctx.space.board.doneStatuses, {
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
    tasks: { items, total: kpis.totalCreated, page, pageSize },
  };
}
