/**
 * LeadForge Comercial — Fase 10: modelo de execução por serviço (§17-19).
 * Cada `ActivityTemplate` gera uma Task real quando o cliente é ativado
 * (contrato assinado) — ver lib/contratos/ativacao. Biblioteca própria por
 * serviço (não compartilhada entre serviços, diferente de ContractClause).
 */

import { z } from "zod";
import { prisma } from "@backend/lib/prisma";
import { NotFoundError, BadRequestError } from "@backend/lib/api";
import type { ActivityTemplate } from "@prisma/client";

const TENANT_ID = "leadforge";

export interface ActivityTemplateDTO extends Omit<
  ActivityTemplate,
  "createdAt" | "updatedAt" | "deletedAt"
> {
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
}

const emptyToUndef = (v: unknown): unknown =>
  typeof v === "string" && v.trim() === "" ? undefined : v;

const activityTemplateObject = z.object({
  title: z.string().trim().min(1, "Informe o título da atividade").max(200),
  description: z.preprocess(emptyToUndef, z.string().max(2000).optional()),
  dayOffset: z.number().int().min(0).max(3650).optional().default(0),
  teamRoleId: z.preprocess(emptyToUndef, z.string().optional()),
  dependsOnId: z.preprocess(emptyToUndef, z.string().optional()),
  slaHours: z.number().int().nonnegative().max(8760).optional().nullable(),
  approvalType: z.preprocess(
    emptyToUndef,
    z.enum(["NONE", "INTERNAL", "CLIENT"]).optional().default("NONE"),
  ),
});

export const createActivityTemplateSchema = activityTemplateObject;
export const updateActivityTemplateSchema = activityTemplateObject.partial();

export type ActivityTemplateCreateInput = z.infer<
  typeof createActivityTemplateSchema
>;
export type ActivityTemplateUpdateInput = z.infer<
  typeof updateActivityTemplateSchema
>;

function toDTO(t: ActivityTemplate): ActivityTemplateDTO {
  return {
    ...t,
    createdAt: t.createdAt.toISOString(),
    updatedAt: t.updatedAt.toISOString(),
    deletedAt: t.deletedAt ? t.deletedAt.toISOString() : null,
  };
}

/** Ordenadas — a ordem importa pra exibição e pra resolver dependências. */
export async function listActivityTemplates(
  serviceId: string,
): Promise<ActivityTemplateDTO[]> {
  const rows = await prisma.activityTemplate.findMany({
    where: { serviceId, deletedAt: null },
    orderBy: { order: "asc" },
  });
  return rows.map(toDTO);
}

export async function getActivityTemplate(
  id: string,
): Promise<ActivityTemplateDTO | null> {
  const t = await prisma.activityTemplate.findFirst({
    where: { id, deletedAt: null },
  });
  return t ? toDTO(t) : null;
}

async function assertDependencyInSameService(
  serviceId: string,
  dependsOnId: string | undefined,
): Promise<void> {
  if (!dependsOnId) return;
  const dep = await prisma.activityTemplate.findFirst({
    where: { id: dependsOnId, serviceId, deletedAt: null },
    select: { id: true },
  });
  if (!dep) {
    throw new BadRequestError(
      "A dependência precisa ser uma atividade do mesmo serviço",
    );
  }
}

export async function createActivityTemplate(
  serviceId: string,
  input: ActivityTemplateCreateInput,
): Promise<ActivityTemplateDTO> {
  await assertDependencyInSameService(serviceId, input.dependsOnId);
  const count = await prisma.activityTemplate.count({
    where: { serviceId, deletedAt: null },
  });
  const t = await prisma.activityTemplate.create({
    data: {
      tenantId: TENANT_ID,
      serviceId,
      title: input.title,
      description: input.description ?? null,
      dayOffset: input.dayOffset ?? 0,
      teamRoleId: input.teamRoleId ?? null,
      dependsOnId: input.dependsOnId ?? null,
      slaHours: input.slaHours ?? null,
      approvalType: input.approvalType ?? "NONE",
      order: count,
    },
  });
  return toDTO(t);
}

export async function updateActivityTemplate(
  id: string,
  input: ActivityTemplateUpdateInput,
): Promise<ActivityTemplateDTO> {
  const existing = await getActivityTemplate(id);
  if (!existing) throw new NotFoundError("Atividade não encontrada");

  const dependsOnId =
    input.dependsOnId !== undefined ? input.dependsOnId : undefined;
  if (dependsOnId !== undefined) {
    if (dependsOnId === existing.id) {
      throw new BadRequestError("Uma atividade não pode depender de si mesma");
    }
    await assertDependencyInSameService(existing.serviceId, dependsOnId);
  }

  const t = await prisma.activityTemplate.update({
    where: { id },
    data: {
      ...(input.title !== undefined ? { title: input.title } : {}),
      ...(input.description !== undefined
        ? { description: input.description ?? null }
        : {}),
      ...(input.dayOffset !== undefined ? { dayOffset: input.dayOffset } : {}),
      ...(input.teamRoleId !== undefined
        ? { teamRoleId: input.teamRoleId || null }
        : {}),
      ...(input.dependsOnId !== undefined
        ? { dependsOnId: input.dependsOnId || null }
        : {}),
      ...(input.slaHours !== undefined ? { slaHours: input.slaHours } : {}),
      ...(input.approvalType !== undefined
        ? { approvalType: input.approvalType }
        : {}),
    },
  });
  return toDTO(t);
}

export async function softDeleteActivityTemplate(id: string): Promise<void> {
  const existing = await getActivityTemplate(id);
  if (!existing) throw new NotFoundError("Atividade não encontrada");
  // Nenhuma outra atividade do serviço pode continuar dependendo desta.
  await prisma.activityTemplate.updateMany({
    where: { serviceId: existing.serviceId, dependsOnId: id },
    data: { dependsOnId: null },
  });
  await prisma.activityTemplate.update({
    where: { id },
    data: { deletedAt: new Date() },
  });
}

/** Reordena a lista completa do serviço (drag-and-drop na UI de Configurações). */
export async function reorderActivityTemplates(
  serviceId: string,
  orderedIds: string[],
): Promise<void> {
  await prisma.$transaction(
    orderedIds.map((id, i) =>
      prisma.activityTemplate.updateMany({
        where: { id, serviceId },
        data: { order: i },
      }),
    ),
  );
}
