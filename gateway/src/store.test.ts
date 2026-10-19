import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MAX_MESSAGES_PER_CHAT, SessionStore } from "./store";
import type { WaChat, WaMessage } from "./types";

// O debounce de persistência real é de 1s (SAVE_DEBOUNCE_MS em store.ts) —
// usamos fake timers pra avançar isso instantaneamente nos testes de
// persistência, em vez de esperar de verdade.
const SAVE_DEBOUNCE_MS = 1000;

let dir: string;

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "wpp-store-test-"));
});

afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
  vi.useRealTimers();
});

function makeChat(overrides: Partial<WaChat> = {}): WaChat {
  return {
    id: "5554999999999@s.whatsapp.net",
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
    chatId: "5554999999999@s.whatsapp.net",
    fromMe: false,
    timestamp: 1000,
    text: "oi",
    type: "text",
    ...overrides,
  };
}

describe("contactName", () => {
  it("prefere name a notify", () => {
    const store = new SessionStore(dir);
    store.upsertContact({ id: "j1", name: "Ana", notify: "Aninha" });
    expect(store.contactName("j1")).toBe("Ana");
  });

  it("cai pra notify quando não há name", () => {
    const store = new SessionStore(dir);
    store.upsertContact({ id: "j1", notify: "Aninha" });
    expect(store.contactName("j1")).toBe("Aninha");
  });

  it("undefined pra contato desconhecido", () => {
    const store = new SessionStore(dir);
    expect(store.contactName("desconhecido")).toBeUndefined();
  });
});

describe("upsertContact", () => {
  it("mescla campos parciais em cima do contato existente", () => {
    const store = new SessionStore(dir);
    store.upsertContact({ id: "j1", name: "Ana" });
    store.upsertContact({ id: "j1", notify: "Aninha" });
    expect(store.contactName("j1")).toBe("Ana"); // name preservado
  });
});

describe("upsertChat / getChat", () => {
  it("salva e recupera a conversa", () => {
    const store = new SessionStore(dir);
    store.upsertChat(makeChat());
    expect(store.getChat("5554999999999@s.whatsapp.net")?.name).toBe(
      "Cliente Teste",
    );
  });

  it("undefined pra conversa desconhecida", () => {
    const store = new SessionStore(dir);
    expect(store.getChat("desconhecido")).toBeUndefined();
  });

  it("preserva flags de exibição quando a mensagem nova não as informa", () => {
    const store = new SessionStore(dir);
    store.upsertChat(makeChat({ muted: true, pinned: true, archived: true }));
    // Uma mensagem nova recalcula o chat sem saber das flags (elas são nossas,
    // não vêm do WhatsApp) — antes isso desfixava/dessilenciava sozinho.
    store.upsertChat(makeChat({ lastText: "mensagem nova", timestamp: 2000 }));

    const chat = store.getChat("5554999999999@s.whatsapp.net");
    expect(chat?.muted).toBe(true);
    expect(chat?.pinned).toBe(true);
    expect(chat?.archived).toBe(true);
    expect(chat?.lastText).toBe("mensagem nova");
  });

  it("devolve a versão realmente gravada (com apelido e flags aplicados)", () => {
    const store = new SessionStore(dir);
    store.upsertChat(makeChat({ pinned: true }));
    store.setChatCustomName(
      "5554999999999@s.whatsapp.net",
      "Apelido",
      "Nome Normal",
    );

    const stored = store.upsertChat(makeChat({ name: "Nome Do WhatsApp" }));
    expect(stored.name).toBe("Apelido");
    expect(stored.pinned).toBe(true);
  });
});

describe("limite de mensagens por conversa", () => {
  it("respeita o teto configurado no construtor", () => {
    const store = new SessionStore(dir, 3);
    for (let i = 0; i < 5; i++) {
      store.addMessage(makeMessage({ id: `msg-${i}`, timestamp: 1000 + i }));
    }
    const kept = store.getMessages("5554999999999@s.whatsapp.net", 100);
    expect(kept).toHaveLength(3);
    expect(kept.map((m) => m.id)).toEqual(["msg-2", "msg-3", "msg-4"]);
  });

  it("usa MAX_MESSAGES_PER_CHAT quando nenhum teto é passado", () => {
    const store = new SessionStore(dir);
    for (let i = 0; i < MAX_MESSAGES_PER_CHAT + 10; i++) {
      store.addMessage(makeMessage({ id: `msg-${i}`, timestamp: 1000 + i }));
    }
    expect(
      store.getMessages("5554999999999@s.whatsapp.net", 1000),
    ).toHaveLength(MAX_MESSAGES_PER_CHAT);
  });
});

describe("setChatCustomName + upsertChat", () => {
  it("define um nome customizado e ele aparece no chat", () => {
    const store = new SessionStore(dir);
    store.upsertChat(makeChat());
    const updated = store.setChatCustomName(
      "5554999999999@s.whatsapp.net",
      "Apelido",
      "Nome Normal",
    );
    expect(updated?.name).toBe("Apelido");
    expect(updated?.customName).toBe("Apelido");
  });

  it("upsertChat reaplica o nome customizado (mensagem nova não derruba o apelido)", () => {
    const store = new SessionStore(dir);
    store.upsertChat(makeChat());
    store.setChatCustomName(
      "5554999999999@s.whatsapp.net",
      "Apelido",
      "Nome Normal",
    );
    // Simula uma mensagem nova recalculando o chat com o nome "de verdade" do WhatsApp.
    store.upsertChat(makeChat({ name: "Nome Vindo Do WhatsApp" }));
    const chat = store.getChat("5554999999999@s.whatsapp.net");
    expect(chat?.name).toBe("Apelido");
    expect(chat?.customName).toBe("Apelido");
  });

  it("nome vazio remove o customName e usa o fallback", () => {
    const store = new SessionStore(dir);
    store.upsertChat(makeChat());
    store.setChatCustomName(
      "5554999999999@s.whatsapp.net",
      "Apelido",
      "Nome Normal",
    );
    const reverted = store.setChatCustomName(
      "5554999999999@s.whatsapp.net",
      "",
      "Nome Normal",
    );
    expect(reverted?.name).toBe("Nome Normal");
    expect(reverted?.customName).toBeUndefined();

    // E uma mensagem nova subsequente não reaplica mais um apelido antigo.
    store.upsertChat(makeChat({ name: "Nome Vindo Do WhatsApp De Novo" }));
    expect(store.getChat("5554999999999@s.whatsapp.net")?.name).toBe(
      "Nome Vindo Do WhatsApp De Novo",
    );
  });

  it("undefined pra conversa desconhecida", () => {
    const store = new SessionStore(dir);
    expect(
      store.setChatCustomName("desconhecido", "Apelido", "Nome Normal"),
    ).toBeUndefined();
  });
});

describe("getChats", () => {
  it("ordena por timestamp decrescente", () => {
    const store = new SessionStore(dir);
    store.upsertChat(makeChat({ id: "a", timestamp: 100 }));
    store.upsertChat(makeChat({ id: "b", timestamp: 300 }));
    store.upsertChat(makeChat({ id: "c", timestamp: 200 }));
    expect(store.getChats().map((c) => c.id)).toEqual(["b", "c", "a"]);
  });
});

describe("getContacts", () => {
  it("só inclui contatos individuais com nome/notify, ordenados por nome", () => {
    const store = new SessionStore(dir);
    store.upsertContact({ id: "5551@s.whatsapp.net", name: "Bruno" });
    store.upsertContact({ id: "5552@s.whatsapp.net", name: "Ana" });
    store.upsertContact({ id: "123@g.us", name: "Grupo" }); // grupo, ignorado
    store.upsertContact({ id: "5553@s.whatsapp.net" }); // sem nome/notify, ignorado
    expect(store.getContacts().map((c) => c.name)).toEqual(["Ana", "Bruno"]);
  });
});

describe("addMessage", () => {
  it("adiciona e devolve true para mensagem nova", () => {
    const store = new SessionStore(dir);
    expect(store.addMessage(makeMessage())).toBe(true);
  });

  it("dedup por id — devolve false e não duplica", () => {
    const store = new SessionStore(dir);
    store.addMessage(makeMessage({ id: "m1" }));
    expect(store.addMessage(makeMessage({ id: "m1" }))).toBe(false);
    expect(
      store.getMessages("5554999999999@s.whatsapp.net", 10),
    ).toHaveLength(1);
  });

  it("ordena por timestamp mesmo se inseridas fora de ordem", () => {
    const store = new SessionStore(dir);
    store.addMessage(makeMessage({ id: "m2", timestamp: 200 }));
    store.addMessage(makeMessage({ id: "m1", timestamp: 100 }));
    const ids = store
      .getMessages("5554999999999@s.whatsapp.net", 10)
      .map((m) => m.id);
    expect(ids).toEqual(["m1", "m2"]);
  });

  it("respeita o limite por conversa, descartando as mais antigas", () => {
    const store = new SessionStore(dir);
    for (let i = 0; i < MAX_MESSAGES_PER_CHAT + 5; i++) {
      store.addMessage(makeMessage({ id: `m${i}`, timestamp: i }));
    }
    const all = store.getMessages(
      "5554999999999@s.whatsapp.net",
      MAX_MESSAGES_PER_CHAT + 100,
    );
    expect(all).toHaveLength(MAX_MESSAGES_PER_CHAT);
    expect(all[0]?.id).toBe("m5"); // as 5 mais antigas (m0..m4) foram descartadas
  });
});

describe("getMessages", () => {
  it("respeita o limit (últimas N)", () => {
    const store = new SessionStore(dir);
    for (let i = 0; i < 5; i++) {
      store.addMessage(makeMessage({ id: `m${i}`, timestamp: i }));
    }
    const last2 = store.getMessages("5554999999999@s.whatsapp.net", 2);
    expect(last2.map((m) => m.id)).toEqual(["m3", "m4"]);
  });

  it("lista vazia pra conversa sem mensagens", () => {
    const store = new SessionStore(dir);
    expect(store.getMessages("nada")).toEqual([]);
  });
});

describe("getMessageById", () => {
  it("encontra pelo id", () => {
    const store = new SessionStore(dir);
    store.addMessage(makeMessage({ id: "m1" }));
    expect(store.getMessageById("5554999999999@s.whatsapp.net", "m1")?.id).toBe(
      "m1",
    );
  });

  it("undefined se não encontrar", () => {
    const store = new SessionStore(dir);
    expect(
      store.getMessageById("5554999999999@s.whatsapp.net", "inexistente"),
    ).toBeUndefined();
  });
});

describe("updateMessageStatus", () => {
  it("avança o status normalmente", () => {
    const store = new SessionStore(dir);
    store.addMessage(makeMessage({ id: "m1" }));
    const updated = store.updateMessageStatus(
      "5554999999999@s.whatsapp.net",
      "m1",
      3,
    );
    expect(updated?.ackStatus).toBe(3);
  });

  it("nunca regride (update fora de ordem é ignorado)", () => {
    const store = new SessionStore(dir);
    store.addMessage(makeMessage({ id: "m1" }));
    store.updateMessageStatus("5554999999999@s.whatsapp.net", "m1", 4);
    const stale = store.updateMessageStatus(
      "5554999999999@s.whatsapp.net",
      "m1",
      2,
    );
    expect(stale?.ackStatus).toBe(4);
  });

  it("undefined se a mensagem não existe", () => {
    const store = new SessionStore(dir);
    expect(
      store.updateMessageStatus("5554999999999@s.whatsapp.net", "inexistente", 3),
    ).toBeUndefined();
  });
});

describe("updateSentMessageStatusById (recibo por outro endereço)", () => {
  const NUMERO = "5554999999999@s.whatsapp.net";
  const OUTRA = "5511988887777@s.whatsapp.net";

  it("acha a mensagem enviada pelo id, mesmo gravada em outra conversa", () => {
    const store = new SessionStore(dir);
    store.addMessage(makeMessage({ id: "s1", fromMe: true }));
    const updated = store.updateSentMessageStatusById("s1", 3);
    expect(updated).toMatchObject({ id: "s1", chatId: NUMERO, ackStatus: 3 });
  });

  it("não casa mensagem recebida (só as enviadas por nós)", () => {
    const store = new SessionStore(dir);
    store.addMessage(makeMessage({ id: "r1", fromMe: false }));
    expect(store.updateSentMessageStatusById("r1", 3)).toBeUndefined();
    expect(store.getMessageById(NUMERO, "r1")?.ackStatus).toBeUndefined();
  });

  it("id repetido em duas conversas: não arrisca e não altera nada", () => {
    const store = new SessionStore(dir);
    store.addMessage(makeMessage({ id: "dup", fromMe: true }));
    store.addMessage(makeMessage({ id: "dup", fromMe: true, chatId: OUTRA }));
    expect(store.updateSentMessageStatusById("dup", 3)).toBeUndefined();
    expect(store.getMessageById(NUMERO, "dup")?.ackStatus).toBeUndefined();
    expect(store.getMessageById(OUTRA, "dup")?.ackStatus).toBeUndefined();
  });

  it("continua sem regredir o status", () => {
    const store = new SessionStore(dir);
    store.addMessage(makeMessage({ id: "s1", fromMe: true, ackStatus: 4 }));
    expect(store.updateSentMessageStatusById("s1", 3)?.ackStatus).toBe(4);
  });
});

describe("markDeleted", () => {
  it("marca deleted e zera texto/mídia", () => {
    const store = new SessionStore(dir);
    store.addMessage(
      makeMessage({ id: "m1", text: "segredo", mimetype: "image/png" }),
    );
    const deleted = store.markDeleted("5554999999999@s.whatsapp.net", "m1");
    expect(deleted?.deleted).toBe(true);
    expect(deleted?.text).toBe("");
    expect(deleted?.mimetype).toBeUndefined();
  });

  it("undefined se a mensagem não existe", () => {
    const store = new SessionStore(dir);
    expect(
      store.markDeleted("5554999999999@s.whatsapp.net", "inexistente"),
    ).toBeUndefined();
  });
});

describe("setReaction", () => {
  const jid = "5554999999999@s.whatsapp.net";

  it("adiciona uma reação", () => {
    const store = new SessionStore(dir);
    store.addMessage(makeMessage({ id: "m1" }));
    const updated = store.setReaction(jid, "m1", "__me__", true, "👍");
    expect(updated?.reactions).toEqual([
      { emoji: "👍", fromMe: true, participant: "__me__" },
    ]);
  });

  it("cada participante só tem uma reação ativa — a nova substitui a antiga", () => {
    const store = new SessionStore(dir);
    store.addMessage(makeMessage({ id: "m1" }));
    store.setReaction(jid, "m1", "__me__", true, "👍");
    const updated = store.setReaction(jid, "m1", "__me__", true, "❤️");
    expect(updated?.reactions).toEqual([
      { emoji: "❤️", fromMe: true, participant: "__me__" },
    ]);
  });

  it("participantes diferentes reagem simultaneamente", () => {
    const store = new SessionStore(dir);
    store.addMessage(makeMessage({ id: "m1" }));
    store.setReaction(jid, "m1", "__me__", true, "👍");
    const updated = store.setReaction(jid, "m1", jid, false, "😮");
    expect(updated?.reactions).toHaveLength(2);
  });

  it("emoji vazio remove a reação do participante", () => {
    const store = new SessionStore(dir);
    store.addMessage(makeMessage({ id: "m1" }));
    store.setReaction(jid, "m1", "__me__", true, "👍");
    const updated = store.setReaction(jid, "m1", "__me__", true, "");
    expect(updated?.reactions).toEqual([]);
  });
});

describe("markRead / markUnread", () => {
  const jid = "5554999999999@s.whatsapp.net";

  it("markRead zera o contador", () => {
    const store = new SessionStore(dir);
    store.upsertChat(makeChat({ unread: 5 }));
    expect(store.markRead(jid)?.unread).toBe(0);
  });

  it("markUnread marca pelo menos 1", () => {
    const store = new SessionStore(dir);
    store.upsertChat(makeChat({ unread: 0 }));
    expect(store.markUnread(jid)?.unread).toBe(1);
  });

  it("markUnread não mexe se já tinha não lidas", () => {
    const store = new SessionStore(dir);
    store.upsertChat(makeChat({ unread: 3 }));
    expect(store.markUnread(jid)?.unread).toBe(3);
  });

  it("undefined pra conversa desconhecida", () => {
    const store = new SessionStore(dir);
    expect(store.markRead("desconhecido")).toBeUndefined();
    expect(store.markUnread("desconhecido")).toBeUndefined();
  });
});

describe("setChatFlags", () => {
  const jid = "5554999999999@s.whatsapp.net";

  it("aplica um patch parcial sem mexer nas outras flags", () => {
    const store = new SessionStore(dir);
    store.upsertChat(makeChat({ pinned: true }));
    const updated = store.setChatFlags(jid, { muted: true });
    expect(updated?.pinned).toBe(true);
    expect(updated?.muted).toBe(true);
  });

  it("undefined pra conversa desconhecida", () => {
    const store = new SessionStore(dir);
    expect(store.setChatFlags("desconhecido", { muted: true })).toBeUndefined();
  });
});

describe("deleteChat", () => {
  const jid = "5554999999999@s.whatsapp.net";

  it("remove a conversa, mensagens e nome customizado", () => {
    const store = new SessionStore(dir);
    store.upsertChat(makeChat());
    store.addMessage(makeMessage());
    store.setChatCustomName(jid, "Apelido", "Normal");

    expect(store.deleteChat(jid)).toBe(true);
    expect(store.getChat(jid)).toBeUndefined();
    expect(store.getMessages(jid)).toEqual([]);

    // Depois de apagada, uma conversa nova com o mesmo jid não herda o
    // apelido antigo (customName foi limpo junto).
    store.upsertChat(makeChat({ name: "Nome Novo" }));
    expect(store.getChat(jid)?.name).toBe("Nome Novo");
  });

  it("devolve false se a conversa não existia", () => {
    const store = new SessionStore(dir);
    expect(store.deleteChat("desconhecido")).toBe(false);
  });
});

describe("persistência (roundtrip em disco)", () => {
  it("recarrega chats/mensagens/contatos/customNames numa nova instância", () => {
    vi.useFakeTimers();
    const store = new SessionStore(dir);
    store.upsertChat(makeChat());
    store.upsertContact({ id: "c1", name: "Ana" });
    store.addMessage(makeMessage());
    store.setChatCustomName(
      "5554999999999@s.whatsapp.net",
      "Apelido",
      "Normal",
    );

    // Passa do debounce de 1s pra forçar a escrita em disco.
    vi.advanceTimersByTime(SAVE_DEBOUNCE_MS + 100);

    const reloaded = new SessionStore(dir);
    expect(reloaded.getChat("5554999999999@s.whatsapp.net")?.name).toBe(
      "Apelido",
    );
    expect(reloaded.contactName("c1")).toBe("Ana");
    expect(
      reloaded.getMessageById("5554999999999@s.whatsapp.net", "msg-1"),
    ).toBeDefined();

    // O customName persistido continua valendo mesmo após uma mensagem nova
    // na instância recarregada (prova que customNames também foi salvo).
    reloaded.upsertChat(makeChat({ name: "Do WhatsApp" }));
    expect(reloaded.getChat("5554999999999@s.whatsapp.net")?.name).toBe(
      "Apelido",
    );
  });

  it("store corrompido no disco começa vazio, sem lançar erro", () => {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, "store.json"), "{ isso não é json válido");
    const store = new SessionStore(dir);
    expect(store.getChats()).toEqual([]);
  });
});

describe("clear", () => {
  it("esvazia tudo e remove o arquivo do disco", () => {
    vi.useFakeTimers();
    const store = new SessionStore(dir);
    store.upsertChat(makeChat());
    store.upsertContact({ id: "c1", name: "Ana" });
    store.addMessage(makeMessage());
    vi.advanceTimersByTime(SAVE_DEBOUNCE_MS + 100);
    expect(fs.existsSync(path.join(dir, "store.json"))).toBe(true);

    store.clear();

    expect(store.getChats()).toEqual([]);
    expect(store.getContacts()).toEqual([]);
    expect(fs.existsSync(path.join(dir, "store.json"))).toBe(false);
  });
});
