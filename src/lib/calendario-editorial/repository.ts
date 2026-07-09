/**
 * Repositório do Calendário Editorial — persistência no PostgreSQL (Prisma).
 * Mesmo padrão de lib/clientes/repository.ts (soft delete, scoped por
 * tenantId/space via getActiveSpaceId).
 */

import { prisma } from "@/lib/prisma";
import type { ContentPost } from "@prisma/client";
import { NotFoundError } from "@/lib/api";
import { getActiveSpaceId } from "@/lib/spaces/server";
import { getClient } from "@/lib/clientes/repository";
import type { ContentPostDTO } from "./types";
import type {
  ContentPostCreateInput,
  ContentPostUpdateInput,
} from "./validation";

const TENANT_ID = "leadforge";

function toDTO(p: ContentPost): ContentPostDTO {
  return {
    id: p.id,
    clientId: p.clientId,
    date: p.date.toISOString().slice(0, 10),
    type: p.type,
    network: p.network,
    description: p.description,
    funnel: p.funnel,
    postType: p.postType,
    status: p.status,
    createdAt: p.createdAt.toISOString(),
    updatedAt: p.updatedAt.toISOString(),
  };
}

function toDate(isoDay: string): Date {
  return new Date(`${isoDay}T00:00:00.000Z`);
}

/** Posts/reuniões de um cliente num mês (1-indexado). */
export async function listContentPosts(
  clientId: string,
  year: number,
  month: number,
): Promise<ContentPostDTO[]> {
  const space = await getActiveSpaceId();
  const start = new Date(Date.UTC(year, month - 1, 1));
  const end = new Date(Date.UTC(year, month, 1));

  const rows = await prisma.contentPost.findMany({
    where: {
      tenantId: TENANT_ID,
      space,
      clientId,
      deletedAt: null,
      date: { gte: start, lt: end },
    },
    orderBy: { date: "asc" },
  });
  return rows.map(toDTO);
}

export async function createContentPost(
  clientId: string,
  input: ContentPostCreateInput,
): Promise<ContentPostDTO> {
  const space = await getActiveSpaceId();
  const client = await getClient(clientId);
  if (!client) throw new NotFoundError("Cliente não encontrado");

  const p = await prisma.contentPost.create({
    data: {
      tenantId: TENANT_ID,
      space,
      clientId,
      date: toDate(input.date),
      type: input.type,
      network: input.network || null,
      description: input.description || null,
      funnel: input.funnel || null,
      postType: input.postType || null,
      status: input.status,
    },
  });
  return toDTO(p);
}

async function getContentPostOrThrow(id: string): Promise<ContentPost> {
  const space = await getActiveSpaceId();
  const p = await prisma.contentPost.findFirst({
    where: { id, tenantId: TENANT_ID, space, deletedAt: null },
  });
  if (!p) throw new NotFoundError("Item do calendário não encontrado");
  return p;
}

export async function updateContentPost(
  id: string,
  input: ContentPostUpdateInput,
): Promise<ContentPostDTO> {
  await getContentPostOrThrow(id);

  const p = await prisma.contentPost.update({
    where: { id },
    data: {
      ...(input.date !== undefined ? { date: toDate(input.date) } : {}),
      ...(input.type !== undefined ? { type: input.type } : {}),
      ...(input.network !== undefined
        ? { network: input.network || null }
        : {}),
      ...(input.description !== undefined
        ? { description: input.description || null }
        : {}),
      ...(input.funnel !== undefined ? { funnel: input.funnel || null } : {}),
      ...(input.postType !== undefined
        ? { postType: input.postType || null }
        : {}),
      ...(input.status !== undefined ? { status: input.status } : {}),
    },
  });
  return toDTO(p);
}

/** Soft delete: marca `deletedAt` (preserva o histórico). */
export async function deleteContentPost(id: string): Promise<void> {
  await getContentPostOrThrow(id);
  await prisma.contentPost.update({
    where: { id },
    data: { deletedAt: new Date() },
  });
}
