/**
 * Assentos ocupados de um tenant (métrica `users`, D35) — Feature-017.3d.
 *
 * Vínculos ativos de pessoas humanas ativas, sem Master. Convite não existe
 * neste ciclo (D39). Contado no servidor, dentro da transação de quem cria.
 */

import type { Prisma } from "@prisma/client";
import { prisma } from "@backend/lib/prisma";
import { countSeats } from "@backend/lib/saas-entitlements/quota";

type Db = Prisma.TransactionClient | typeof prisma;

export async function countTenantSeats(
  db: Db,
  tenantId: string,
  now: Date = new Date(),
): Promise<number> {
  const members = await db.tenantMembership.findMany({
    where: { tenantId, active: true },
    select: {
      user: { select: { kind: true, active: true, isMasterAdmin: true } },
    },
  });
  return countSeats(
    members.map((m) => ({
      kind: m.user.kind,
      active: m.user.active,
      isMaster: m.user.isMasterAdmin,
    })),
    [],
    now,
  );
}
