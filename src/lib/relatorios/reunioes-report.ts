/**
 * Relatório de Reuniões — agregação sobre `Meeting` + o que ela gerou
 * (`Task.meetingId`, `ProjectPlan.meetingId`). Só leitura: nenhuma tabela
 * nova, nenhum campo novo — "participantes" e "assunto" já vêm de
 * `Meeting.answers`/`Meeting.title` (ver lib/reunioes/templates.ts, a
 * pergunta "Participantes" existe nos 3 templates built-in).
 */

import { prisma } from "@/lib/prisma";
import type { Prisma } from "@prisma/client";
import { getActiveSpace } from "@/lib/spaces/server";
import { getCurrentTenantId } from "@/lib/tenant/context";
import { zonedTimeToUtc } from "@/lib/usuarios/classify-hours";
import { DEFAULT_TIMEZONE } from "@/lib/usuarios/schedule";
import { parseDateStr, nextDateStr } from "@/lib/shared/dates";
import { participantesFrom } from "./calc";
import type { MeetingStatus } from "@/lib/reunioes/types";
import type {
  ReunioesReportFilters,
  ReunioesReportDTO,
  ReuniaoReportRow,
} from "./types";

const MEETING_STATUSES: MeetingStatus[] = ["IN_PROGRESS", "ENDED", "CANCELLED"];

function periodBounds(from: string, to: string) {
  const { year: fy, month: fm, day: fd } = parseDateStr(from);
  const { year: ty, month: tm, day: td } = parseDateStr(nextDateStr(to));
  return {
    gte: zonedTimeToUtc(fy, fm, fd, 0, DEFAULT_TIMEZONE),
    lt: zonedTimeToUtc(ty, tm, td, 0, DEFAULT_TIMEZONE),
  };
}

export async function getReunioesReport(
  filters: ReunioesReportFilters,
): Promise<ReunioesReportDTO> {
  const space = await getActiveSpace();
  const tenantId = await getCurrentTenantId();

  const where: Prisma.MeetingWhereInput = {
    tenantId,
    space: space.id,
    deletedAt: null,
    startedAt: periodBounds(filters.from, filters.to),
    ...(filters.status ? { status: filters.status } : {}),
    ...(filters.responsavelId ? { createdById: filters.responsavelId } : {}),
  };

  const page = filters.page;
  const pageSize = filters.pageSize;

  const [totalMeetings, statusGroups, durationSum, rows] = await Promise.all([
    prisma.meeting.count({ where }),
    prisma.meeting.groupBy({ by: ["status"], where, _count: { _all: true } }),
    prisma.meeting.aggregate({ where, _sum: { durationSeconds: true } }),
    prisma.meeting.findMany({
      where,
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

  // `in: []` (meetingIds/responsavelIds vazios) devolve resultado vazio
  // direto do Postgres — sem guarda condicional, mesmo raciocínio de
  // `relatorios/planejamentos-report.ts`.
  const [users, taskGroups, plans] = await Promise.all([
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
  ]);

  const userNameById = new Map(users.map((u) => [u.id, u.name]));
  const planGeneratedByMeeting = new Set(plans.map((p) => p.meetingId));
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

  return {
    from: filters.from,
    to: filters.to,
    totalMeetings,
    totalDurationSeconds: durationSum._sum.durationSeconds ?? 0,
    byStatus,
    meetings: { items, total: totalMeetings, page, pageSize },
  };
}
