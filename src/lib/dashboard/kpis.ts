/**
 * Agregação do Dashboard (visão analítica — LeadForge OS).
 * KPIs e distribuições sobre Clientes e Tarefas. Read-only.
 */

import { prisma } from "@/lib/prisma";
import type { ClientStatus, Prisma } from "@prisma/client";
import { CLIENT_STATUSES } from "@/lib/clientes/types";
import {
  TASK_STATUSES,
  type TaskStatus,
  type Priority,
} from "@/lib/tarefas/types";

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
    byStatus: Record<TaskStatus, number>;
    byPriority: Record<Priority, number>;
  };
}

function zero<T extends string>(keys: T[]): Record<T, number> {
  return Object.fromEntries(keys.map((k) => [k, 0])) as Record<T, number>;
}

export async function getDashboardKpis(): Promise<DashboardKpis> {
  const today = new Date();
  today.setHours(0, 0, 0, 0);

  const clientBase: Prisma.ClientWhereInput = {
    tenantId: TENANT_ID,
    deletedAt: null,
  };
  const taskBase: Prisma.TaskWhereInput = {
    tenantId: TENANT_ID,
    deletedAt: null,
  };

  const [
    clientTotal,
    clientGroups,
    taskStatusGroups,
    taskActivePriorityGroups,
    doneCount,
    overdueCount,
  ] = await Promise.all([
    prisma.client.count({ where: clientBase }),
    prisma.client.groupBy({
      by: ["status"],
      where: clientBase,
      _count: { _all: true },
    }),
    prisma.task.groupBy({
      by: ["status"],
      where: taskBase,
      _count: { _all: true },
    }),
    prisma.task.groupBy({
      by: ["priority"],
      where: { ...taskBase, status: { notIn: ["DONE", "CANCELLED"] } },
      _count: { _all: true },
    }),
    prisma.task.count({ where: { ...taskBase, status: "DONE" } }),
    prisma.task.count({
      where: {
        ...taskBase,
        status: { notIn: ["DONE", "CANCELLED"] },
        dueDate: { lt: today },
      },
    }),
  ]);

  const clientsByStatus = zero(CLIENT_STATUSES);
  for (const g of clientGroups) clientsByStatus[g.status] = g._count._all;

  const tasksByStatus = zero(TASK_STATUSES);
  for (const g of taskStatusGroups) tasksByStatus[g.status] = g._count._all;

  const tasksByPriority = zero(PRIORITIES_ORDER);
  for (const g of taskActivePriorityGroups)
    tasksByPriority[g.priority] = g._count._all;

  const active = TASK_STATUSES.filter(
    (s) => s !== "DONE" && s !== "CANCELLED",
  ).reduce((sum, s) => sum + tasksByStatus[s], 0);

  return {
    clients: { total: clientTotal, byStatus: clientsByStatus },
    tasks: {
      active,
      done: doneCount,
      overdue: overdueCount,
      byStatus: tasksByStatus,
      byPriority: tasksByPriority,
    },
  };
}
