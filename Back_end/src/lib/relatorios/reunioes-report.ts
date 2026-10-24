/**
 * Relatório de Reuniões — agregação sobre `Meeting` + o que ela gerou
 * (`Task.meetingId`, `ProjectPlan.meetingId`). Só leitura: nenhuma tabela
 * nova, nenhum campo novo — "participantes" e "assunto" já vêm de
 * `Meeting.answers`/`Meeting.title` (ver lib/reunioes/templates.ts, a
 * pergunta "Participantes" existe nos 3 templates built-in).
 *
 * Fase C3: filtro por projeto (`Meeting.projectPlanId`), evolução por
 * período agrupada no banco e totais do que as reuniões originaram — só o
 * que tem vínculo gravado (tarefa com `meetingId`, projeto com `meetingId`),
 * nada inferido por título ou data.
 */

import { prisma } from "@backend/lib/prisma";
import { Prisma } from "@prisma/client";
import { getActiveSpace } from "@backend/lib/spaces/server";
import { getCurrentTenantId } from "@backend/lib/tenant/context";
import { participantesFrom } from "./calc";
import {
  fillBuckets,
  pickGranularity,
  reportBuckets,
  reportPeriodBounds,
} from "./period";
import { sqlAnd, sqlBucket, sqlTs } from "./sql";
import type { ReportContext } from "./context";
import type { MeetingStatus } from "@backend/lib/reunioes/types";
import type {
  ReportCountRow,
  ReunioesReportFilters,
  ReunioesReportDTO,
  ReuniaoReportRow,
} from "./types";

const MEETING_STATUSES: MeetingStatus[] = ["IN_PROGRESS", "ENDED", "CANCELLED"];

type MeetingKpiFilters = Omit<ReunioesReportFilters, "page" | "pageSize">;

function meetingScope(ctx: ReportContext, filters: MeetingKpiFilters) {
  const bounds = reportPeriodBounds(filters.from, filters.to);
  const where: Prisma.MeetingWhereInput = {
    tenantId: ctx.tenantId,
    space: ctx.space.id,
    deletedAt: null,
    startedAt: bounds,
    ...(filters.status ? { status: filters.status } : {}),
    ...(filters.responsavelId ? { createdById: filters.responsavelId } : {}),
    ...(filters.projectPlanId ? { projectPlanId: filters.projectPlanId } : {}),
  };
  const parts: Prisma.Sql[] = [
    Prisma.sql`m."tenantId" = ${ctx.tenantId}`,
    Prisma.sql`m."space" = ${ctx.space.id}`,
    Prisma.sql`m."deletedAt" IS NULL`,
    Prisma.sql`m."startedAt" >= ${sqlTs(bounds.gte)}`,
    Prisma.sql`m."startedAt" < ${sqlTs(bounds.lt)}`,
  ];
  if (filters.status)
    parts.push(Prisma.sql`m."status"::text = ${filters.status}`);
  if (filters.responsavelId)
    parts.push(Prisma.sql`m."createdById" = ${filters.responsavelId}`);
  if (filters.projectPlanId)
    parts.push(Prisma.sql`m."projectPlanId" = ${filters.projectPlanId}`);
  return { where, sql: sqlAnd(parts) };
}

interface GeneratedRow {
  tasks: number;
  pending: number;
  related: number;
  originated: number;
}

/** Contagens do conjunto filtrado — o que o Executivo usa, sem linhas. */
export async function loadMeetingKpis(
  ctx: ReportContext,
  filters: MeetingKpiFilters,
) {
  const scope = meetingScope(ctx, filters);
  const inactive = ctx.space.board.inactiveStatuses;
  const inactiveSql = inactive.length
    ? Prisma.join(inactive.map((s) => Prisma.sql`${s}`))
    : Prisma.sql`''`;

  const [totalMeetings, durationSum, generated] = await Promise.all([
    prisma.meeting.count({ where: scope.where }),
    prisma.meeting.aggregate({
      where: scope.where,
      _sum: { durationSeconds: true },
    }),
    prisma.$queryRaw<GeneratedRow[]>(Prisma.sql`
      SELECT
        (SELECT count(*)::int FROM "Task" t
          JOIN "Meeting" m ON m."id" = t."meetingId"
          WHERE ${scope.sql} AND t."deletedAt" IS NULL) AS tasks,
        (SELECT count(*)::int FROM "Task" t
          JOIN "Meeting" m ON m."id" = t."meetingId"
          WHERE ${scope.sql} AND t."deletedAt" IS NULL
            AND t."status"::text NOT IN (${inactiveSql})) AS pending,
        (SELECT count(DISTINCT m."projectPlanId")::int FROM "Meeting" m
          WHERE ${scope.sql} AND m."projectPlanId" IS NOT NULL) AS related,
        (SELECT count(*)::int FROM "ProjectPlan" p
          JOIN "Meeting" m ON m."id" = p."meetingId"
          WHERE ${scope.sql} AND p."deletedAt" IS NULL
            AND p."tenantId" = ${ctx.tenantId}
            AND p."space" = ${ctx.space.id}) AS originated
    `),
  ]);

  const g = generated[0];
  return {
    scope,
    totalMeetings,
    totalDurationSeconds: durationSum._sum.durationSeconds ?? 0,
    tasksGenerated: g?.tasks ?? 0,
    tasksGeneratedPending: g?.pending ?? 0,
    relatedProjects: g?.related ?? 0,
    originatedProjects: g?.originated ?? 0,
  };
}

async function defaultContext(): Promise<ReportContext> {
  const [space, tenantId] = await Promise.all([
    getActiveSpace(),
    getCurrentTenantId(),
  ]);
  return { tenantId, space, viewerId: "", isAdmin: false, now: new Date() };
}

export async function getReunioesReport(
  filters: ReunioesReportFilters,
  context?: ReportContext,
): Promise<ReunioesReportDTO> {
  const ctx = context ?? (await defaultContext());
  const space = ctx.space;
  const granularity = pickGranularity(filters.from, filters.to);

  const page = filters.page;
  const pageSize = filters.pageSize;

  const kpis = await loadMeetingKpis(ctx, filters);
  const { scope } = kpis;

  const [statusGroups, projectGroups, evolutionRows, rows] = await Promise.all([
    prisma.meeting.groupBy({
      by: ["status"],
      where: scope.where,
      _count: { _all: true },
    }),
    prisma.meeting.groupBy({
      by: ["projectPlanId"],
      where: scope.where,
      _count: { _all: true },
    }),
    prisma.$queryRaw<
      { bucket: string; count: number; durationSeconds: number }[]
    >(Prisma.sql`
      SELECT ${sqlBucket('m."startedAt"', granularity)} AS bucket,
        count(*)::int AS "count",
        COALESCE(sum(m."durationSeconds"), 0)::int AS "durationSeconds"
      FROM "Meeting" m
      WHERE ${scope.sql}
      GROUP BY 1
    `),
    prisma.meeting.findMany({
      where: scope.where,
      orderBy: [{ startedAt: "desc" }],
      skip: (page - 1) * pageSize,
      take: pageSize,
      select: {
        id: true,
        title: true,
        status: true,
        answers: true,
        startedAt: true,
        endedAt: true,
        durationSeconds: true,
        createdById: true,
      },
    }),
  ]);

  const byStatus = Object.fromEntries(
    MEETING_STATUSES.map((s) => [s, 0]),
  ) as Record<MeetingStatus, number>;
  for (const g of statusGroups)
    byStatus[g.status as MeetingStatus] = g._count._all;

  const meetingIds = rows.map((r) => r.id);
  const responsavelIds = [
    ...new Set(rows.map((r) => r.createdById).filter(Boolean)),
  ] as string[];
  const projectIds = projectGroups
    .map((g) => g.projectPlanId)
    .filter((id): id is string => Boolean(id));

  // `in: []` (meetingIds/responsavelIds vazios) devolve resultado vazio
  // direto do Postgres — sem guarda condicional, mesmo raciocínio de
  // `relatorios/planejamentos-report.ts`.
  const [users, taskGroups, plans, projects] = await Promise.all([
    prisma.user.findMany({
      where: { id: { in: responsavelIds } },
      select: { id: true, name: true },
    }),
    prisma.task.groupBy({
      by: ["meetingId", "status"],
      where: { meetingId: { in: meetingIds }, deletedAt: null },
      _count: { _all: true },
    }),
    prisma.projectPlan.findMany({
      where: { meetingId: { in: meetingIds }, deletedAt: null },
      select: { meetingId: true },
    }),
    prisma.projectPlan.findMany({
      where: {
        id: { in: projectIds },
        tenantId: ctx.tenantId,
        space: space.id,
      },
      select: { id: true, name: true },
    }),
  ]);

  const userNameById = new Map(users.map((u) => [u.id, u.name]));
  const planGeneratedByMeeting = new Set(plans.map((p) => p.meetingId));
  const projectNameById = new Map(projects.map((p) => [p.id, p.name]));
  const tasksByMeeting = new Map<string, { total: number; pending: number }>();
  for (const g of taskGroups) {
    if (!g.meetingId) continue;
    const acc = tasksByMeeting.get(g.meetingId) ?? { total: 0, pending: 0 };
    acc.total += g._count._all;
    if (!space.board.inactiveStatuses.includes(g.status)) {
      acc.pending += g._count._all;
    }
    tasksByMeeting.set(g.meetingId, acc);
  }

  const items: ReuniaoReportRow[] = rows.map((r) => {
    const tasks = tasksByMeeting.get(r.id) ?? { total: 0, pending: 0 };
    return {
      id: r.id,
      title: r.title,
      status: r.status as MeetingStatus,
      startedAt: r.startedAt.toISOString(),
      endedAt: r.endedAt ? r.endedAt.toISOString() : null,
      durationSeconds: r.durationSeconds,
      responsavelName: r.createdById
        ? (userNameById.get(r.createdById) ?? null)
        : null,
      participantes: participantesFrom(r.answers),
      tasksGenerated: tasks.total,
      pendingTasks: tasks.pending,
      planGenerated: planGeneratedByMeeting.has(r.id),
    };
  });

  const byProject: ReportCountRow[] = projectGroups
    .map((g) => ({
      key: g.projectPlanId,
      label: g.projectPlanId
        ? (projectNameById.get(g.projectPlanId) ?? "Projeto removido")
        : "Sem projeto",
      count: g._count._all,
    }))
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));

  return {
    from: filters.from,
    to: filters.to,
    totalMeetings: kpis.totalMeetings,
    totalDurationSeconds: kpis.totalDurationSeconds,
    byStatus,
    tasksGenerated: kpis.tasksGenerated,
    tasksGeneratedPending: kpis.tasksGeneratedPending,
    relatedProjects: kpis.relatedProjects,
    originatedProjects: kpis.originatedProjects,
    byProject,
    granularity,
    evolution: fillBuckets(
      reportBuckets(filters.from, filters.to, granularity),
      evolutionRows,
      { count: 0, durationSeconds: 0 },
    ),
    meetings: { items, total: kpis.totalMeetings, page, pageSize },
  };
}
