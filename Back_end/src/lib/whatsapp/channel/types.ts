/**
 * Contrato de canal de mensageria (provider-agnóstico). A implementação atual
 * é o gateway Baileys (`baileys-adapter.ts`, que só adapta as funções já
 * existentes de `../gateway.ts` — nenhuma rota muda de comportamento), mas o
 * contrato aqui não depende dele. Mesmo padrão de `Back_end/src/lib/pagamentos/`
 * (`PaymentGateway`/`mercadopago.ts`/`index.ts`).
 *
 * Fundação preparada nesta fase — nenhuma rota passa a usar isto ainda.
 */

import type { WaMessage } from "../types";

/** O que este canal sabe fazer — evita chamar uma ação que o provedor não suporta. */
export interface ChannelCapabilities {
  text: boolean;
  media: boolean;
  voice: boolean;
  location: boolean;
  /** Templates pré-aprovados (WhatsApp Cloud API) — Baileys não tem esse conceito. */
  templates: boolean;
}

/** Erro normalizado de canal — mesmo formato independente do provedor por trás. */
export class ChannelError extends Error {
  constructor(
    public status: number,
    message: string,
    public code?: string,
    public retryable?: boolean,
  ) {
    super(message);
    this.name = "ChannelError";
  }
}

export interface SendTextInput {
  account: string;
  jid: string;
  text: string;
  quotedId?: string;
}

export interface SendMediaInput {
  account: string;
  jid: string;
  buffer: Buffer;
  mimetype: string;
  fileName?: string;
  caption?: string;
  quotedId?: string;
}

export interface SendVoiceInput {
  account: string;
  jid: string;
  buffer: Buffer;
  quotedId?: string;
}

/** Contrato do canal. */
export interface ChannelProvider {
  readonly id: string;
  readonly capabilities: ChannelCapabilities;
  sendText(input: SendTextInput): Promise<WaMessage>;
  sendMedia(input: SendMediaInput): Promise<WaMessage>;
  sendVoice(input: SendVoiceInput): Promise<WaMessage>;
}
