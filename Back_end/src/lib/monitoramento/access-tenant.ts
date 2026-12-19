/**
 * Feature-076.8 — em que tenant o monitor de acessos mostra uma tentativa de
 * uma conta CONHECIDA (falha de login com senha ou recusa do login social).
 *
 * Antes, toda falha sem tenant ativo caía no tenant padrão (o da agência):
 * a senha errada de um cliente de cadastro SaaS ainda sem escritório, ou de
 * um cliente com o escritório desativado, aparecia com o e-mail no monitor da
 * equipe interna. Agora:
 *
 * - com vínculo a um escritório (ativo ou não): o próprio escritório;
 * - conta de cadastro SaaS sem escritório: nenhum (`null`, não grava; é a
 *   mesma regra do login com sucesso, `signupSessionBlocksAgencyTenant`);
 * - conta antiga sem vínculo e sem cadastro SaaS: o tenant padrão, a regra de
 *   sempre do login (equipe da instalação).
 *
 * E-mail que não existe não passa por aqui: sem conta, não há a quem
 * atribuir, e a tentativa continua no tenant padrão (sinal de força bruta).
 */
import { prisma } from "@backend/lib/prisma";
import { getDefaultTenantId } from "@backend/lib/tenant/default";

type Db = Pick<typeof prisma, "user">;

export async function accessTenantForUser(
  userId: string,
  db: Db = prisma,
): Promise<string | null> {
  const user = await db.user.findUnique({
    where: { id: userId },
    select: {
      tenantMemberships: {
        // Vínculo ativo em tenant ativo primeiro; senão, o mais antigo.
        orderBy: [{ active: "desc" }, { createdAt: "asc" }],
        select: {
          tenantId: true,
          active: true,
          tenant: { select: { active: true } },
        },
      },
      signupDraft: { select: { userId: true } },
    },
  });
  if (!user) return null;
  const live = user.tenantMemberships.find((m) => m.active && m.tenant.active);
  const any = live ?? user.tenantMemberships[0];
  if (any) return any.tenantId;
  if (user.signupDraft) return null;
  return getDefaultTenantId();
}
