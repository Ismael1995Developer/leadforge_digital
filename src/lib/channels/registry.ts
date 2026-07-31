import { prisma } from "@/lib/prisma";
import { getCurrentTenantId } from "@/lib/tenant/context";
import type { ChannelProvider } from "./provider";
import { WhatsAppCloudApiProvider } from "./providers/whatsapp-cloud-api";
import { WhatsAppGatewayProvider } from "./providers/whatsapp-gateway";

/**
 * Resolve o adaptador ativo do tenant/espaço. Durante o rollout, a ausência de
 * ChannelAccount mantém o gateway legado como fallback compatível.
 */
export async function getWhatsAppProvider(
  space: string,
  tenantId?: string,
): Promise<ChannelProvider> {
  const resolvedTenantId = tenantId ?? (await getCurrentTenantId());
  const account = await prisma.channelAccount.findFirst({
    where: {
      tenantId: resolvedTenantId,
      space,
      channel: "WHATSAPP",
      active: true,
    },
    orderBy: { createdAt: "asc" },
    select: { provider: true, externalId: true },
  });

  if (account?.provider === "WHATSAPP_CLOUD_API") {
    return new WhatsAppCloudApiProvider(account.externalId);
  }
  return new WhatsAppGatewayProvider(account?.externalId ?? space);
}
