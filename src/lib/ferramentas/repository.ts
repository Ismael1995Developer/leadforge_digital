/**
 * Repositório do módulo Ferramentas/Assinaturas — CRUD + custo mensal total.
 * Escopado pelo espaço ativo; soft delete.
 */

import { prisma } from "@/lib/prisma";
import type { Tool, Prisma } from "@prisma/client";
import { NotFoundError } from "@/lib/api";
import { getActiveSpaceId } from "@/lib/spaces/server";
import type { ToolDTO, ToolListFilters, ToolStats } from "./types";
import type { ToolCreateInput, ToolUpdateInput } from "./validation";

const TENANT_ID = "leadforge";

type ToolWithClient = Tool & { client?: { companyName: string } | null };

/** Custo normalizado para o mês. */
function monthly(cost: number, cycle: Tool["cycle"]): number {
  return cycle === "YEARLY" ? cost / 12 : cost;
}

export function toToolDTO(t: ToolWithClient): ToolDTO {
  const cost = Number(t.cost);
  return {
    ...t,
    cost,
    monthlyCost: monthly(cost, t.cycle),
    createdAt: t.createdAt.toISOString(),
    updatedAt: t.updatedAt.toISOString(),
    deletedAt: t.deletedAt ? t.deletedAt.toISOString() : null,
    clientName: t.client?.companyName ?? null,
  };
}

const includeClient = {
  client: { select: { companyName: true } },
} satisfies Prisma.ToolInclude;

export async function listTools(
  filters: ToolListFilters = {},
): Promise<ToolDTO[]> {
  const space = await getActiveSpaceId();
  const where: Prisma.ToolWhereInput = {
    tenantId: TENANT_ID,
    space,
    deletedAt: null,
  };
  if (filters.activeOnly) where.active = true;
  if (filters.category) where.category = filters.category;
  if (filters.q) {
    where.name = { contains: filters.q.trim(), mode: "insensitive" };
  }
  const rows = await prisma.tool.findMany({
    where,
    orderBy: [{ active: "desc" }, { name: "asc" }],
    include: includeClient,
  });
  return rows.map(toToolDTO);
}

export async function getTool(id: string): Promise<ToolDTO | null> {
  const space = await getActiveSpaceId();
  const t = await prisma.tool.findFirst({
    where: { id, tenantId: TENANT_ID, space, deletedAt: null },
    include: includeClient,
  });
  return t ? toToolDTO(t) : null;
}

export async function createTool(
  input: ToolCreateInput,
  userId?: string,
): Promise<ToolDTO> {
  const space = await getActiveSpaceId();
  const t = await prisma.tool.create({
    data: {
      ...(input as Prisma.ToolUncheckedCreateInput),
      tenantId: TENANT_ID,
      space,
      createdById: userId ?? null,
    },
    include: includeClient,
  });
  return toToolDTO(t);
}

export async function updateTool(
  id: string,
  input: ToolUpdateInput,
): Promise<ToolDTO> {
  const existing = await getTool(id);
  if (!existing) throw new NotFoundError("Ferramenta não encontrada");
  const t = await prisma.tool.update({
    where: { id },
    data: input as Prisma.ToolUncheckedUpdateInput,
    include: includeClient,
  });
  return toToolDTO(t);
}

export async function softDeleteTool(id: string): Promise<void> {
  const existing = await getTool(id);
  if (!existing) throw new NotFoundError("Ferramenta não encontrada");
  await prisma.tool.update({
    where: { id },
    data: { deletedAt: new Date() },
  });
}

export async function getToolStats(): Promise<ToolStats> {
  const space = await getActiveSpaceId();
  const rows = await prisma.tool.findMany({
    where: { tenantId: TENANT_ID, space, deletedAt: null, active: true },
    select: { cost: true, cycle: true },
  });
  const monthlyTotal = rows.reduce(
    (sum, r) => sum + monthly(Number(r.cost), r.cycle),
    0,
  );
  return {
    monthlyTotal,
    yearlyTotal: monthlyTotal * 12,
    count: rows.length,
  };
}
