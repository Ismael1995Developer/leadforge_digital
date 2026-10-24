/**
 * Contrato de entrada × WhatsApp — verificação de TIPO (quem reprova é o
 * `tsc` do typecheck). `Message.type` guarda o tipo de qualquer canal: o
 * vocabulário neutro e o do WhatsApp têm de ser o mesmo conjunto, ou uma
 * mensagem de um canal aparece como "desconhecida" na tela do outro.
 */

import { describe, expectTypeOf, it } from "vitest";
import type { WaMessageType } from "@backend/lib/whatsapp/types";
import type { ChannelMessageType } from "./inbound";

describe("contrato de entrada", () => {
  it("ChannelMessageType e WaMessageType são o mesmo conjunto", () => {
    expectTypeOf<ChannelMessageType>().toEqualTypeOf<WaMessageType>();
  });
});
