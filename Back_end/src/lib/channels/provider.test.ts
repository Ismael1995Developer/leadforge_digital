/**
 * Contrato neutro de canal × tipos do WhatsApp — verificação de TIPO (o
 * `tsc` do typecheck é quem reprova; em runtime estes testes só confirmam a
 * forma). Se o WhatsApp e o núcleo divergirem, quebra aqui, não em produção:
 *
 * - `WaMessage` continua satisfazendo `SentChannelMessage` sem conversão (o
 *   adaptador do gateway devolve a mensagem dele tal como chega);
 * - `WaMessageSenderType` e `ChannelSenderType` são o MESMO conjunto — a
 *   autoria gravada em `WaMessage.senderType` e em `Message.senderType` fala a
 *   mesma língua.
 */

import { describe, expect, expectTypeOf, it } from "vitest";
import type {
  WaMessage,
  WaMessageSenderType,
} from "@backend/lib/whatsapp/types";
import type {
  ChannelProvider,
  ChannelSenderType,
  SentChannelMessage,
} from "./provider";
import { WhatsAppCloudApiProvider } from "./providers/whatsapp-cloud-api";
import { WhatsAppGatewayProvider } from "./providers/whatsapp-gateway";

describe("contrato neutro de canal", () => {
  it("WaMessage satisfaz SentChannelMessage sem conversão", () => {
    expectTypeOf<WaMessage>().toExtend<SentChannelMessage>();
    const wa: WaMessage = {
      id: "m1",
      chatId: "c1",
      fromMe: true,
      timestamp: 1,
      text: "oi",
      type: "text",
    };
    const sent: SentChannelMessage = wa;
    expect(sent.id).toBe("m1");
  });

  it("autoria do WhatsApp e do núcleo são o mesmo conjunto", () => {
    expectTypeOf<WaMessageSenderType>().toEqualTypeOf<ChannelSenderType>();
  });

  it("os adaptadores do WhatsApp continuam devolvendo WaMessage", () => {
    expectTypeOf<WhatsAppGatewayProvider>().toExtend<
      ChannelProvider<WaMessage>
    >();
    expectTypeOf<WhatsAppCloudApiProvider>().toExtend<
      ChannelProvider<WaMessage>
    >();
    // E cabem onde só o núcleo é conhecido.
    expectTypeOf<WhatsAppGatewayProvider>().toExtend<ChannelProvider>();
    expectTypeOf<
      ReturnType<WhatsAppGatewayProvider["sendText"]>
    >().toEqualTypeOf<Promise<WaMessage>>();
  });

  it("o núcleo não expõe tipo do WhatsApp no retorno padrão", () => {
    expectTypeOf<ReturnType<ChannelProvider["sendText"]>>().toEqualTypeOf<
      Promise<SentChannelMessage>
    >();
  });
});
