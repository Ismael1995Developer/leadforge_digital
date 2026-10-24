/**
 * Repositório de Modelos de Checklist — PostgreSQL (Prisma).
 *
 * Espelha Back_end/src/lib/reunioes/repository.ts (seção Templates): built-in (código)
 * + customizados (banco), escopados por espaço (`space` null = todos).
 */

import { prisma } from "@backend/lib/prisma";
import type { Prisma } from "@prisma/client";
import { NotFoundError } from "@backend/lib/api";
import { getActiveSpaceId } from "@backend/lib/spaces/server";
import {
  BUILTIN_CHECKLIST_TEMPLATES,
  getBuiltinChecklistTemplate,
} from "./templates";
import type { ChecklistTemplateDTO } from "./types";
import type {
  ChecklistTemplateInput,
  ChecklistTemplateUpdateInput,
} from "./validation";

const TENANT_ID = "leadforge";

/** Normaliza uma linha de ChecklistTemplate do banco em DTO. */
function templateRowToDTO(row: {
  id: string;
  space: string | null;
  name: string;
  description: string | null;
  category: string | null;
  items: Prisma.JsonValue;
  active: boolean;
}): ChecklistTemplateDTO {
  return {
    ref: row.id,
    name: row.name,
    description: row.description ?? undefined,
    category: row.category ?? undefined,
    items: Array.isArray(row.items)
      ? (row.items as unknown as ChecklistTemplateDTO["items"])
      : [],
    builtin: false,
    space: row.space,
    active: row.active,
  };
}

/**
 * Todos os modelos disponíveis no espaço ativo (built-in + customizados).
 * `includeInactive` traz também os desativados (área de gerenciamento).
 */
export async function listChecklistTemplates(
  opts: { includeInactive?: boolean } = {},
): Promise<ChecklistTemplateDTO[]> {
  const space = await getActiveSpaceId();
  const rows = await prisma.checklistTemplate.findMany({
    where: {
      tenantId: TENANT_ID,
      deletedAt: null,
      OR: [{ space }, { space: null }],
      ...(opts.includeInactive ? {} : { active: true }),
    },
    orderBy: { createdAt: "asc" },
  });
  return [...BUILTIN_CHECKLIST_TEMPLATES, ...rows.map(templateRowToDTO)];
}

/** Resolve um modelo pela ref (slug built-in ou id do banco). */
export async function getChecklistTemplateByRef(
  ref: string,
): Promise<ChecklistTemplateDTO | null> {
  const builtin = getBuiltinChecklistTemplate(ref);
  if (builtin) return builtin;
  const row = await prisma.checklistTemplate.findFirst({
    where: { id: ref, tenantId: TENANT_ID, deletedAt: null },
  });
  return row ? templateRowToDTO(row) : null;
}

export async function createChecklistTemplate(
  input: ChecklistTemplateInput,
  userId?: string,
): Promise<ChecklistTemplateDTO> {
  const row = await prisma.checklistTemplate.create({
    data: {
      tenantId: TENANT_ID,
      space: input.space ?? null,
      name: input.name,
      description: input.description ?? null,
      category: input.category ?? null,
      items: input.items as unknown as Prisma.InputJsonValue,
      builtinSlug: input.builtinSlug ?? null,
      createdById: userId ?? null,
    },
  });
  return templateRowToDTO(row);
}

export async function updateChecklistTemplate(
  id: string,
  input: ChecklistTemplateUpdateInput,
): Promise<ChecklistTemplateDTO> {
  const existing = await prisma.checklistTemplate.findFirst({
    where: { id, tenantId: TENANT_ID, deletedAt: null },
  });
  if (!existing) throw new NotFoundError("Modelo não encontrado");
  const row = await prisma.checklistTemplate.update({
    where: { id },
    data: {
      ...(input.name !== undefined ? { name: input.name } : {}),
      ...(input.description !== undefined
        ? { description: input.description ?? null }
        : {}),
      ...(input.category !== undefined
        ? { category: input.category ?? null }
        : {}),
      ...(input.space !== undefined ? { space: input.space ?? null } : {}),
      ...(input.items !== undefined
        ? { items: input.items as unknown as Prisma.InputJsonValue }
        : {}),
      ...(input.active !== undefined ? { active: input.active } : {}),
    },
  });
  return templateRowToDTO(row);
}

/** Apaga (soft delete) um modelo customizado. Built-ins não têm id de banco
 *  — chamar isto com uma ref de built-in resulta em NotFoundError, o que já
 *  impede a exclusão definitiva deles (proteção natural do design). */
export async function softDeleteChecklistTemplate(id: string): Promise<void> {
  const existing = await prisma.checklistTemplate.findFirst({
    where: { id, tenantId: TENANT_ID, deletedAt: null },
    select: { id: true },
  });
  if (!existing) throw new NotFoundError("Modelo não encontrado");
  await prisma.checklistTemplate.update({
    where: { id },
    data: { deletedAt: new Date(), active: false },
  });
}
