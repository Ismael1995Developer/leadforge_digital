/**
 * Repositório da Central de Templates — CRUD por espaço, soft delete.
 */

import { prisma } from "@/lib/prisma";
import type { MessageTemplate, Prisma } from "@prisma/client";
import { NotFoundError } from "@/lib/api";
import { getActiveSpaceId } from "@/lib/spaces/server";
import type { TemplateDTO, TemplateListFilters } from "./types";
import type { TemplateCreateInput, TemplateUpdateInput } from "./validation";

const TENANT_ID = "leadforge";

export function toTemplateDTO(t: MessageTemplate): TemplateDTO {
  return {
    ...t,
    createdAt: t.createdAt.toISOString(),
    updatedAt: t.updatedAt.toISOString(),
    deletedAt: t.deletedAt ? t.deletedAt.toISOString() : null,
  };
}

export async function listTemplates(
  filters: TemplateListFilters = {},
): Promise<TemplateDTO[]> {
  const space = await getActiveSpaceId();
  const where: Prisma.MessageTemplateWhereInput = {
    tenantId: TENANT_ID,
    space,
    deletedAt: null,
  };
  if (filters.category) where.category = filters.category;
  if (filters.channel) where.channel = filters.channel;
  if (filters.q) {
    const q = filters.q.trim();
    where.OR = [
      { title: { contains: q, mode: "insensitive" } },
      { body: { contains: q, mode: "insensitive" } },
    ];
  }
  const rows = await prisma.messageTemplate.findMany({
    where,
    orderBy: [{ category: "asc" }, { title: "asc" }],
  });
  return rows.map(toTemplateDTO);
}

export async function getTemplate(id: string): Promise<TemplateDTO | null> {
  const space = await getActiveSpaceId();
  const t = await prisma.messageTemplate.findFirst({
    where: { id, tenantId: TENANT_ID, space, deletedAt: null },
  });
  return t ? toTemplateDTO(t) : null;
}

export async function createTemplate(
  input: TemplateCreateInput,
  userId?: string,
): Promise<TemplateDTO> {
  const space = await getActiveSpaceId();
  const t = await prisma.messageTemplate.create({
    data: {
      ...input,
      tenantId: TENANT_ID,
      space,
      createdById: userId ?? null,
    },
  });
  return toTemplateDTO(t);
}

export async function updateTemplate(
  id: string,
  input: TemplateUpdateInput,
): Promise<TemplateDTO> {
  const existing = await getTemplate(id);
  if (!existing) throw new NotFoundError("Template não encontrado");
  const t = await prisma.messageTemplate.update({
    where: { id },
    data: input,
  });
  return toTemplateDTO(t);
}

export async function softDeleteTemplate(id: string): Promise<void> {
  const existing = await getTemplate(id);
  if (!existing) throw new NotFoundError("Template não encontrado");
  await prisma.messageTemplate.update({
    where: { id },
    data: { deletedAt: new Date() },
  });
}
