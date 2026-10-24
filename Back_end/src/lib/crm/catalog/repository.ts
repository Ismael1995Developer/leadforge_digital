/**
 * Repositório do catálogo configurável de Tags/Objeções/Motivos de perda —
 * LeadForge OS, CRM Fase 2. Um modelo único (CrmCatalogItem), filtrado por
 * `kind`. Gerenciado em Configurações > CRM.
 */

import {
  Prisma,
  type CrmCatalogItem,
  type CrmCatalogKind,
} from "@prisma/client";
import { prisma } from "@backend/lib/prisma";
import { BadRequestError, NotFoundError } from "@backend/lib/api";
import { slugify } from "../slug";
import type { CrmCatalogItemDTO } from "./types";
import type {
  CreateCatalogItemInput,
  UpdateCatalogItemInput,
} from "./validation";

function toDTO(row: CrmCatalogItem): CrmCatalogItemDTO {
  return {
    id: row.id,
    space: row.space,
    kind: row.kind,
    name: row.name,
    slug: row.slug,
    color: row.color,
    description: row.description,
    order: row.order,
    active: row.active,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export async function listCatalogItems(
  tenantId: string,
  space: string,
  kind: CrmCatalogKind,
  options?: { includeInactive?: boolean },
): Promise<CrmCatalogItemDTO[]> {
  const rows = await prisma.crmCatalogItem.findMany({
    where: {
      tenantId,
      space,
      kind,
      ...(options?.includeInactive ? {} : { active: true }),
    },
    orderBy: { order: "asc" },
  });
  return rows.map(toDTO);
}

export async function createCatalogItem(
  tenantId: string,
  space: string,
  input: CreateCatalogItemInput,
): Promise<CrmCatalogItemDTO> {
  const slug = slugify(input.name);
  try {
    const order =
      input.order ??
      (await prisma.crmCatalogItem.count({
        where: { tenantId, space, kind: input.kind },
      }));
    const created = await prisma.crmCatalogItem.create({
      data: {
        tenantId,
        space,
        kind: input.kind,
        name: input.name,
        slug,
        color: input.color ?? null,
        description: input.description ?? null,
        order,
      },
    });
    return toDTO(created);
  } catch (err) {
    if (
      err instanceof Prisma.PrismaClientKnownRequestError &&
      err.code === "P2002"
    ) {
      throw new BadRequestError(
        "Já existe um item com esse nome nesta categoria.",
      );
    }
    throw err;
  }
}

async function findOwnedOrThrow(
  tenantId: string,
  space: string,
  id: string,
): Promise<CrmCatalogItem> {
  const existing = await prisma.crmCatalogItem.findFirst({
    where: { id, tenantId, space },
  });
  if (!existing) throw new NotFoundError("Item de catálogo não encontrado.");
  return existing;
}

export async function updateCatalogItem(
  tenantId: string,
  space: string,
  id: string,
  input: UpdateCatalogItemInput,
): Promise<CrmCatalogItemDTO> {
  await findOwnedOrThrow(tenantId, space, id);
  const updated = await prisma.crmCatalogItem.update({
    where: { id },
    data: {
      name: input.name ?? undefined,
      color: input.color === undefined ? undefined : input.color,
      description:
        input.description === undefined ? undefined : input.description,
      order: input.order ?? undefined,
      active: input.active ?? undefined,
    },
  });
  return toDTO(updated);
}

/**
 * Objeções/motivos de perda são referenciados por id (Deal.objectionId /
 * Deal.lossReasonId); apagar um em uso deixaria negócios com um id órfão sem
 * fallback de exibição, então bloqueia. Tags são por nome
 * (Deal.tagNames) — remover uma tag do catálogo não quebra nada nos negócios
 * que já a usam (mesmo comportamento de WaInboxTag), então não bloqueia.
 */
export async function deleteCatalogItem(
  tenantId: string,
  space: string,
  id: string,
): Promise<void> {
  const existing = await findOwnedOrThrow(tenantId, space, id);
  if (existing.kind === "OBJECTION" || existing.kind === "LOSS_REASON") {
    const field =
      existing.kind === "OBJECTION" ? "objectionId" : "lossReasonId";
    const count = await prisma.deal.count({
      where: { [field]: id, deletedAt: null } as Prisma.DealWhereInput,
    });
    if (count > 0) {
      throw new BadRequestError(
        `${count} negócio(s) usam este item. Desvincule-os antes de excluir.`,
      );
    }
  }
  await prisma.crmCatalogItem.delete({ where: { id } });
}
