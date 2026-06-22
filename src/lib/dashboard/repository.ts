/**
 * Agregação do "Meu Dia" (LeadForge OS — Fase 1).
 * Visão diária read-only sobre as Tarefas: atrasadas, de hoje e próximas ações
 * vencendo — o foco operacional ao abrir o painel.
 */

import { prisma } from "@/lib/prisma";
import type { Prisma } from "@prisma/client";
import { toTaskDTO } from "@/lib/tarefas/repository";
import type { TaskDTO } from "@/lib/tarefas/types";

const TENANT_ID = "leadforge";

/** Status que tiram a tarefa do radar do dia (concluída/cancelada). */
const ACTIVE_STATUSES: Prisma.TaskWhereInput = {
  status: { notIn: ["DONE", "CANCELLED"] },
};

const includeClient = {
  client: { select: { companyName: true } },
} satisfies Prisma.TaskInclude;

export interface MeuDiaStats {
  ativas: number;
  atrasadas: number;
  hoje: number;
  proximasAcoes: number;
}

export interface MeuDiaResult {
  stats: MeuDiaStats;
  overdue: TaskDTO[];
  today: TaskDTO[];
  nextActions: TaskDTO[];
}

function startOfToday(): Date {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  return d;
}

function startOfTomorrow(): Date {
  const d = startOfToday();
  d.setDate(d.getDate() + 1);
  return d;
}

/** Monta a visão do dia numa única ida ao banco por lista. */
export async function getMeuDia(): Promise<MeuDiaResult> {
  const today = startOfToday();
  const tomorrow = startOfTomorrow();

  const base: Prisma.TaskWhereInput = {
    tenantId: TENANT_ID,
    deletedAt: null,
    ...ACTIVE_STATUSES,
  };

  const overdueWhere: Prisma.TaskWhereInput = {
    ...base,
    dueDate: { lt: today },
  };
  const todayWhere: Prisma.TaskWhereInput = {
    ...base,
    dueDate: { gte: today, lt: tomorrow },
  };
  // Próxima ação obrigatória vencendo (até o fim de hoje).
  const nextActionWhere: Prisma.TaskWhereInput = {
    ...base,
    nextActionAt: { lt: tomorrow },
  };

  const [ativas, overdue, todayList, nextActions] = await Promise.all([
    prisma.task.count({ where: base }),
    prisma.task.findMany({
      where: overdueWhere,
      orderBy: { dueDate: "asc" },
      include: includeClient,
    }),
    prisma.task.findMany({
      where: todayWhere,
      orderBy: { priority: "desc" },
      include: includeClient,
    }),
    prisma.task.findMany({
      where: nextActionWhere,
      orderBy: { nextActionAt: "asc" },
      include: includeClient,
    }),
  ]);

  return {
    stats: {
      ativas,
      atrasadas: overdue.length,
      hoje: todayList.length,
      proximasAcoes: nextActions.length,
    },
    overdue: overdue.map(toTaskDTO),
    today: todayList.map(toTaskDTO),
    nextActions: nextActions.map(toTaskDTO),
  };
}
