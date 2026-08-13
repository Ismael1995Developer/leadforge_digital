import { describe, expect, it } from "vitest";
import type { WAMessage } from "@whiskeysockets/baileys";
import {
  extractContent,
  resolveReadReceiptKeys,
  senderFields,
} from "./session";
import type { WaMessage, WaMessageSender } from "./types";

function makeMessage(overrides: Partial<WaMessage> = {}): WaMessage {
  return {
    id: "msg-1",
    chatId: "5554999999999@s.whatsapp.net",
    fromMe: false,
    timestamp: 1000,
    text: "oi",
    type: "text",
    ...overrides,
  };
}

describe("resolveReadReceiptKeys", () => {
  const jid = "5554999999999@s.whatsapp.net";

  it("usa a key do cache bruto quando disponível (correta em grupos)", () => {
    const raw = {
      key: {
        remoteJid: jid,
        id: "msg-1",
        fromMe: false,
        participant: "555@s.whatsapp.net",
      },
    } as WAMessage;
    const rawMessages = new Map<string, WAMessage>([["msg-1", raw]]);

    const keys = resolveReadReceiptKeys(
      jid,
      [makeMessage({ id: "msg-1" })],
      rawMessages,
    );

    expect(keys).toEqual([raw.key]);
  });

  it("reconstrói uma chave mínima quando a mensagem não está mais em cache", () => {
    const keys = resolveReadReceiptKeys(
      jid,
      [makeMessage({ id: "msg-2" })],
      new Map(),
    );

    expect(keys).toEqual([{ remoteJid: jid, id: "msg-2", fromMe: false }]);
  });

  it("ignora mensagens nossas (fromMe) — só recibo de leitura pro que a gente recebeu", () => {
    const keys = resolveReadReceiptKeys(
      jid,
      [
        makeMessage({ id: "msg-1", fromMe: true }),
        makeMessage({ id: "msg-2", fromMe: false }),
      ],
      new Map(),
    );

    expect(keys).toEqual([{ remoteJid: jid, id: "msg-2", fromMe: false }]);
  });

  it("lista vazia quando não há mensagens recebidas", () => {
    expect(resolveReadReceiptKeys(jid, [], new Map())).toEqual([]);
    expect(
      resolveReadReceiptKeys(jid, [makeMessage({ fromMe: true })], new Map()),
    ).toEqual([]);
  });

  it("mistura cache-hit e cache-miss corretamente na mesma chamada", () => {
    const raw = {
      key: { remoteJid: jid, id: "msg-1", fromMe: false },
    } as WAMessage;
    const rawMessages = new Map<string, WAMessage>([["msg-1", raw]]);

    const keys = resolveReadReceiptKeys(
      jid,
      [makeMessage({ id: "msg-1" }), makeMessage({ id: "msg-2" })],
      rawMessages,
    );

    expect(keys).toEqual([
      raw.key,
      { remoteJid: jid, id: "msg-2", fromMe: false },
    ]);
  });
});

describe("extractContent — localização", () => {
  function makeLocationMessage(overrides: {
    degreesLatitude?: number | null;
    degreesLongitude?: number | null;
    name?: string | null;
    address?: string | null;
  }): WAMessage {
    return {
      message: {
        locationMessage: {
          degreesLatitude: overrides.degreesLatitude ?? null,
          degreesLongitude: overrides.degreesLongitude ?? null,
          name: overrides.name ?? null,
          address: overrides.address ?? null,
        },
      },
    } as unknown as WAMessage;
  }

  it("extrai latitude/longitude/nome/endereço de uma mensagem de localização", () => {
    const result = extractContent(
      makeLocationMessage({
        degreesLatitude: -23.55052,
        degreesLongitude: -46.633308,
        name: "Praça da Sé",
        address: "Praça da Sé - Sé, São Paulo - SP",
      }),
    );

    expect(result.type).toBe("location");
    expect(result.latitude).toBe(-23.55052);
    expect(result.longitude).toBe(-46.633308);
    expect(result.locationName).toBe("Praça da Sé");
    expect(result.locationAddress).toBe("Praça da Sé - Sé, São Paulo - SP");
  });

  it("nome/endereço ausentes viram undefined (não null) — mesmo padrão do restante do parser", () => {
    const result = extractContent(
      makeLocationMessage({ degreesLatitude: 1, degreesLongitude: 2 }),
    );

    expect(result.locationName).toBeUndefined();
    expect(result.locationAddress).toBeUndefined();
  });

  it("mensagem sem locationMessage não popula campos de geo", () => {
    const result = extractContent({
      message: { conversation: "oi" },
    } as unknown as WAMessage);

    expect(result.type).toBe("text");
    expect(result.latitude).toBeUndefined();
    expect(result.longitude).toBeUndefined();
  });
});

describe("extractContent — contato (vCard)", () => {
  function vcard(name: string, phone: string): string {
    return [
      "BEGIN:VCARD",
      "VERSION:3.0",
      `N:;${name};;;`,
      `FN:${name}`,
      `TEL;type=CELL;type=VOICE;waid=${phone.replace(/\D/g, "")}:${phone}`,
      "END:VCARD",
    ].join("\n");
  }

  it("extrai nome (displayName) e telefone (TEL do vCard) de um contactMessage", () => {
    const result = extractContent({
      message: {
        contactMessage: {
          displayName: "João Silva",
          vcard: vcard("João Silva", "+55 11 99999-9999"),
        },
      },
    } as unknown as WAMessage);

    expect(result.type).toBe("contact");
    expect(result.contactName).toBe("João Silva");
    expect(result.contactPhone).toBe("+55 11 99999-9999");
    expect(result.contactCount).toBeUndefined();
  });

  it("sem displayName, usa o FN do vCard como nome", () => {
    const result = extractContent({
      message: {
        contactMessage: {
          vcard: vcard("Maria Souza", "+55 21 98888-8888"),
        },
      },
    } as unknown as WAMessage);

    expect(result.contactName).toBe("Maria Souza");
    expect(result.contactPhone).toBe("+55 21 98888-8888");
  });

  it("contactsArrayMessage (vários contatos): usa o primeiro + a contagem total", () => {
    const result = extractContent({
      message: {
        contactsArrayMessage: {
          displayName: "2 contatos",
          contacts: [
            { displayName: "Ana", vcard: vcard("Ana", "+55 11 91111-1111") },
            {
              displayName: "Bruno",
              vcard: vcard("Bruno", "+55 11 92222-2222"),
            },
          ],
        },
      },
    } as unknown as WAMessage);

    expect(result.type).toBe("contact");
    expect(result.contactName).toBe("2 contatos");
    expect(result.contactPhone).toBe("+55 11 91111-1111");
    expect(result.contactCount).toBe(2);
  });

  it("vCard sem FN/TEL não quebra — campos ficam undefined", () => {
    const result = extractContent({
      message: {
        contactMessage: { vcard: "BEGIN:VCARD\nVERSION:3.0\nEND:VCARD" },
      },
    } as unknown as WAMessage);

    expect(result.type).toBe("contact");
    expect(result.contactName).toBeUndefined();
    expect(result.contactPhone).toBeUndefined();
  });
});

describe("senderFields", () => {
  it("mensagem de atendente humano carrega userId/userName/type", () => {
    const sender: WaMessageSender = {
      userId: "user-1",
      userName: "Ismael",
      type: "agent",
    };
    expect(senderFields(sender)).toEqual({
      senderUserId: "user-1",
      senderName: "Ismael",
      senderType: "agent",
      automationId: undefined,
    });
  });

  it("mensagem de fluxo automático carrega automationId, sem userId/userName", () => {
    const sender: WaMessageSender = { type: "flow", automationId: "flow-1" };
    expect(senderFields(sender)).toEqual({
      senderUserId: undefined,
      senderName: undefined,
      senderType: "flow",
      automationId: "flow-1",
    });
  });

  it("sem sender (chamador antigo), os 4 campos ficam undefined — nunca lança", () => {
    expect(senderFields(undefined)).toEqual({
      senderUserId: undefined,
      senderName: undefined,
      senderType: undefined,
      automationId: undefined,
    });
  });
});
