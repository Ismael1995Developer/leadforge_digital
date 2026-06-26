/**
 * Agregação do Dashboard (visão analítica — LeadForge OS).
 * KPIs e distribuições sobre Clientes e Tarefas/Projetos. Read-only.
 *
 * Espaços com `showProjects` (ex.: Ultratech) agregam a tabela Project;
 * os demais agregam Task.
 */

import { prisma } from "@/lib/prisma";
import type { ClientStatus, Prisma } from "@prisma/client";
import { CLIENT_STATUSES } from "@/lib/clientes/types";
import { getActiveSpace } from "@/lib/spaces/server";
import {
  TASK_STATUSES,
  type TaskStatus,
  type Priority,
} from "@/lib/tarefas/types";
import {
  PROJECT_FLOW_IDS,
  getFlowBoardStages,
  DONE_STAGE_IDS,
} from "@/lib/projetos/config";

const TENANT_ID = "leadforge";
const PRIORITIES_ORDER: Priority[] = ["URGENT", "HIGH", "MEDIUM", "LOW"];

export interface DashboardKpis {
  clients: {
    total: number;
    byStatus: Record<ClientStatus, number>;
  };
  tasks: {
    active: number;
    done: number;
    overdue: number;
    byStatus: Record<string, number>;
    byPriority: Record<Priority, number>;
  };
}

function zero<T extends string>(keys: T[]): Record<T, number> {
  return Object.fromEntries(keys.map((k) => [k, 0])) as Record<T, number>;
}

async function getTaskKpis(
  spaceId: string,
  inactive: TaskStatus[],
  done: TaskStatus[],
  today: Date,
) {
  const taskBase: Prisma.TaskWhereInput = {
    tenantId: TENANT_ID,
    space: spaceId,
    deletedAt: null,
  };

  const [statusGroups, priorityGroups, doneCount, overdueCount] =
    await Promise.all([
      prisma.task.groupBy({
        by: ["status"],
        where: taskBase,
        _count: { _all: true },
      }),
      prisma.task.groupBy({
        by: ["priority"],
        where: { ...taskBase, status: { notIn: inactive } },
        _count: { _all: true },
      }),
      prisma.task.count({ where: { ...taskBase, status: { in: done } } }),
      prisma.task.count({
        where: {
          ...taskBase,
          status: { notIn: inactive },
          dueDate: { lt: today },
        },
      }),
    ]);

  const byStatus = zero(TASK_STATUSES);
  for (const g of statusGroups) byStatus[g.status] = g._count._all;

  const byPriority = zero(PRIORITIES_ORDER);
  for (const g of priorityGroups) byPriority[g.priority] = g._count._all;

  const active = statusGroups
    .filter((g) => !inactive.includes(g.status))
    .reduce((sum, g) => sum + g._count._all, 0);

  return {
    active,
    done: doneCount,
    overdue: overdueCount,
    byStatus,
    byPriority,
  };
}

async function getProjectKpis(spaceId: string, today: Date) {
  const base: Prisma.ProjectWhereInput = {
    tenantId: TENANT_ID,
    space: spaceId,
    deletedAt: null,
  };

  const [stageGroups, priorityGroups, doneCount, overdueCount] =
    await Promise.all([
      prisma.project.groupBy({
        by: ["stage"],
        where: base,
        _count: { _all: true },
      }),
      prisma.project.groupBy({
        by: ["priority"],
        where: { ...base, stage: { notIn: DONE_STAGE_IDS } },
        _count: { _all: true },
      }),
      prisma.project.count({
        where: { ...base, stage: { in: DONE_STAGE_IDS } },
      }),
      prisma.project.count({
        where: {
          ...base,
          stage: { notIn: DONE_STAGE_IDS },
          dueDate: { lt: today },
        },
      }),
    ]);

  const allStageIds = PROJECT_FLOW_IDS.flatMap((f) =>
    getFlowBoardStages(f).map((s) => s.id),
  );
  const uniqueIds = [...new Set(allStageIds)];
  const byStatus: Record<string, number> = zero(uniqueIds);
  for (const g of stageGroups) byStatus[g.stage] = g._count._all;

  const byPriority = zero(PRIORITIES_ORDER);
  for (const g of priorityGroups) byPriority[g.priority] = g._count._all;

  const active = stageGroups
    .filter((g) => !DONE_STAGE_IDS.includes(g.stage))
    .reduce((sum, g) => sum + g._count._all, 0);

  return {
    active,
    done: doneCount,
    overdue: overdueCount,
    byStatus,
    byPriority,
  };
}

export async function getDashboardKpis(): Promise<DashboardKpis> {
  const space = await getActiveSpace();

  const today = new Date();
  today.setHours(0, 0, 0, 0);

  const clientBase: Prisma.ClientWhereInput = {
    tenantId: TENANT_ID,
    space: space.id,
    deletedAt: null,
  };

  const [clientTotal, clientGroups] = await Promise.all([
    prisma.client.count({ where: clientBase }),
    prisma.client.groupBy({
      by: ["status"],
      where: clientBase,
      _count: { _all: true },
    }),
  ]);

  const clientsByStatus = zero(CLIENT_STATUSES);
  for (const g of clientGroups) clientsByStatus[g.status] = g._count._all;

  const tasks = space.showProjects
    ? await getProjectKpis(space.id, today)
    : await getTaskKpis(
        space.id,
        space.board.inactiveStatuses,
        space.board.doneStatuses,
        today,
      );

  return {
    clients: { total: clientTotal, byStatus: clientsByStatus },
    tasks,
  };
}
