import { describe, expect, it } from "vitest";
import type {
  WaChat as WaChatRow,
  WaContact as WaContactRow,
  WaMessage as WaMessageRow,
} from "@prisma/client";
import {
  chatToWire,
  contactToWire,
  contentUpdate,
  messageCreateData,
  messageToWire,
  nextAckStatus,
} from "./repository";
import type { WaMessage } from "@backend/lib/whatsapp/types";

describe("nextAckStatus", () => {
  it("mantém o existente quando não vem status novo", () => {
    expect(nextAckStatus(3, undefined)).toBe(3);
  });

  it("avança quando o novo status é maior", () => {
    expect(nextAckStatus(2, 4)).toBe(4);
  });

  it("nunca regride mesmo se o update chegar fora de ordem", () => {
    expect(nextAckStatus(4, 3)).toBe(4);
  });

  it("aceita o primeiro status quando ainda não havia nenhum", () => {
    expect(nextAckStatus(null, 2)).toBe(2);
  });
});

function makeChatRow(overrides: Partial<WaChatRow> = {}): WaChatRow {
  return {
    id: "row-1",
    tenantId: "leadforge",
    space: "marketing",
    jid: "5511999999999@s.whatsapp.net",
    name: "Cliente Teste",
    isGroup: false,
    unread: 2,
    lastText: "oi",
    lastFromMe: false,
    lastMessageAt: new Date("2026-07-27T12:00:00Z"),
    muted: false,
    pinned: false,
    archived: false,
    customName: null,
    clientId: null,
    deletedAt: null,
    createdAt: new Date("2026-07-01T00:00:00Z"),
    updatedAt: new Date("2026-07-27T12:00:00Z"),
    ...overrides,
  };
}

function makeContactRow(overrides: Partial<WaContactRow> = {}): WaContactRow {
  return {
    id: "row-1",
    tenantId: "leadforge",
    space: "marketing",
    jid: "5511999999999@s.whatsapp.net",
    name: "Ana",
    notify: "Aninha",
    clientId: null,
    createdAt: new Date("2026-07-01T00:00:00Z"),
    updatedAt: new Date("2026-07-01T00:00:00Z"),
    ...overrides,
  };
}

function makeMessageRow(overrides: Partial<WaMessageRow> = {}): WaMessageRow {
  return {
    id: "row-1",
    tenantId: "leadforge",
    space: "marketing",
    chatRowId: "chat-row-1",
    chatJid: "5511999999999@s.whatsapp.net",
    waMessageId: "wa-msg-1",
    fromMe: false,
    timestamp: new Date("2026-07-27T12:00:00Z"),
    text: "oi",
    type: "text",
    pushName: null,
    mimetype: null,
    fileName: null,
    ackStatus: null,
    quotedId: null,
    quotedText: null,
    quotedFromMe: null,
    quotedType: null,
    deleted: false,
    editedAt: null,
    reactions: null,
    linkPreview: null,
    latitude: null,
    longitude: null,
    locationName: null,
    locationAddress: null,
    contactName: null,
    contactPhone: null,
    contactCount: null,
    senderUserId: null,
    senderName: null,
    senderType: null,
    automationId: null,
    createdAt: new Date("2026-07-27T12:00:00Z"),
    updatedAt: new Date("2026-07-27T12:00:00Z"),
    ...overrides,
  };
}

describe("chatToWire", () => {
  it("converte lastMessageAt (DateTime) pra timestamp em segundos", () => {
    const wire = chatToWire(
      makeChatRow({ lastMessageAt: new Date("2026-07-27T12:00:00.000Z") }),
    );
    expect(wire.timestamp).toBe(
      Math.floor(new Date("2026-07-27T12:00:00.000Z").getTime() / 1000),
    );
  });

  it("usa timestamp 0 quando lastMessageAt é null (conversa nunca ativa)", () => {
    expect(chatToWire(makeChatRow({ lastMessageAt: null })).timestamp).toBe(0);
  });

  it("normaliza customName null para undefined", () => {
    expect(
      chatToWire(makeChatRow({ customName: null })).customName,
    ).toBeUndefined();
    expect(chatToWire(makeChatRow({ customName: "Apelido" })).customName).toBe(
      "Apelido",
    );
  });

  it("id do wire é o jid, não o id interno da linha", () => {
    expect(
      chatToWire(makeChatRow({ id: "row-xyz", jid: "551199@s.whatsapp.net" }))
        .id,
    ).toBe("551199@s.whatsapp.net");
  });
});

describe("contactToWire", () => {
  it("normaliza name/notify null para undefined", () => {
    const wire = contactToWire(makeContactRow({ name: null, notify: null }));
    expect(wire.name).toBeUndefined();
    expect(wire.notify).toBeUndefined();
  });
});

describe("messageToWire", () => {
  it("id do wire é waMessageId (id do Baileys), chatId é chatJid", () => {
    const wire = messageToWire(
      makeMessageRow({
        waMessageId: "BAE5F...",
        chatJid: "551199@s.whatsapp.net",
      }),
    );
    expect(wire.id).toBe("BAE5F...");
    expect(wire.chatId).toBe("551199@s.whatsapp.net");
  });

  it("converte timestamp (DateTime) pra epoch em segundos", () => {
    const date = new Date("2026-07-27T12:34:56.000Z");
    expect(messageToWire(makeMessageRow({ timestamp: date })).timestamp).toBe(
      Math.floor(date.getTime() / 1000),
    );
  });

  it("normaliza ackStatus/quotedType null para undefined", () => {
    const wire = messageToWire(
      makeMessageRow({ ackStatus: null, quotedType: null }),
    );
    expect(wire.ackStatus).toBeUndefined();
    expect(wire.quotedType).toBeUndefined();
  });

  it("preserva reactions/linkPreview quando presentes", () => {
    const reactions = [{ emoji: "👍", fromMe: false }];
    const wire = messageToWire(
      makeMessageRow({
        reactions: reactions as unknown as WaMessageRow["reactions"],
      }),
    );
    expect(wire.reactions).toEqual(reactions);
  });

  it("preserva latitude/longitude/nome/endereço de uma mensagem de localização", () => {
    const wire = messageToWire(
      makeMessageRow({
        type: "location",
        latitude: -23.55052,
        longitude: -46.633308,
        locationName: "Praça da Sé",
        locationAddress: "Praça da Sé - Sé, São Paulo - SP",
      }),
    );
    expect(wire.latitude).toBe(-23.55052);
    expect(wire.longitude).toBe(-46.633308);
    expect(wire.locationName).toBe("Praça da Sé");
    expect(wire.locationAddress).toBe("Praça da Sé - Sé, São Paulo - SP");
  });

  it("normaliza campos de localização null para undefined (mensagem que não é localização)", () => {
    const wire = messageToWire(makeMessageRow({ type: "text" }));
    expect(wire.latitude).toBeUndefined();
    expect(wire.longitude).toBeUndefined();
    expect(wire.locationName).toBeUndefined();
    expect(wire.locationAddress).toBeUndefined();
  });

  it("preserva nome/telefone/contagem de uma mensagem de contato (vCard)", () => {
    const wire = messageToWire(
      makeMessageRow({
        type: "contact",
        contactName: "João Silva",
        contactPhone: "+55 11 99999-9999",
        contactCount: 2,
      }),
    );
    expect(wire.contactName).toBe("João Silva");
    expect(wire.contactPhone).toBe("+55 11 99999-9999");
    expect(wire.contactCount).toBe(2);
  });

  it("normaliza campos de contato null para undefined (mensagem que não é contato)", () => {
    const wire = messageToWire(makeMessageRow({ type: "text" }));
    expect(wire.contactName).toBeUndefined();
    expect(wire.contactPhone).toBeUndefined();
    expect(wire.contactCount).toBeUndefined();
  });

  it("preserva os campos de autoria (senderUserId/senderName/senderType/automationId)", () => {
    const wire = messageToWire(
      makeMessageRow({
        senderUserId: "user-1",
        senderName: "Ismael",
        senderType: "agent",
        automationId: null,
      }),
    );
    expect(wire.senderUserId).toBe("user-1");
    expect(wire.senderName).toBe("Ismael");
    expect(wire.senderType).toBe("agent");
    expect(wire.automationId).toBeUndefined();
  });

  it("mensagem antiga sem autoria gravada não inventa nenhum campo (undefined, não string vazia)", () => {
    const wire = messageToWire(makeMessageRow());
    expect(wire.senderUserId).toBeUndefined();
    expect(wire.senderName).toBeUndefined();
    expect(wire.senderType).toBeUndefined();
    expect(wire.automationId).toBeUndefined();
  });
});

function makeWireMessage(overrides: Partial<WaMessage> = {}): WaMessage {
  return {
    id: "wa-msg-1",
    chatId: "5511999999999@s.whatsapp.net",
    fromMe: true,
    timestamp: 1_800_000_000,
    text: "oi",
    type: "text",
    ...overrides,
  };
}

describe("messageCreateData", () => {
  it("grava os campos de autoria de uma mensagem enviada por um atendente", () => {
    const data = messageCreateData(
      "leadforge",
      "marketing",
      "chat-row-1",
      makeWireMessage({
        senderUserId: "user-1",
        senderName: "Ismael",
        senderType: "agent",
      }),
    );
    expect(data.senderUserId).toBe("user-1");
    expect(data.senderName).toBe("Ismael");
    expect(data.senderType).toBe("agent");
    expect(data.automationId).toBeNull();
  });

  it("grava automationId para mensagem de fluxo automático", () => {
    const data = messageCreateData(
      "leadforge",
      "marketing",
      "chat-row-1",
      makeWireMessage({ senderType: "flow", automationId: "flow-1" }),
    );
    expect(data.senderType).toBe("flow");
    expect(data.automationId).toBe("flow-1");
  });

  it("sem autoria informada, grava null (não undefined) — coluna nullable explícita", () => {
    const data = messageCreateData(
      "leadforge",
      "marketing",
      "chat-row-1",
      makeWireMessage(),
    );
    expect(data.senderUserId).toBeNull();
    expect(data.senderName).toBeNull();
    expect(data.senderType).toBeNull();
    expect(data.automationId).toBeNull();
  });
});

describe("contentUpdate — quando um reenvio pode reescrever o conteúdo", () => {
  const placeholder = {
    type: "other",
    text: "",
    deleted: false,
    editedAt: null,
  };

  it("placeholder recebe todo o conteúdo da versão decifrada", () => {
    const patch = contentUpdate(
      placeholder,
      makeWireMessage({
        type: "image",
        text: "legenda",
        mimetype: "image/jpeg",
      }),
    );
    expect(patch).toMatchObject({
      type: "image",
      text: "legenda",
      mimetype: "image/jpeg",
    });
  });

  it("placeholder reentregue ainda como placeholder não muda nada", () => {
    expect(
      contentUpdate(placeholder, makeWireMessage({ type: "other", text: "" })),
    ).toBeNull();
  });

  it("mensagem com conteúdo nunca é reescrita por reentrega", () => {
    expect(
      contentUpdate(
        { type: "text", text: "original", deleted: false, editedAt: null },
        makeWireMessage({ text: "outra coisa" }),
      ),
    ).toBeNull();
  });

  it("edição mais nova troca só o texto e o editedAt", () => {
    expect(
      contentUpdate(
        { type: "text", text: "v1", deleted: false, editedAt: null },
        makeWireMessage({ text: "v2", editedAt: 1_800_000_100 }),
      ),
    ).toEqual({ text: "v2", editedAt: new Date(1_800_000_100 * 1000) });
  });

  it("edição igual ou mais velha que a gravada é ignorada", () => {
    const editedAt = new Date(1_800_000_100 * 1000);
    expect(
      contentUpdate(
        { type: "text", text: "v2", deleted: false, editedAt },
        makeWireMessage({ text: "v1", editedAt: 1_800_000_050 }),
      ),
    ).toBeNull();
  });

  it("mensagem apagada guarda o conteúdo — nem placeholder nem edição a reescrevem", () => {
    expect(
      contentUpdate(
        { ...placeholder, deleted: true },
        makeWireMessage({ type: "text", text: "x" }),
      ),
    ).toBeNull();
    expect(
      contentUpdate(
        { type: "text", text: "segredo", deleted: false, editedAt: null },
        makeWireMessage({ text: "", deleted: true, editedAt: 1_800_000_100 }),
      ),
    ).toBeNull();
  });

  it("messageToWire devolve editedAt em segundos", () => {
    const wire = messageToWire(
      makeMessageRow({ editedAt: new Date(1_800_000_100 * 1000) }),
    );
    expect(wire.editedAt).toBe(1_800_000_100);
    expect(messageToWire(makeMessageRow()).editedAt).toBeUndefined();
  });
});
