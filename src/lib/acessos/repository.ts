/**
 * Repositório do Cofre de Acessos — CRUD + contagem por status.
 * Escopado pelo espaço ativo; soft delete. Não persiste senhas.
 */

import { prisma } from "@/lib/prisma";
import type { ClientAccess, Prisma } from "@prisma/client";
import { NotFoundError } from "@/lib/api";
import { getActiveSpaceId } from "@/lib/spaces/server";
import type { AccessDTO, AccessListFilters, AccessStats } from "./types";
import type { AccessCreateInput, AccessUpdateInput } from "./validation";

const TENANT_ID = "leadforge";

type AccessWithClient = ClientAccess & {
  client?: { companyName: string } | null;
};

export function toAccessDTO(a: AccessWithClient): AccessDTO {
  return {
    ...a,
    createdAt: a.createdAt.toISOString(),
    updatedAt: a.updatedAt.toISOString(),
    deletedAt: a.deletedAt ? a.deletedAt.toISOString() : null,
    clientName: a.client?.companyName ?? null,
  };
}

const includeClient = {
  client: { select: { companyName: true } },
} satisfies Prisma.ClientAccessInclude;

export async function listAccesses(
  filters: AccessListFilters = {},
): Promise<AccessDTO[]> {
  const space = await getActiveSpaceId();
  const where: Prisma.ClientAccessWhereInput = {
    tenantId: TENANT_ID,
    space,
    deletedAt: null,
  };
  if (filters.status) where.status = filters.status;
  if (filters.clientId) where.clientId = filters.clientId;
  if (filters.q) {
    const q = filters.q.trim();
    where.OR = [
      { platform: { contains: q, mode: "insensitive" } },
      { identifier: { contains: q, mode: "insensitive" } },
      { holder: { contains: q, mode: "insensitive" } },
    ];
  }
  const rows = await prisma.clientAccess.findMany({
    where,
    orderBy: [{ status: "asc" }, { platform: "asc" }],
    include: includeClient,
  });
  return rows.map(toAccessDTO);
}

export async function getAccess(id: string): Promise<AccessDTO | null> {
  const space = await getActiveSpaceId();
  const a = await prisma.clientAccess.findFirst({
    where: { id, tenantId: TENANT_ID, space, deletedAt: null },
    include: includeClient,
  });
  return a ? toAccessDTO(a) : null;
}

export async function createAccess(
  input: AccessCreateInput,
  userId?: string,
): Promise<AccessDTO> {
  const space = await getActiveSpaceId();
  const a = await prisma.clientAccess.create({
    data: {
      ...(input as Prisma.ClientAccessUncheckedCreateInput),
      tenantId: TENANT_ID,
      space,
      createdById: userId ?? null,
    },
    include: includeClient,
  });
  return toAccessDTO(a);
}

export async function updateAccess(
  id: string,
  input: AccessUpdateInput,
): Promise<AccessDTO> {
  const existing = await getAccess(id);
  if (!existing) throw new NotFoundError("Acesso não encontrado");
  const a = await prisma.clientAccess.update({
    where: { id },
    data: input as Prisma.ClientAccessUncheckedUpdateInput,
    include: includeClient,
  });
  return toAccessDTO(a);
}

export async function softDeleteAccess(id: string): Promise<void> {
  const existing = await getAccess(id);
  if (!existing) throw new NotFoundError("Acesso não encontrado");
  await prisma.clientAccess.update({
    where: { id },
    data: { deletedAt: new Date() },
  });
}

export async function getAccessStats(): Promise<AccessStats> {
  const space = await getActiveSpaceId();
  const rows = await prisma.clientAccess.groupBy({
    by: ["status"],
    where: { tenantId: TENANT_ID, space, deletedAt: null },
    _count: { _all: true },
  });
  const count = (s: string) =>
    rows.find((r) => r.status === s)?._count._all ?? 0;
  const active = count("ACTIVE");
  const pending = count("PENDING") + count("REQUESTED") + count("RECEIVED");
  const total = rows.reduce((sum, r) => sum + r._count._all, 0);
  return { total, active, pending };
}
