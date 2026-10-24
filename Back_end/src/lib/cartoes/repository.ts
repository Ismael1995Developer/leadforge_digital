/**
 * Repositório do módulo Cartões de Crédito — CRUD simples, escopado pelo
 * espaço ativo, soft delete. Reaproveitado pelas Assinaturas (Tool) via
 * `creditCardId` (ver lib/ferramentas/repository.ts).
 */

import { prisma } from "@backend/lib/prisma";
import type { CreditCard, Prisma } from "@prisma/client";
import { NotFoundError } from "@backend/lib/api";
import { getActiveSpaceId } from "@backend/lib/spaces/server";
import type { CreditCardDTO, CreditCardListFilters } from "./types";
import type {
  CreditCardCreateInput,
  CreditCardUpdateInput,
} from "./validation";

const TENANT_ID = "leadforge";

function toCreditCardDTO(c: CreditCard): CreditCardDTO {
  return {
    ...c,
    createdAt: c.createdAt.toISOString(),
    updatedAt: c.updatedAt.toISOString(),
    deletedAt: c.deletedAt ? c.deletedAt.toISOString() : null,
  };
}

export async function listCreditCards(
  filters: CreditCardListFilters = {},
): Promise<CreditCardDTO[]> {
  const space = await getActiveSpaceId();
  const where: Prisma.CreditCardWhereInput = {
    tenantId: TENANT_ID,
    space,
    deletedAt: null,
  };
  if (filters.activeOnly) where.active = true;
  const rows = await prisma.creditCard.findMany({
    where,
    orderBy: [{ active: "desc" }, { name: "asc" }],
  });
  return rows.map(toCreditCardDTO);
}

export async function getCreditCard(id: string): Promise<CreditCardDTO | null> {
  const space = await getActiveSpaceId();
  const c = await prisma.creditCard.findFirst({
    where: { id, tenantId: TENANT_ID, space, deletedAt: null },
  });
  return c ? toCreditCardDTO(c) : null;
}

export async function createCreditCard(
  input: CreditCardCreateInput,
  userId?: string,
): Promise<CreditCardDTO> {
  const space = await getActiveSpaceId();
  const c = await prisma.creditCard.create({
    data: { ...input, tenantId: TENANT_ID, space, createdById: userId ?? null },
  });
  return toCreditCardDTO(c);
}

export async function updateCreditCard(
  id: string,
  input: CreditCardUpdateInput,
): Promise<CreditCardDTO> {
  const existing = await getCreditCard(id);
  if (!existing) throw new NotFoundError("Cartão não encontrado");
  const c = await prisma.creditCard.update({ where: { id }, data: input });
  return toCreditCardDTO(c);
}

export async function softDeleteCreditCard(id: string): Promise<void> {
  const existing = await getCreditCard(id);
  if (!existing) throw new NotFoundError("Cartão não encontrado");
  await prisma.creditCard.update({
    where: { id },
    data: { deletedAt: new Date() },
  });
}
