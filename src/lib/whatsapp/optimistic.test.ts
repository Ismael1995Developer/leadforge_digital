import { describe, expect, it } from "vitest";
import {
  appendMessage,
  createOptimisticId,
  createOptimisticMediaMessage,
  createOptimisticTextMessage,
  markMessageFailed,
  resolveMessage,
} from "./optimistic";
import type { WaMessage } from "./types";

describe("createOptimisticId", () => {
  it("gera ids únicos com prefixo local: (nunca colide com id real do WhatsApp)", () => {
    const a = createOptimisticId();
    const b = createOptimisticId();
    expect(a).not.toBe(b);
    expect(a.startsWith("local:")).toBe(true);
    expect(b.startsWith("local:")).toBe(true);
  });
});

describe("createOptimisticTextMessage", () => {
  it("cria mensagem pendente, fromMe, tipo texto", () => {
    const m = createOptimisticTextMessage({ chatId: "jid@x", text: "oi" });
    expect(m.fromMe).toBe(true);
    expect(m.pending).toBe(true);
    expect(m.failed).toBeUndefined();
    expect(m.type).toBe("text");
    expect(m.text).toBe("oi");
    expect(m.chatId).toBe("jid@x");
  });

  it("preserva o quotedId quando informado", () => {
    const m = createOptimisticTextMessage({
      chatId: "jid@x",
      text: "oi",
      quotedId: "wa-msg-1",
    });
    expect(m.quotedId).toBe("wa-msg-1");
  });
});

describe("createOptimisticMediaMessage", () => {
  it("infere o tipo a partir do mimetype", () => {
    expect(
      createOptimisticMediaMessage({ chatId: "j", mimetype: "image/png" }).type,
    ).toBe("image");
    expect(
      createOptimisticMediaMessage({ chatId: "j", mimetype: "video/mp4" }).type,
    ).toBe("video");
    expect(
      createOptimisticMediaMessage({ chatId: "j", mimetype: "audio/ogg" }).type,
    ).toBe("audio");
    expect(
      createOptimisticMediaMessage({
        chatId: "j",
        mimetype: "application/pdf",
      }).type,
    ).toBe("document");
  });

  it("usa a legenda como texto e marca como pendente", () => {
    const m = createOptimisticMediaMessage({
      chatId: "j",
      mimetype: "image/png",
      caption: "olha isso",
      fileName: "foto.png",
    });
    expect(m.text).toBe("olha isso");
    expect(m.fileName).toBe("foto.png");
    expect(m.pending).toBe(true);
  });
});

function makeMessage(overrides: Partial<WaMessage> = {}): WaMessage {
  return {
    id: "id-1",
    chatId: "jid@x",
    fromMe: true,
    timestamp: 1000,
    text: "oi",
    type: "text",
    ...overrides,
  };
}

describe("appendMessage", () => {
  it("adiciona ao fim sem mutar a lista original", () => {
    const list = [makeMessage({ id: "a" })];
    const next = appendMessage(list, makeMessage({ id: "b" }));
    expect(list).toHaveLength(1);
    expect(next.map((m) => m.id)).toEqual(["a", "b"]);
  });
});

describe("resolveMessage", () => {
  it("troca a entrada temporária pela mensagem real", () => {
    const list = [
      makeMessage({ id: "local:1", pending: true }),
      makeMessage({ id: "other" }),
    ];
    const real = makeMessage({ id: "wa-real-1", pending: undefined });
    const next = resolveMessage(list, "local:1", real);
    expect(next.map((m) => m.id)).toEqual(["other", "wa-real-1"]);
  });

  it("não duplica quando o eco do SSE já inseriu a mensagem real antes da promise resolver", () => {
    const list = [
      makeMessage({ id: "local:1", pending: true }),
      makeMessage({ id: "wa-real-1" }), // eco chegou primeiro, como entrada separada
    ];
    const real = makeMessage({ id: "wa-real-1" });
    const next = resolveMessage(list, "local:1", real);
    expect(next.filter((m) => m.id === "wa-real-1")).toHaveLength(1);
    expect(next.some((m) => m.id === "local:1")).toBe(false);
  });
});

describe("markMessageFailed", () => {
  it("marca só a mensagem com o id temporário como falha", () => {
    const list = [
      makeMessage({ id: "local:1", pending: true }),
      makeMessage({ id: "local:2", pending: true }),
    ];
    const next = markMessageFailed(list, "local:1");
    const first = next.find((m) => m.id === "local:1");
    const second = next.find((m) => m.id === "local:2");
    expect(first?.pending).toBe(false);
    expect(first?.failed).toBe(true);
    expect(second?.pending).toBe(true);
    expect(second?.failed).toBeUndefined();
  });
});
