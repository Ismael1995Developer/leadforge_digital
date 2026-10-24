/**
 * CRUD dos modelos de projeto (Fase C2.2).
 *
 * Template pertence a tenant + espaço: nenhuma leitura ou escrita aqui
 * dispensa os dois no `where`. Salvar substitui a lista de itens inteira, em
 * transação — meia lista gravada seria um template que ninguém pediu.
 *
 * "Padrão" é no máximo um por tenant+espaço: a troca acontece sob lock
 * consultivo, desmarcando os outros no mesmo passo.
 */

import type { Prisma } from "@prisma/client";
import { prisma } from "@backend/lib/prisma";
import { BadRequestError, NotFoundError } from "@backend/lib/api";
import { getPricingSettings } from "@backend/lib/precifica/repository";
import { logInfo } from "@backend/lib/observability/logger";
import { getCurrentTenantId } from "@backend/lib/tenant/context";
import {
  assertEstimateWithinLimit,
  type ProjectTemplateDTO,
  type TemplateItemInput,
} from "./templates";
import { requireProjectWorkspaceSpace } from "./workspace-repository";

type TemplateRow = Prisma.ProjectTemplateGetPayload<{
  include: { tasks: true };
}>;

function toDTO(row: TemplateRow): ProjectTemplateDTO {
  const tasks = [...row.tasks]
    .sort((a, b) => a.position - b.position)
    .map((t) => ({
      id: t.id,
      stageCode: t.stageCode,
      title: t.title,
      description: t.description,
      estimatedMinutes: t.estimatedMinutes,
      simpleEstimatedMinutes: t.simpleEstimatedMinutes,
      mediumEstimatedMinutes: t.mediumEstimatedMinutes,
      highEstimatedMinutes: t.highEstimatedMinutes,
      veryHighEstimatedMinutes: t.veryHighEstimatedMinutes,
      requiredForStageCompletion: t.requiredForStageCompletion,
      position: t.position,
    }));
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    active: row.active,
    isDefault: row.isDefault,
    complexity: row.complexity,
    tasks,
    taskCount: tasks.length,
    totalTaskMinutes: tasks.reduce((s, t) => s + t.estimatedMinutes, 0),
  };
}

async function scope() {
  const space = await requireProjectWorkspaceSpace();
  const tenantId = await getCurrentTenantId();
  return { tenantId, space: space.id };
}

async function lockTemplates(
  tx: Prisma.TransactionClient,
  tenantId: string,
  space: string,
): Promise<void> {
  const key = `project-templates:${tenantId}:${space}`;
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${key})::bigint)`;
}

export interface ProjectTemplateInput {
  name: string;
  description?: string | null;
  complexity?: ProjectTemplateDTO["complexity"];
  active: boolean;
  isDefault: boolean;
  tasks: TemplateItemInput[];
}

export async function listProjectTemplates(options?: {
  onlyActive?: boolean;
}): Promise<ProjectTemplateDTO[]> {
  const { tenantId, space } = await scope();
  const rows = await prisma.projectTemplate.findMany({
    where: {
      tenantId,
      space,
      deletedAt: null,
      ...(options?.onlyActive ? { active: true } : {}),
    },
    orderBy: [{ isDefault: "desc" }, { name: "asc" }],
    include: { tasks: true },
  });
  return rows.map(toDTO);
}

/** Limites configurados que a tela de modelos precisa mostrar. */
export async function projectTemplateLimits(): Promise<{
  taskEstimateMaxMinutes: number;
}> {
  const space = await requireProjectWorkspaceSpace();
  const { taskEstimateMaxMinutes } = await getPricingSettings(space.id);
  return { taskEstimateMaxMinutes };
}

export async function getProjectTemplate(
  id: string,
): Promise<ProjectTemplateDTO | null> {
  const { tenantId, space } = await scope();
  const row = await prisma.projectTemplate.findFirst({
    where: { id, tenantId, space, deletedAt: null },
    include: { tasks: true },
  });
  return row ? toDTO(row) : null;
}

function taskData(tasks: readonly TemplateItemInput[]) {
  // Posição por etapa, na ordem em que chegaram.
  const byStage = new Map<string, number>();
  return tasks.map((t) => {
    const position = byStage.get(t.stageCode) ?? 0;
    byStage.set(t.stageCode, position + 1);
    return {
      stageCode: t.stageCode,
      title: t.title,
      description: t.description ?? null,
      estimatedMinutes: t.estimatedMinutes,
      simpleEstimatedMinutes: t.simpleEstimatedMinutes ?? null,
      mediumEstimatedMinutes: t.mediumEstimatedMinutes ?? null,
      highEstimatedMinutes: t.highEstimatedMinutes ?? null,
      veryHighEstimatedMinutes: t.veryHighEstimatedMinutes ?? null,
      requiredForStageCompletion: t.requiredForStageCompletion,
      position,
    };
  });
}

/**
 * Teto de tempo por tarefa — vem da configuração do espaço, não de um número
 * solto no código. Vale para a estimativa base e para cada nível da tabela.
 */
async function assertTemplateEstimates(
  tasks: readonly TemplateItemInput[],
  space: string,
): Promise<void> {
  if (tasks.length === 0) return;
  const { taskEstimateMaxMinutes } = await getPricingSettings(space);
  for (const t of tasks) {
    for (const minutes of [
      t.estimatedMinutes,
      t.simpleEstimatedMinutes,
      t.mediumEstimatedMinutes,
      t.highEstimatedMinutes,
      t.veryHighEstimatedMinutes,
    ]) {
      const erro = assertEstimateWithinLimit(
        minutes,
        taskEstimateMaxMinutes,
        t.title,
      );
      if (erro) throw new BadRequestError(erro);
    }
  }
}

export async function createProjectTemplate(
  input: ProjectTemplateInput,
  actorId?: string,
): Promise<ProjectTemplateDTO> {
  const { tenantId, space } = await scope();
  await assertTemplateEstimates(input.tasks, space);
  const row = await prisma.$transaction(async (tx) => {
    await lockTemplates(tx, tenantId, space);
    if (input.isDefault) {
      await tx.projectTemplate.updateMany({
        where: { tenantId, space, isDefault: true },
        data: { isDefault: false },
      });
    }
    return tx.projectTemplate.create({
      data: {
        tenantId,
        space,
        name: input.name,
        description: input.description ?? null,
        complexity: input.complexity ?? null,
        active: input.active,
        isDefault: input.isDefault,
        createdById: actorId ?? null,
        tasks: { create: taskData(input.tasks) },
      },
      include: { tasks: true },
    });
  });
  await logInfo({
    scope: "planejamentos",
    action: "project-template-created",
    message: "Modelo de projeto criado.",
    tenantId,
    space,
    userId: actorId,
    metadata: { templateId: row.id, taskCount: input.tasks.length },
  });
  return toDTO(row);
}

/**
 * Salvar substitui os itens: a lista que chega É a lista do template. Projeto
 * já criado não muda — ele copiou as tarefas na criação.
 */
export async function updateProjectTemplate(
  id: string,
  input: ProjectTemplateInput,
  actorId?: string,
): Promise<ProjectTemplateDTO> {
  const { tenantId, space } = await scope();
  await assertTemplateEstimates(input.tasks, space);
  const row = await prisma.$transaction(async (tx) => {
    await lockTemplates(tx, tenantId, space);
    const existing = await tx.projectTemplate.findFirst({
      where: { id, tenantId, space, deletedAt: null },
      select: { id: true },
    });
    if (!existing) throw new NotFoundError("Modelo não encontrado.");
    if (input.isDefault) {
      await tx.projectTemplate.updateMany({
        where: { tenantId, space, isDefault: true, id: { not: id } },
        data: { isDefault: false },
      });
    }
    await tx.projectTemplateTask.deleteMany({ where: { templateId: id } });
    return tx.projectTemplate.update({
      where: { id },
      data: {
        name: input.name,
        description: input.description ?? null,
        complexity: input.complexity ?? null,
        active: input.active,
        isDefault: input.isDefault,
        tasks: { create: taskData(input.tasks) },
      },
      include: { tasks: true },
    });
  });
  await logInfo({
    scope: "planejamentos",
    action: "project-template-updated",
    message: "Modelo de projeto atualizado.",
    tenantId,
    space,
    userId: actorId,
    metadata: { templateId: id, taskCount: input.tasks.length },
  });
  return toDTO(row);
}

/** Soft delete: projetos criados a partir dele continuam intactos. */
export async function deleteProjectTemplate(
  id: string,
  actorId?: string,
): Promise<void> {
  const { tenantId, space } = await scope();
  const deleted = await prisma.projectTemplate.updateMany({
    where: { id, tenantId, space, deletedAt: null },
    data: { deletedAt: new Date(), isDefault: false },
  });
  if (deleted.count === 0) throw new NotFoundError("Modelo não encontrado.");
  await logInfo({
    scope: "planejamentos",
    action: "project-template-deleted",
    message: "Modelo de projeto removido.",
    tenantId,
    space,
    userId: actorId,
    metadata: { templateId: id },
  });
}
