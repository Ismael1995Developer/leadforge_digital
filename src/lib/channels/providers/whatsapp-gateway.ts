import type {
  ChannelProvider,
  SendChannelTextInput,
} from "@/lib/channels/provider";
import { gwJson } from "@/lib/whatsapp/gateway";
import type { WaMessage } from "@/lib/whatsapp/types";

/**
 * Adaptador do gateway atual (Baileys/QR). `sender` é a única extensão
 * aditiva ao contrato REST — o gateway ignora o campo se não o reconhecer.
 */
export class WhatsAppGatewayProvider implements ChannelProvider {
  readonly provider = "WHATSAPP_GATEWAY" as const;

  constructor(readonly accountExternalId: string) {}

  async sendText(input: SendChannelTextInput): Promise<WaMessage> {
    const result = await gwJson<{ message: WaMessage }>(
      `/sessions/${this.accountExternalId}/send`,
      {
        method: "POST",
        body: JSON.stringify({
          jid: input.recipientId,
          text: input.text,
          quotedId: input.quotedMessageId,
          sender: input.sender,
          clientId: input.clientMessageId,
        }),
      },
    );
    return result.message;
  }
}
