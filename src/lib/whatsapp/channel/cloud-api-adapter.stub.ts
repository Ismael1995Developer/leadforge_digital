/**
 * Esqueleto do futuro adapter da WhatsApp Cloud API oficial (Meta). NÃO é
 * importado por `index.ts` nem usado por nenhuma rota — existe só pra
 * documentar o contrato de migração, "preparar sem ativar" (ver Fase 1 do
 * plano de evolução do LeadForge). Quando for implementado de verdade:
 *
 * 1. Preencher as env vars abaixo (token de longa duração e/ou credencial
 *    criptografada por conta, `WHATSAPP_CLOUD_API_TOKEN`/
 *    `WHATSAPP_CLOUD_API_PHONE_ID`/`WHATSAPP_CLOUD_API_VERIFY_TOKEN`).
 * 2. Implementar `verifyWebhookSignature` (a Meta assina o payload do webhook
 *    com HMAC-SHA256 usando o App Secret — comparação deve ser
 *    `crypto.timingSafeEqual`, nunca `===`).
 * 3. Implementar as 3 ações (`sendText`/`sendMedia`/`sendVoice`) chamando a
 *    Graph API (`POST /{phone-number-id}/messages`).
 * 4. Trocar `activeChannel` em `index.ts` — nenhuma rota que já usa
 *    `activeChannel` (nenhuma ainda, ver `baileys-adapter.ts`) precisaria mudar.
 *
 * A conexão atual por QR Code (Baileys) continua funcionando durante toda a
 * migração — trocar `activeChannel` é o único ponto de corte.
 */

import type {
  ChannelCapabilities,
  ChannelProvider,
  SendMediaInput,
  SendTextInput,
  SendVoiceInput,
} from "./types";
import type { WaMessage } from "../types";

const CAPABILITIES: ChannelCapabilities = {
  text: true,
  media: true,
  voice: true,
  location: true,
  templates: true,
};

function notImplemented(action: string): never {
  throw new Error(
    `Cloud API adapter (${action}) ainda não implementado — esqueleto preparatório, ver docstring deste arquivo.`,
  );
}

export const cloudApiChannelStub: ChannelProvider = {
  id: "whatsapp-cloud-api",
  capabilities: CAPABILITIES,

  async sendText(input: SendTextInput): Promise<WaMessage> {
    void input;
    return notImplemented("sendText");
  },

  async sendMedia(input: SendMediaInput): Promise<WaMessage> {
    void input;
    return notImplemented("sendMedia");
  },

  async sendVoice(input: SendVoiceInput): Promise<WaMessage> {
    void input;
    return notImplemented("sendVoice");
  },
};

/**
 * Validação de assinatura do webhook da Meta — placeholder. Implementação
 * real deve ler `x-hub-signature-256`, calcular HMAC-SHA256 do corpo cru com
 * o App Secret, e comparar com `crypto.timingSafeEqual` (nunca `===`, evita
 * timing attack).
 */
export function verifyCloudApiWebhookSignature(
  rawBody: string,
  signatureHeader: string | null,
): boolean {
  void rawBody;
  void signatureHeader;
  notImplemented("verifyCloudApiWebhookSignature");
}
