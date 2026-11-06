import { ForbiddenError } from "@backend/lib/api-errors";
import { prisma } from "@backend/lib/prisma";
import { signupSessionBlocksAgencyTenant } from "@backend/lib/saas-signup/isolation";
import type { ChannelProviderType } from "@prisma/client";

// O valor mora em `./default` (arquivo-folha, sem Prisma nem NextAuth) e é
// reexportado aqui para não mudar nenhum import existente.
export { getDefaultTenantId } from "./default";
import { getDefaultTenantId } from "./default";

export async function getCurrentTenantId(): Promise<string> {
  // Import tardio: utilitários de sync/teste podem usar o tenant padrão sem
  // inicializar NextAuth (que depende do runtime completo do Next.js).
  // Sessão OU chave de API de agente — chave sempre traz o tenant DELA, então
  // uma chamada por chave nunca chega ao padrão abaixo.
  const { getRequestPrincipal } = await import(
    "@backend/lib/auth/request-principal"
  );
  const principal = await getRequestPrincipal();
  const sessionUserId = principal?.via === "session" ? principal.id : undefined;
  if (sessionUserId && (await signupSessionBlocksAgencyTenant(sessionUserId))) {
    throw new ForbiddenError("Esta conta não acessa os módulos da agência.");
  }
  if (principal?.tenantId) return principal.tenantId;

  const userId = principal?.via === "session" ? principal.id : undefined;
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
