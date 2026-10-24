/**
 * Repositório do módulo Ferramentas/Assinaturas — CRUD + custo mensal total.
 * Escopado pelo espaço ativo; soft delete.
 */

import { prisma } from "@backend/lib/prisma";
import type { Tool, Prisma } from "@prisma/client";
import { NotFoundError } from "@backend/lib/api";
import { getActiveSpaceId } from "@backend/lib/spaces/server";
import { createInvoice } from "@backend/lib/financeiro/repository";
import type { ToolDTO, ToolListFilters, ToolStats } from "./types";
import type { ToolCreateInput, ToolUpdateInput } from "./validation";
import { startOfDay } from "@backend/lib/shared/dates";
import { isBoltenRepasseToolName } from "@backend/lib/external-addons/bolten-repasse";

const TENANT_ID = "leadforge";

type ToolWithClient = Tool & {
  client?: { companyName: string } | null;
  creditCard?: { name: string } | null;
};

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

/** Próxima data (YYYY-MM-DD) com esse dia do mês a partir de hoje (clampa no
 *  último dia do mês; sem `dueDay`, usa dia 5 como default). */
function nextOccurrence(dueDay: number | null): string {
  const day = dueDay ?? 5;
  const today = startOfDay();

  const build = (year: number, month: number) => {
    const lastDay = new Date(year, month + 1, 0).getDate();
    return new Date(year, month, Math.min(day, lastDay));
  };

  let candidate = build(today.getFullYear(), today.getMonth());
  if (candidate < today) {
    candidate = build(today.getFullYear(), today.getMonth() + 1);
  }
  return `${candidate.getFullYear()}-${pad2(candidate.getMonth() + 1)}-${pad2(candidate.getDate())}`;
}

/**
 * Sincroniza a ferramenta ativa (ciclo mensal) como despesa recorrente no
 * Financeiro. Idempotente (não duplica se já existe um Invoice com esse
 * `toolId`). Ferramentas anuais não sincronizam automaticamente — não há
 * mês de vencimento anual armazenado no schema hoje.
 */
async function syncToolInvoice(tool: ToolDTO, userId?: string): Promise<void> {
  if (!tool.active || tool.cycle !== "MONTHLY") return;
  // "Repasse Bolten" (4D.2): a conta real é lançada por competência pela
  // apuração, não como série recorrente (que entraria no custo/hora).
  if (isBoltenRepasseToolName(tool.name)) return;
  const existing = await prisma.invoice.findFirst({
    where: { toolId: tool.id, deletedAt: null },
    select: { id: true },
  });
  if (existing) return;
  await createInvoice(
    {
      type: "PAYABLE",
      description: tool.name,
      amount: tool.cost,
      dueDate: nextOccurrence(tool.dueDay),
      clientId: tool.clientId ?? undefined,
      recurring: true,
      category: tool.category ?? undefined,
      toolId: tool.id,
    },
    userId,
  );
}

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
    creditCardName: t.creditCard?.name ?? null,
  };
}

const includeClient = {
  client: { select: { companyName: true } },
  creditCard: { select: { name: true } },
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
  const dto = toToolDTO(t);
  await syncToolInvoice(dto, userId);
  return dto;
}

export async function updateTool(
  id: string,
  input: ToolUpdateInput,
  userId?: string,
): Promise<ToolDTO> {
  const existing = await getTool(id);
  if (!existing) throw new NotFoundError("Ferramenta não encontrada");
  const t = await prisma.tool.update({
    where: { id },
    data: input as Prisma.ToolUncheckedUpdateInput,
    include: includeClient,
  });
  const dto = toToolDTO(t);
  await syncToolInvoice(dto, userId);
  return dto;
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
