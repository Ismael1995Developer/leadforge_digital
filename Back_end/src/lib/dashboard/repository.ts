/**
 * Agregação do "Meu Dia" (LeadForge OS — Fase 1).
 * Visão diária read-only: atrasadas, de hoje e próximas ações vencendo.
 *
 * Espaços com `showProjects` (Ultratech) agregam a tabela Project;
 * os demais agregam Task.
 */

import { prisma } from "@backend/lib/prisma";
import type { Prisma } from "@prisma/client";
import { toTaskDTO } from "@backend/lib/tarefas/repository";
import { toProjectDTO } from "@backend/lib/projetos/repository";
import { DONE_STAGE_IDS } from "@backend/lib/projetos/config";
import { getActiveSpace } from "@backend/lib/spaces/server";
import { getRadar, type RadarResult } from "./radar";
import { canSeeFinanceSensitive } from "@backend/lib/financeiro/authz";
import type { TaskDTO, TaskStatus } from "@backend/lib/tarefas/types";
import { getCurrentTenantId } from "@backend/lib/tenant/context";
import { startOfDay as startOfToday } from "@backend/lib/shared/dates";

const includeClient = {
  client: { select: { companyName: true } },
} satisfies Prisma.TaskInclude;

const includeClientProject = {
  client: { select: { companyName: true } },
} satisfies Prisma.ProjectInclude;

export interface MeuDiaItem {
  id: string;
  title: string;
  priority: string;
  status: string;
  dueDate: string | null;
  nextActionAt?: string | null;
  nextAction?: string | null;
  clientName: string | null;
}

export interface MeuDiaStats {
  ativas: number;
  atrasadas: number;
  hoje: number;
  proximasAcoes: number;
}

export interface MeuDiaResult {
  stats: MeuDiaStats;
  overdue: MeuDiaItem[];
  today: MeuDiaItem[];
  nextActions: MeuDiaItem[];
  /** Lembretes inteligentes (CRM + Financeiro). Ausente em espaços sem esses módulos. */
  radar?: RadarResult;
}

function startOfTomorrow(): Date {
  const d = startOfToday();
  d.setDate(d.getDate() + 1);
  return d;
}

function taskToItem(t: TaskDTO): MeuDiaItem {
  return {
    id: t.id,
    title: t.title,
    priority: t.priority,
    status: t.status,
    dueDate: t.dueDate,
    nextActionAt: t.nextActionAt,
    nextAction: t.nextAction,
    clientName: t.clientName ?? null,
  };
}

async function getMeuDiaTasks(
  tenantId: string,
  spaceId: string,
  inactiveStatuses: TaskStatus[],
): Promise<MeuDiaResult> {
  const today = startOfToday();
  const tomorrow = startOfTomorrow();

  const base: Prisma.TaskWhereInput = {
    tenantId,
    space: spaceId,
    deletedAt: null,
    status: { notIn: inactiveStatuses },
  };

  const [ativas, overdue, todayList, nextActions] = await Promise.all([
    prisma.task.count({ where: base }),
    prisma.task.findMany({
      where: { ...base, dueDate: { lt: today } },
      orderBy: { dueDate: "asc" },
      include: includeClient,
    }),
    prisma.task.findMany({
      where: { ...base, dueDate: { gte: today, lt: tomorrow } },
      orderBy: { priority: "desc" },
      include: includeClient,
    }),
    prisma.task.findMany({
      where: { ...base, nextActionAt: { lt: tomorrow } },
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
    overdue: overdue.map(toTaskDTO).map(taskToItem),
    today: todayList.map(toTaskDTO).map(taskToItem),
    nextActions: nextActions.map(toTaskDTO).map(taskToItem),
  };
}

async function getMeuDiaProjects(
  tenantId: string,
  spaceId: string,
): Promise<MeuDiaResult> {
  const today = startOfToday();
  const tomorrow = startOfTomorrow();

  const base: Prisma.ProjectWhereInput = {
    tenantId,
    space: spaceId,
    deletedAt: null,
    stage: { notIn: DONE_STAGE_IDS },
  };

  const [ativas, overdue, todayList] = await Promise.all([
    prisma.project.count({ where: base }),
    prisma.project.findMany({
      where: { ...base, dueDate: { lt: today } },
      orderBy: { dueDate: "asc" },
      include: includeClientProject,
    }),
    prisma.project.findMany({
      where: { ...base, dueDate: { gte: today, lt: tomorrow } },
      orderBy: { priority: "desc" },
      include: includeClientProject,
    }),
  ]);

  const toItem = (p: ReturnType<typeof toProjectDTO>): MeuDiaItem => ({
    id: p.id,
    title: p.title,
    priority: p.priority,
    status: p.stage,
    dueDate: p.dueDate,
    clientName: p.clientName ?? null,
  });

  return {
    stats: {
      ativas,
      atrasadas: overdue.length,
      hoje: todayList.length,
      proximasAcoes: 0,
    },
    overdue: overdue.map(toProjectDTO).map(toItem),
    today: todayList.map(toProjectDTO).map(toItem),
    nextActions: [],
  };
}

/** Monta a visão do dia — escolhe Task ou Project conforme o espaço. */
export async function getMeuDia(): Promise<MeuDiaResult> {
  // Leituras independentes vão em paralelo (Feature-045.1): espaço e tenant;
  // depois a lista do dia e o radar, que não dependem um do outro.
  const [space, tenantId] = await Promise.all([
    getActiveSpace(),
    getCurrentTenantId(),
  ]);

  // Radar só faz sentido onde há CRM e/ou Financeiro (hoje: marketing).
  // Quem não responde pela conta não recebe lembrete de salário nem de
  // distribuição de lucro — o radar usa a MESMA régua do Financeiro.
  const loadRadar = async () =>
    getRadar(space.id, {
      crm: space.showCrm,
      finance: space.showFinance,
      sensitive: await canSeeFinanceSensitive(),
      tenantId,
    });

  const [result, radar] = await Promise.all([
    space.showProjects
      ? getMeuDiaProjects(tenantId, space.id)
      : getMeuDiaTasks(tenantId, space.id, space.board.inactiveStatuses),
    space.showCrm || space.showFinance ? loadRadar() : undefined,
  ]);
  if (radar !== undefined) result.radar = radar;
  return result;
}
