/**
 * Modalidade de cobrança do projeto (`ProjectPlan.billingModel`) e
 * autorização de tarefa adicional em projeto HYBRID.
 *
 * Decisão do Financeiro (`requireFinance("write")`), nunca inferida: taxa
 * configurada não torna projeto cobrável por hora. As duas escritas correm
 * sob a mesma trava por Client do fechamento (`lockClient`), então nenhum
 * rascunho é apurado no meio de uma troca de modalidade.
 *
 * Mudar a modalidade ou a autorização não mexe em fechamento FINALIZED/
 * INVOICED (snapshot); um DRAFT só reflete a mudança após "Recalcular".
 */

import type { ProjectPlanBillingModel, TaskStatus } from "@prisma/client";
import { prisma } from "@backend/lib/prisma";
import { BadRequestError, NotFoundError } from "@backend/lib/api-errors";
import { recordActivity } from "@backend/lib/auditoria/repository";
import {
  assertBillableClient,
  lockClient,
  type BillingActor,
} from "./repository";
import type { HourlyBillingScope } from "./types";

const TX_OPTIONS = { timeout: 30_000, maxWait: 10_000 } as const;

export interface ProjectBillingTaskDTO {
  id: string;
  title: string;
  status: TaskStatus;
  authorized: boolean;
  authorizedAt: string | null;
}

export interface ProjectBillingDTO {
  id: string;
  name: string;
  billingModel: ProjectPlanBillingModel | null;
  /** Só em HYBRID: tarefas planejadas, com a autorização de adicional. */
  tasks: ProjectBillingTaskDTO[];
}

/** Projetos de um Client com a modalidade — base da tela do Financeiro. */
export async function listProjectBilling(
  scope: HourlyBillingScope,
  clientId: string,
): Promise<ProjectBillingDTO[]> {
  const client = await assertBillableClient(prisma, scope, clientId);
  const plans = await prisma.projectPlan.findMany({
    where: {
      tenantId: scope.tenantId,
      space: scope.space,
      clientId: client.id,
      deletedAt: null,
    },
    orderBy: { createdAt: "desc" },
    take: 100,
    select: { id: true, name: true, billingModel: true },
  });
  const hybridIds = plans
    .filter((p) => p.billingModel === "HYBRID")
    .map((p) => p.id);
  const tasks = hybridIds.length
    ? await prisma.task.findMany({
        where: {
          tenantId: scope.tenantId,
          space: scope.space,
          projectPlanId: { in: hybridIds },
          ticketId: null,
          deletedAt: null,
        },
        orderBy: { createdAt: "asc" },
        select: {
          id: true,
          title: true,
          status: true,
          projectPlanId: true,
          additionalBillingAuthorizedAt: true,
        },
      })
    : [];
  return plans.map((p) => ({
    id: p.id,
    name: p.name,
    billingModel: p.billingModel,
    tasks: tasks
      .filter((t) => t.projectPlanId === p.id)
      .map((t) => ({
        id: t.id,
        title: t.title,
        status: t.status,
        authorized: t.additionalBillingAuthorizedAt != null,
        authorizedAt: t.additionalBillingAuthorizedAt?.toISOString() ?? null,
      })),
  }));
}

export async function setProjectBillingModel(
  scope: HourlyBillingScope,
  actor: BillingActor,
  projectPlanId: string,
  billingModel: ProjectPlanBillingModel,
): Promise<{ id: string; billingModel: ProjectPlanBillingModel }> {
  const from = await prisma.$transaction(async (tx) => {
    const head = await tx.projectPlan.findFirst({
      where: {
        id: projectPlanId,
        tenantId: scope.tenantId,
        space: scope.space,
        deletedAt: null,
      },
      select: { clientId: true },
    });
    if (!head) throw new NotFoundError("Projeto não encontrado.");
    if (head.clientId) await lockClient(tx, scope, head.clientId);
    const plan = await tx.projectPlan.findUniqueOrThrow({
      where: { id: projectPlanId },
      select: { billingModel: true },
    });
    if (plan.billingModel === billingModel) return undefined;
    await tx.projectPlan.update({
      where: { id: projectPlanId },
      data: { billingModel },
    });
    return plan.billingModel;
  }, TX_OPTIONS);

  if (from !== undefined) {
    await recordActivity({
      tenantId: scope.tenantId,
      userId: actor.id,
      actorName: actor.name ?? null,
      space: scope.space,
      type: "PROJECT_UPDATED",
      module: "financeiro",
      entity: "ProjectPlan",
      entityId: projectPlanId,
      changes: [{ field: "billingModel", from, to: billingModel }],
    });
  }
  return { id: projectPlanId, billingModel };
}

/**
 * Autoriza (ou revoga) uma tarefa planejada de projeto HYBRID como adicional
 * cobrável. Tarefa de chamado não entra: a cobrança dela é a triagem.
 */
export async function setTaskAdditionalBilling(
  scope: HourlyBillingScope,
  actor: BillingActor,
  projectPlanId: string,
  taskId: string,
  authorized: boolean,
): Promise<{ taskId: string; authorized: boolean }> {
  const changed = await prisma.$transaction(async (tx) => {
    const plan = await tx.projectPlan.findFirst({
      where: {
        id: projectPlanId,
        tenantId: scope.tenantId,
        space: scope.space,
        deletedAt: null,
      },
      select: { clientId: true, billingModel: true },
    });
    if (!plan) throw new NotFoundError("Projeto não encontrado.");
    if (plan.clientId) await lockClient(tx, scope, plan.clientId);
    const current = await tx.projectPlan.findUniqueOrThrow({
      where: { id: projectPlanId },
      select: { billingModel: true },
    });
    if (current.billingModel !== "HYBRID") {
      throw new BadRequestError(
        "Adicional autorizado só existe em projeto híbrido.",
      );
    }
    const task = await tx.task.findFirst({
      where: {
        id: taskId,
        tenantId: scope.tenantId,
        space: scope.space,
        projectPlanId,
        ticketId: null,
        deletedAt: null,
      },
      select: { additionalBillingAuthorizedAt: true },
    });
    if (!task) throw new NotFoundError("Tarefa não encontrada neste projeto.");
    if ((task.additionalBillingAuthorizedAt != null) === authorized) {
      return false;
    }
    await tx.task.update({
      where: { id: taskId },
      data: authorized
        ? {
            additionalBillingAuthorizedAt: new Date(),
            additionalBillingAuthorizedById: actor.id,
          }
        : {
            additionalBillingAuthorizedAt: null,
            additionalBillingAuthorizedById: null,
          },
    });
    return true;
  }, TX_OPTIONS);

  if (changed) {
    await recordActivity({
      tenantId: scope.tenantId,
      userId: actor.id,
      actorName: actor.name ?? null,
      space: scope.space,
      type: "TASK_UPDATED",
      module: "financeiro",
      entity: "Task",
      entityId: taskId,
      changes: [
        {
          field: "additionalBillingAuthorized",
          from: !authorized,
          to: authorized,
        },
      ],
    });
  }
  return { taskId, authorized };
}
