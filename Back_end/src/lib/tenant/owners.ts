/**
 * Donos humanos ativos de um tenant (Feature-035). Extraído de
 * `observability/critical-alert.ts`, que fazia a mesma consulta em linha, para
 * o alerta técnico e as notificações de negócio do SaaS usarem a MESMA regra.
 *
 * Módulo leve de propósito (só Prisma): o alerta CRITICAL roda em qualquer
 * contexto e não pode puxar sessão nem cookies.
 */

import type { PrismaClient } from "@prisma/client";

export async function listActiveHumanTenantOwners(
  db: Pick<PrismaClient, "tenantMembership">,
  tenantId: string,
): Promise<string[]> {
  const rows = await db.tenantMembership.findMany({
    where: {
      tenantId,
      role: "owner",
      active: true,
      tenant: { active: true },
      user: { active: true, kind: "HUMAN" },
    },
    select: { userId: true },
  });
  return rows.map((row) => row.userId);
}
