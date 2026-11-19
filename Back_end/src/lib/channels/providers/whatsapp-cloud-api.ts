import type {
  ChannelProvider,
  SendChannelTextInput,
} from "@backend/lib/channels/provider";
import { GatewayError } from "@backend/lib/whatsapp/gateway";
import type { WaMessage } from "@backend/lib/whatsapp/types";

interface CloudApiSendResponse {
  messages?: Array<{ id?: string }>;
  error?: { message?: string; code?: number };
}

/**
 * Adaptador preparado para a API oficial. O phone-number-id vem de
 * ChannelAccount.externalId; token e versão ficam apenas no secret store/.env.
 * Este código só é chamado após uma ação explícita de envio do usuário.
 */
export class WhatsAppCloudApiProvider implements ChannelProvider<WaMessage> {
  readonly provider = "WHATSAPP_CLOUD_API" as const;

  constructor(readonly accountExternalId: string) {}

  async sendText(input: SendChannelTextInput): Promise<WaMessage> {
    const token = process.env.WHATSAPP_CLOUD_ACCESS_TOKEN?.trim();
    const version = process.env.WHATSAPP_CLOUD_API_VERSION?.trim();
    const graphBase =
      process.env.WHATSAPP_CLOUD_GRAPH_URL?.trim().replace(/\/+$/, "") ||
      "https://graph.facebook.com";

    if (!token || !version) {
      throw new GatewayError(
        503,
        "WhatsApp Cloud API não configurada para esta instalação.",
        "WA_CLOUD_NOT_CONFIGURED",
        false,
      );
    }

    let response: Response;
    try {
      response = await fetch(
        `${graphBase}/${version}/${encodeURIComponent(this.accountExternalId)}/messages`,
        {
          method: "POST",
          headers: {
            authorization: `Bearer ${token}`,
            "content-type": "application/json",
          },
          body: JSON.stringify({
            messaging_product: "whatsapp",
            recipient_type: "individual",
            to: input.recipientId.replace(/\D/g, ""),
            type: "text",
            text: { preview_url: true, body: input.text },
            ...(input.quotedMessageId
              ? { context: { message_id: input.quotedMessageId } }
              : {}),
          }),
          cache: "no-store",
          // Feature-045.9: a Meta travada não prende o envio indefinidamente.
          signal: AbortSignal.timeout(15_000),
        },
      );
    } catch (err) {
      const name = err instanceof Error ? err.name : "";
      if (name === "TimeoutError" || name === "AbortError") {
        // Resultado desconhecido: a mensagem pode ter saído. Não repetir.
        throw new GatewayError(
          504,
          "A WhatsApp Cloud API demorou a responder. Confira a conversa antes de reenviar.",
          "WA_CLOUD_TIMEOUT",
          false,
        );
      }
      throw new GatewayError(
        502,
        "WhatsApp Cloud API indisponível.",
        "WA_CLOUD_UNAVAILABLE",
        true,
      );
    }

    const body = (await response
      .json()
      .catch(() => ({}))) as CloudApiSendResponse;
    if (!response.ok) {
      throw new GatewayError(
        response.status,
        body.error?.message || "Falha ao enviar pela WhatsApp Cloud API.",
        body.error?.code
          ? `WA_CLOUD_${body.error.code}`
          : "WA_CLOUD_SEND_FAILED",
        response.status >= 500,
      );
    }

    const now = Date.now();
    return {
      id: body.messages?.[0]?.id || `cloud-${now}`,
      chatId: input.recipientId,
      fromMe: true,
      timestamp: Math.floor(now / 1000),
      text: input.text,
      type: "text",
      ackStatus: 2,
      senderUserId: input.sender?.userId,
      senderName: input.sender?.userName,
      senderType: input.sender?.type,
      automationId: input.sender?.automationId,
    };
  }
}
