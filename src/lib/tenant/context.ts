import { prisma } from "@/lib/prisma";
import type { ChannelProviderType } from "@prisma/client";

// O valor mora em `./default` (arquivo-folha, sem Prisma nem NextAuth) e é
// reexportado aqui para não mudar nenhum import existente.
export { getDefaultTenantId } from "./default";
import { getDefaultTenantId } from "./default";

export async function getCurrentTenantId(): Promise<string> {
  // Import tardio: utilitários de sync/teste podem usar o tenant padrão sem
  // inicializar NextAuth (que depende do runtime completo do Next.js).
  const { auth } = await import("@/auth");
  const session = await auth();
  const sessionTenant = (
    session?.user as { id?: string; tenantId?: string } | undefined
  )?.tenantId;
  if (sessionTenant) return sessionTenant;

  const userId = (session?.user as { id?: string } | undefined)?.id;
  if (userId) {
    const membership = await prisma.tenantMembership.findFirst({
      where: { userId, active: true, tenant: { active: true } },
      orderBy: { createdAt: "asc" },
      select: { tenantId: true },
    });
    if (membership) return membership.tenantId;
  }
  return getDefaultTenantId();
}

/**
 * Webhooks do gateway não têm sessão de usuário. A conta de canal é a
 * autoridade para descobrir o tenant; o fallback só existe durante o rollout
 * da migration/backfill legado.
 */
export async function resolveTenantIdForChannelAccount(
  externalId: string,
  provider: ChannelProviderType = "WHATSAPP_GATEWAY",
): Promise<string> {
  const account = await prisma.channelAccount.findUnique({
    where: { provider_externalId: { provider, externalId } },
    select: { tenantId: true },
  });
  return account?.tenantId ?? getDefaultTenantId();
}
