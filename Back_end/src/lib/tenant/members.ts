/**
 * Pertencer ao tenant — Feature-017.3/017.4.
 *
 * Quem vira responsável por um registro (negócio, tarefa) precisa ter vínculo
 * ATIVO com o tenant do registro e conta ativa. Regra única para os núcleos de
 * negócio e de tarefa: sem ela, um id de usuário de outra organização passaria.
 */

import type { Prisma } from "@prisma/client";
import { BadRequestError } from "@backend/lib/api-errors";
import { prisma } from "@backend/lib/prisma";

type Db = Prisma.TransactionClient | typeof prisma;

export async function isActiveTenantMember(
  db: Db,
  tenantId: string,
  userId: string,
): Promise<boolean> {
  const found = await db.tenantMembership.findFirst({
    where: { tenantId, userId, active: true, user: { active: true } },
    select: { id: true },
  });
  return Boolean(found);
}

/** `null`/ausente passa (desvincula). Outro tenant → 400 genérico. */
export async function assertActiveTenantMember(
  db: Db,
  tenantId: string,
  userId: string | null | undefined,
  campo = "Responsável",
): Promise<void> {
  if (!userId) return;
  if (!(await isActiveTenantMember(db, tenantId, userId))) {
    throw new BadRequestError(`${campo} inválido.`);
  }
}
