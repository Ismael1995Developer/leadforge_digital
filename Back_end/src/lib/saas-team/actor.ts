/** Papel do usuário na equipe do tenant, lido no banco (nunca do JWT). */

import { prisma } from "@backend/lib/prisma";
import { parseTeamRole, type TeamRole } from "./roles";

export async function getTeamRole(
  userId: string,
  tenantId: string,
): Promise<TeamRole | null> {
  const m = await prisma.tenantMembership.findFirst({
    where: {
      userId,
      tenantId,
      active: true,
      tenant: { active: true },
      user: { active: true },
    },
    select: { role: true },
  });
  return m ? parseTeamRole(m.role) : null;
}
