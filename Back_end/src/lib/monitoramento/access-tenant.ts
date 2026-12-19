/**
 * Feature-076.8 — em que tenant o monitor de acessos mostra uma tentativa de
 * uma conta CONHECIDA (falha de login com senha ou recusa do login social).
 *
 * Antes, toda falha sem tenant ativo caía no tenant padrão (o da agência):
 * a senha errada de um cliente de cadastro SaaS ainda sem escritório, ou de
 * um cliente com o escritório desativado, aparecia com o e-mail no monitor da
 * equipe interna. Agora:
 *
 * - com vínculo ATIVO a um escritório (o escritório ativo primeiro; se só
 *   houver escritório desativado, ele): o próprio escritório;
 * - vínculo desativado (pessoa removida do escritório) não conta (076.9): o
 *   escritório antigo não vê o e-mail e o IP de quem já saiu;
 * - conta de cadastro SaaS sem escritório: nenhum (`null`, não grava; é a
 *   mesma regra do login com sucesso, `signupSessionBlocksAgencyTenant`);
 * - conta antiga sem vínculo ativo e sem cadastro SaaS: o tenant padrão, a
 *   regra de sempre do login (equipe da instalação).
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
        where: { active: true },
        orderBy: { createdAt: "asc" },
        select: { tenantId: true, tenant: { select: { active: true } } },
      },
      signupDraft: { select: { userId: true } },
    },
  });
  if (!user) return null;
  // Escritório ativo primeiro; senão, o escritório desativado da pessoa.
  const own =
    user.tenantMemberships.find((m) => m.tenant.active) ??
    user.tenantMemberships[0];
  if (own) return own.tenantId;
  if (user.signupDraft) return null;
  return getDefaultTenantId();
}
