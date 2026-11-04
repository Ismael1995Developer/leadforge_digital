import type {
  ChannelAccount,
  ChannelProviderType,
  ChannelType,
} from "@prisma/client";
import { prisma } from "@backend/lib/prisma";
import { ServiceUnavailableError } from "@backend/lib/api-errors";
import { getCurrentTenantId } from "@backend/lib/tenant/context";
import type { WaMessage } from "@backend/lib/whatsapp/types";
import type { ChannelProvider } from "./provider";
import { TelegramAccountProvider } from "./providers/telegram-account";
import { WhatsAppCloudApiProvider } from "./providers/whatsapp-cloud-api";
import { WhatsAppGatewayProvider } from "./providers/whatsapp-gateway";

/**
 * Resolve o adaptador ativo do tenant/espaço. Durante o rollout, a ausência de
 * ChannelAccount mantém o gateway legado como fallback compatível.
 */
export async function getWhatsAppProvider(
  space: string,
  tenantId?: string,
): Promise<ChannelProvider<WaMessage>> {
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

/** Canal a que cada provedor pertence. `Record` completo: um provedor novo no
 *  enum sem entrada aqui quebra o typecheck, não a produção. */
const CHANNEL_OF_PROVIDER: Record<ChannelProviderType, ChannelType> = {
  WHATSAPP_GATEWAY: "WHATSAPP",
  WHATSAPP_CLOUD_API: "WHATSAPP",
  TELEGRAM_BOT_API: "TELEGRAM",
  TELEGRAM_MTPROTO: "TELEGRAM",
};

/** Os campos da conta que decidem o adaptador. */
export type ProviderAccount = Pick<
  ChannelAccount,
  "channel" | "provider" | "externalId" | "active"
>;

/**
 * Adaptador de uma conta JÁ CARREGADA pelo chamador — com o filtro de tenant
 * e espaço dele (a conta de uma conversa, por exemplo). Não consulta o banco
 * nem resolve tenant: escolher a conta certa é responsabilidade de quem chama,
 * e nada aqui a deduz de um `space` solto.
 *
 * Recusa (503) conta desativada e conta cujo provedor não pertence ao canal
 * declarado — uma conversa de um canal nunca sai pelo transporte de outro.
 * O bot de avisos (`TELEGRAM_BOT_API`) não envia atendimento. A conta via QR
 * (`TELEGRAM_MTPROTO`) envia pelo gateway.
 */
export function getProviderForAccount(
  account: ProviderAccount,
): ChannelProvider {
  if (!account.active) {
    throw new ServiceUnavailableError("Canal de atendimento desativado.");
  }
  if (CHANNEL_OF_PROVIDER[account.provider] !== account.channel) {
    throw new ServiceUnavailableError(
      "Conta de canal inconsistente: o provedor não pertence ao canal.",
    );
  }
  switch (account.provider) {
    case "WHATSAPP_GATEWAY":
      return new WhatsAppGatewayProvider(account.externalId);
    case "WHATSAPP_CLOUD_API":
      return new WhatsAppCloudApiProvider(account.externalId);
    case "TELEGRAM_BOT_API":
      throw new ServiceUnavailableError(
        "Envio pelo bot de avisos não faz atendimento.",
      );
    case "TELEGRAM_MTPROTO":
      return new TelegramAccountProvider(account.externalId);
    default: {
      const unknown: never = account.provider;
      throw new ServiceUnavailableError(
        `Provedor de canal desconhecido: ${String(unknown)}`,
      );
    }
  }
}
