import { describe, expect, it } from "vitest";
import { applyMessagePreview, shouldCountUnread } from "./chatPreview";
import type { WaChat, WaMessage } from "./types";

function makeChat(overrides: Partial<WaChat> = {}): WaChat {
  return {
    id: "5511999999999@s.whatsapp.net",
    name: "Cliente Teste",
    unread: 0,
    timestamp: 1000,
    lastText: "oi",
    lastFromMe: false,
    isGroup: false,
    ...overrides,
  };
}

function makeMessage(overrides: Partial<WaMessage> = {}): WaMessage {
  return {
    id: "msg-1",
    chatId: "5511999999999@s.whatsapp.net",
    fromMe: false,
    timestamp: 1005,
    text: "nova mensagem",
    type: "text",
    ...overrides,
  };
}

describe("applyMessagePreview", () => {
  it("atualiza prévia, horário e remetente quando a mensagem é mais recente", () => {
    const chats = [makeChat()];
    const next = applyMessagePreview(chats, makeMessage());
    expect(next[0]?.lastText).toBe("nova mensagem");
    expect(next[0]?.timestamp).toBe(1005);
    expect(next[0]?.lastFromMe).toBe(false);
  });

  it("ignora mensagens fora de ordem (mais antigas que o chat já tinha)", () => {
    const chats = [makeChat({ timestamp: 2000, lastText: "mais recente" })];
    const next = applyMessagePreview(chats, makeMessage({ timestamp: 1000 }));
    expect(next).toBe(chats);
    expect(next[0]?.lastText).toBe("mais recente");
  });

  it("devolve a mesma referência quando o chat não é conhecido localmente", () => {
    const chats = [makeChat({ id: "outro@s.whatsapp.net" })];
    const next = applyMessagePreview(chats, makeMessage());
    expect(next).toBe(chats);
  });

  it("mostra 'Mensagem apagada' para mensagens marcadas como deleted", () => {
    const chats = [makeChat()];
    const next = applyMessagePreview(
      chats,
      makeMessage({ deleted: true, text: "oi" }),
    );
    expect(next[0]?.lastText).toBe("Mensagem apagada");
  });

  it("usa o rótulo de mídia quando a mensagem não tem texto", () => {
    const chats = [makeChat()];
    const next = applyMessagePreview(
      chats,
      makeMessage({ type: "image", text: "" }),
    );
    expect(next[0]?.lastText).toBe("📷 Imagem");
  });

  it("não muda outros campos do chat (pinned, muted, inbox)", () => {
    const chats = [makeChat({ pinned: true, muted: true })];
    const next = applyMessagePreview(chats, makeMessage());
    expect(next[0]?.pinned).toBe(true);
    expect(next[0]?.muted).toBe(true);
  });
});

describe("shouldCountUnread", () => {
  it("não conta mensagem enviada pelo próprio atendente", () => {
    expect(
      shouldCountUnread({
        message: makeMessage({ fromMe: true }),
        isChatOpen: false,
      }),
    ).toBe(false);
  });

  it("não conta quando a conversa já está aberta na tela", () => {
    expect(
      shouldCountUnread({ message: makeMessage(), isChatOpen: true }),
    ).toBe(false);
  });

  it("conta mensagem recebida com a conversa fechada", () => {
    expect(
      shouldCountUnread({ message: makeMessage(), isChatOpen: false }),
    ).toBe(true);
  });
});
