/**
 * Confirmação de tenant no banco — a regra que vale para qualquer módulo que
 * lide com dinheiro ou dado confidencial.
 *
 * Nasceu dentro do Financeiro (`financeiro/tenant.ts`) e saiu daqui quando o
 * Precifica precisou da MESMA garantia. Dois módulos com a própria cópia da
 * regra é como as duas versões divergem em silêncio — e numa checagem de
 * autorização, divergir significa um dos dois ficar mais frouxo sem ninguém
 * perceber.
 *
 * Recusa quando o tenant não existe, está inativo, ou a pessoa não tem vínculo
 * ativo nele. Master passa por qualquer tenant, mas só no alvo que escolheu
 * explicitamente — quem resolve esse alvo é `getAdminAccess`, e o cookie
 * escolhe destino, nunca concede privilégio.
 */

import { ForbiddenError } from "@backend/lib/api";
import { prisma } from "@backend/lib/prisma";

/** O mínimo que a verificação precisa saber de quem está pedindo. */
export interface TenantClaim {
  user: { id: string };
  tenantId: string;
  master: boolean;
}

/** Devolve o tenant confirmado, ou lança. Nunca devolve um padrão. */
export async function assertTenantMembership(
  access: TenantClaim,
): Promise<string> {
  const tenant = await prisma.tenant.findFirst({
    where: { id: access.tenantId, active: true },
    select: { id: true },
  });
  if (!tenant) {
    throw new ForbiddenError("Tenant não encontrado ou inativo.");
  }

  if (access.master) return tenant.id;

  const vinculo = await prisma.tenantMembership.findFirst({
    where: { tenantId: tenant.id, userId: access.user.id, active: true },
    select: { id: true },
  });
  if (!vinculo) {
    throw new ForbiddenError("Sem vínculo ativo com este tenant.");
  }
  return tenant.id;
}
