import { prisma } from "@backend/lib/prisma";
import { assertAgencyActor } from "@backend/lib/saas-signup/guard";
import { tenantScopeFor } from "./scope-store";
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
  // Rota liberada a tenant SaaS (I.3): o tenant do classificador, gravado
  // pelo guard da rota. Nunca o `tenantId` da sessão nem o padrão.
  const scope = tenantScopeFor(principal);
  if (scope) return scope.tenantId;
  await assertAgencyActor(principal);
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
