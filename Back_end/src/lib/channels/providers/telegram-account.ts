/**
 * Envio de texto pela conta Telegram conectada no gateway. O tenant sai da
 * sessão do pedido (`getCurrentTenantId`), nunca do navegador.
 */

import type {
  ChannelProvider,
  SendChannelTextInput,
  SentChannelMessage,
} from "@backend/lib/channels/provider";
import { getCurrentTenantId } from "@backend/lib/tenant/context";
import { gwJson } from "@backend/lib/whatsapp/gateway";

export class TelegramAccountProvider implements ChannelProvider {
  readonly provider = "TELEGRAM_MTPROTO" as const;

  constructor(readonly accountExternalId: string) {}

  async sendText(input: SendChannelTextInput): Promise<SentChannelMessage> {
    const tenantId = await getCurrentTenantId();
    const result = await gwJson<{ message: { id: string; sentAt: number } }>(
      `/telegram/sessions/${encodeURIComponent(this.accountExternalId)}/send`,
      {
        method: "POST",
        body: JSON.stringify({
          tenantId,
          peerId: input.recipientId,
          text: input.text,
        }),
      },
    );
    return {
      id: result.message.id,
      chatId: input.recipientId,
      timestamp: result.message.sentAt,
      text: input.text,
    };
  }
}
