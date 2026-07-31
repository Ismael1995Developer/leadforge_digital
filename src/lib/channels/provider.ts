import type { ChannelProviderType } from "@prisma/client";
import type { WaMessage } from "@/lib/whatsapp/types";

export interface SendChannelTextInput {
  recipientId: string;
  text: string;
  quotedMessageId?: string;
}

/**
 * Fronteira entre o domínio de atendimento e cada fornecedor de canal.
 * Rotas e automações não devem chamar Baileys/Meta diretamente.
 */
export interface ChannelProvider {
  readonly provider: ChannelProviderType;
  readonly accountExternalId: string;

  sendText(input: SendChannelTextInput): Promise<WaMessage>;
}
