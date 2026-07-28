import { describe, expect, it } from "vitest";
import type { WAMessage } from "@whiskeysockets/baileys";
import { resolveReadReceiptKeys } from "./session";
import type { WaMessage } from "./types";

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
    const raw = { key: { remoteJid: jid, id: "msg-1", fromMe: false, participant: "555@s.whatsapp.net" } } as WAMessage;
    const rawMessages = new Map<string, WAMessage>([["msg-1", raw]]);

    const keys = resolveReadReceiptKeys(jid, [makeMessage({ id: "msg-1" })], rawMessages);

    expect(keys).toEqual([raw.key]);
  });

  it("reconstrói uma chave mínima quando a mensagem não está mais em cache", () => {
    const keys = resolveReadReceiptKeys(jid, [makeMessage({ id: "msg-2" })], new Map());

    expect(keys).toEqual([{ remoteJid: jid, id: "msg-2", fromMe: false }]);
  });

  it("ignora mensagens nossas (fromMe) — só recibo de leitura pro que a gente recebeu", () => {
    const keys = resolveReadReceiptKeys(
      jid,
      [makeMessage({ id: "msg-1", fromMe: true }), makeMessage({ id: "msg-2", fromMe: false })],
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
    const raw = { key: { remoteJid: jid, id: "msg-1", fromMe: false } } as WAMessage;
    const rawMessages = new Map<string, WAMessage>([["msg-1", raw]]);

    const keys = resolveReadReceiptKeys(
      jid,
      [makeMessage({ id: "msg-1" }), makeMessage({ id: "msg-2" })],
      rawMessages,
    );

    expect(keys).toEqual([raw.key, { remoteJid: jid, id: "msg-2", fromMe: false }]);
  });
});
