import { prisma } from "@backend/lib/prisma";

/**
 * Conta criada pelo cadastro público, ainda sem vínculo com tenant.
 * Não herda o tenant da agência. Conta legada sem rascunho continua no padrão.
 */
export async function signupSessionBlocksAgencyTenant(
  userId: string,
): Promise<boolean> {
  const draft = await prisma.saasSignupDraft.findUnique({
    where: { userId },
    select: {
      user: {
        select: {
          tenantMemberships: {
            where: { active: true, tenant: { active: true } },
            select: { id: true },
            take: 1,
          },
        },
      },
    },
  });
  if (!draft) return false;
  return draft.user.tenantMemberships.length === 0;
}
