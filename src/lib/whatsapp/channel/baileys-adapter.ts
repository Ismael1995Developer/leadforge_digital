/**
 * Adapta o gateway Baileys já existente (`../gateway.ts`) ao contrato
 * `ChannelProvider`. Não duplica lógica nem muda o comportamento das rotas
 * atuais — só embrulha `gwJson`/`gwSendMedia`/`gwSendVoice`.
 */

import { GatewayError, gwJson, gwSendMedia, gwSendVoice } from "../gateway";
import type { WaMessage } from "../types";
import { ChannelError } from "./types";
import type {
  ChannelCapabilities,
  ChannelProvider,
  SendMediaInput,
  SendTextInput,
  SendVoiceInput,
} from "./types";

const CAPABILITIES: ChannelCapabilities = {
  text: true,
  media: true,
  voice: true,
  // Recepção de localização já existe (ver session.ts do gateway); envio não
  // foi implementado nesta fase — combinado, fica pra depois.
  location: false,
  templates: false,
};

function toChannelError(error: unknown): ChannelError {
  if (error instanceof GatewayError) {
    return new ChannelError(
      error.status,
      error.message,
      error.code,
      error.retryable,
    );
  }
  return new ChannelError(502, "Falha no canal de mensageria.");
}

export const baileysChannel: ChannelProvider = {
  id: "baileys",
  capabilities: CAPABILITIES,

  async sendText({
    account,
    jid,
    text,
    quotedId,
  }: SendTextInput): Promise<WaMessage> {
    try {
      const data = await gwJson<{ message: WaMessage }>(
        `/sessions/${account}/send`,
        { method: "POST", body: JSON.stringify({ jid, text, quotedId }) },
      );
      return data.message;
    } catch (error) {
      throw toChannelError(error);
    }
  },

  async sendMedia({
    account,
    jid,
    buffer,
    mimetype,
    fileName,
    caption,
    quotedId,
  }: SendMediaInput): Promise<WaMessage> {
    try {
      const data = await gwSendMedia(account, buffer, {
        jid,
        mimetype,
        fileName,
        caption,
        quotedId,
      });
      return data.message;
    } catch (error) {
      throw toChannelError(error);
    }
  },

  async sendVoice({
    account,
    jid,
    buffer,
    quotedId,
  }: SendVoiceInput): Promise<WaMessage> {
    try {
      const data = await gwSendVoice(account, buffer, jid, quotedId);
      return data.message;
    } catch (error) {
      throw toChannelError(error);
    }
  },
};
