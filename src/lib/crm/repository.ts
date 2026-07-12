/**
 * Repositório do CRM — board por estágio, CRUD, soft delete e reordenação (DnD).
 * Escopado pelo espaço ativo.
 */

import { prisma } from "@/lib/prisma";
import type { Deal, Prisma } from "@prisma/client";
import { NotFoundError } from "@/lib/api";
import { getActiveSpaceId } from "@/lib/spaces/server";
import {
  DEAL_STAGES,
  type DealBoard,
  type DealDTO,
  type DealListFilters,
} from "./types";
import type { DealCreateInput, DealUpdateInput } from "./validation";

const TENANT_ID = "leadforge";

type DealWithClient = Deal & { client?: { companyName: string } | null };

function dec(d: Prisma.Decimal | null): number | null {
  return d == null ? null : Number(d);
}

export function toDealDTO(d: DealWithClient): DealDTO {
  return {
    ...d,
    estimatedValue: dec(d.estimatedValue),
    nextActionAt: d.nextActionAt ? d.nextActionAt.toISOString() : null,
    createdAt: d.createdAt.toISOString(),
    updatedAt: d.updatedAt.toISOString(),
    deletedAt: d.deletedAt ? d.deletedAt.toISOString() : null,
    clientName: d.client?.companyName ?? null,
  };
}

function toPrismaData(input: DealCreateInput | DealUpdateInput) {
  const { nextActionAt, ...rest } = input;
  return {
    ...rest,
    ...(nextActionAt !== undefined
      ? { nextActionAt: nextActionAt ? new Date(nextActionAt) : null }
      : {}),
  };
}

const includeClient = {
  client: { select: { companyName: true } },
} satisfies Prisma.DealInclude;

export async function getBoard(
  filters: DealListFilters = {},
): Promise<DealBoard> {
  const space = await getActiveSpaceId();
  const where: Prisma.DealWhereInput = {
    tenantId: TENANT_ID,
    space,
    deletedAt: null,
  };
  if (filters.clientId) where.clientId = filters.clientId;
  if (filters.q) {
    const q = filters.q.trim();
    where.OR = [
      { title: { contains: q, mode: "insensitive" } },
      { source: { contains: q, mode: "insensitive" } },
      { interest: { contains: q, mode: "insensitive" } },
    ];
  }

  const rows = await prisma.deal.findMany({
    where,
    orderBy: [{ position: "asc" }, { createdAt: "asc" }],
    include: includeClient,
  });

  const board = Object.fromEntries(
    DEAL_STAGES.map((s) => [s, [] as DealDTO[]]),
  ) as DealBoard;
  for (const row of rows) board[row.stage].push(toDealDTO(row));
  return board;
}

export async function getDeal(id: string): Promise<DealDTO | null> {
  const space = await getActiveSpaceId();
  const d = await prisma.deal.findFirst({
    where: { id, tenantId: TENANT_ID, space, deletedAt: null },
    include: includeClient,
  });
  return d ? toDealDTO(d) : null;
}

export async function createDeal(
  input: DealCreateInput,
  userId?: string,
): Promise<DealDTO> {
  const space = await getActiveSpaceId();
  const stage = input.stage ?? "NEW_LEAD";
  const count = await prisma.deal.count({
    where: { tenantId: TENANT_ID, space, stage, deletedAt: null },
  });
  const d = await prisma.deal.create({
    data: {
      ...(toPrismaData(input) as Prisma.DealUncheckedCreateInput),
      tenantId: TENANT_ID,
      space,
      stage,
      position: count,
      createdById: userId ?? null,
    },
    include: includeClient,
  });
  return toDealDTO(d);
}

export async function updateDeal(
  id: string,
  input: DealUpdateInput,
): Promise<DealDTO> {
  const existing = await getDeal(id);
  if (!existing) throw new NotFoundError("Negócio não encontrado");
  const d = await prisma.deal.update({
    where: { id },
    data: toPrismaData(input) as Prisma.DealUncheckedUpdateInput,
    include: includeClient,
  });
  return toDealDTO(d);
}

/** Move o negócio para `stage` no índice `position` e renumera a coluna. */
export async function moveDeal(
  id: string,
  stage: DealDTO["stage"],
  position: number,
): Promise<void> {
  const space = await getActiveSpaceId();
  const moved = await prisma.deal.findFirst({
    where: { id, tenantId: TENANT_ID, space, deletedAt: null },
  });
  if (!moved) throw new NotFoundError("Negócio não encontrado");

  const others = await prisma.deal.findMany({
    where: { tenantId: TENANT_ID, space, stage, deletedAt: null, NOT: { id } },
    orderBy: { position: "asc" },
    select: { id: true },
  });

  const ordered = others.map((o) => o.id);
  const idx = Math.min(Math.max(0, position), ordered.length);
  ordered.splice(idx, 0, id);

  await prisma.$transaction([
    prisma.deal.update({ where: { id }, data: { stage } }),
    ...ordered.map((dealId, i) =>
      prisma.deal.update({ where: { id: dealId }, data: { position: i } }),
    ),
  ]);
}

/**
 * Move o negócio para o estágio "Fechado" (WON) ao final da coluna, renumerando
 * as posições — mesmo cuidado do `moveDeal`, mas derivando o espaço do próprio
 * negócio (não do cookie da requisição), pra poder rodar também no aceite
 * público da proposta (sem sessão). No-op se já estiver em WON.
 */
export async function markDealWon(dealId: string): Promise<void> {
  const deal = await prisma.deal.findFirst({
    where: { id: dealId, deletedAt: null },
    select: { id: true, tenantId: true, space: true, stage: true },
  });
  if (!deal || deal.stage === "WON") return;

  const wonColumn = await prisma.deal.findMany({
    where: {
      tenantId: deal.tenantId,
      space: deal.space,
      stage: "WON",
      deletedAt: null,
      NOT: { id: dealId },
    },
    orderBy: { position: "asc" },
    select: { id: true },
  });

  const ordered = [...wonColumn.map((d) => d.id), dealId];
  await prisma.$transaction([
    prisma.deal.update({ where: { id: dealId }, data: { stage: "WON" } }),
    ...ordered.map((id, i) =>
      prisma.deal.update({ where: { id }, data: { position: i } }),
    ),
  ]);
}

export async function softDeleteDeal(id: string): Promise<void> {
  const existing = await getDeal(id);
  if (!existing) throw new NotFoundError("Negócio não encontrado");
  await prisma.deal.update({
    where: { id },
    data: { deletedAt: new Date() },
  });
}
