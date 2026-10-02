/**
 * Uma conversa por pessoa, mesmo quando o WhatsApp a identifica por LID.
 *
 * Contato migrado para LID manda mensagens com `remoteJid` `<id>@lid` — um id
 * interno, não telefone — e o número só ao lado (`senderPn`). Gravar pelo
 * `remoteJid` criava uma segunda conversa para a mesma pessoa, com um
 * "número" de 15 dígitos. O gateway aprende a correspondência de tudo o que o
 * WhatsApp manda (chave da mensagem, histórico, contatos), grava sob o número
 * e junta a conversa @lid que já existia.
 *
 * Mesmo harness de session.reactions.test.ts.
 */

import { EventEmitter } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const hoisted = vi.hoisted(() => {
  process.env.WPP_GATEWAY_TOKEN = "token-de-teste";
  delete process.env.WPP_SYNC_WEBHOOK_URL;
  delete process.env.WPP_FLOW_WEBHOOK_URL;
  return { makeWASocket: vi.fn(), fetchLatestBaileysVersion: vi.fn() };
});

vi.mock("@whiskeysockets/baileys", () => ({
  default: (...args: unknown[]) => hoisted.makeWASocket(...args),
  Browsers: {
    macOS: (browser: string) => ["Mac OS", browser, "14.4.1"],
  },
  DisconnectReason: { loggedOut: 401 },
  downloadMediaMessage: vi.fn(),
  fetchLatestBaileysVersion: (...args: unknown[]) =>
    hoisted.fetchLatestBaileysVersion(...args),
  useMultiFileAuthState: vi.fn(async () => ({
    state: { creds: {}, keys: {} },
    saveCreds: vi.fn(async () => undefined),
  })),
}));

vi.mock("./logger", () => {
  const noop = () => undefined;
  return {
    logger: { debug: noop, info: noop, warn: noop, error: noop },
    baileysLogger: {
      debug: noop,
      info: noop,
      warn: noop,
      error: noop,
      child: () => ({ debug: noop, info: noop, warn: noop, error: noop }),
      level: "silent",
    },
  };
});

import { WaSession } from "./session";
import { SessionStore } from "./store";
import type { SessionEvent } from "./types";

function createFakeSocket() {
  const bus = new EventEmitter();
  bus.setMaxListeners(50);
  return {
    ev: {
      on: (event: string, handler: (arg: unknown) => void) =>
        void bus.on(event, handler),
      off: (event: string, handler: (arg: unknown) => void) =>
        void bus.off(event, handler),
      removeAllListeners: (event: string) => void bus.removeAllListeners(event),
    },
    end: vi.fn(),
    logout: vi.fn(async () => undefined),
    user: { id: "5554999999999:12@s.whatsapp.net" },
    emit: (event: string, payload: unknown) => void bus.emit(event, payload),
  };
}

let tmpRoot: string;
let socket: ReturnType<typeof createFakeSocket>;

beforeEach(() => {
  tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "wpp-session-lid-"));
  hoisted.makeWASocket.mockReset();
  hoisted.makeWASocket.mockImplementation(() => {
    socket = createFakeSocket();
    return socket;
  });
  hoisted.fetchLatestBaileysVersion.mockReset();
  hoisted.fetchLatestBaileysVersion.mockResolvedValue({
    version: [2, 3000, 9999999],
    isLatest: true,
  });
});

afterEach(() => {
  fs.rmSync(tmpRoot, { recursive: true, force: true });
});

const PHONE = "555492143922@s.whatsapp.net";
const LID = "215238477647958@lid";

async function startSession() {
  const session = new WaSession("particular", tmpRoot);
  await session.start();
  const events: SessionEvent[] = [];
  session.emitter.on("event", (e: SessionEvent) => events.push(e));
  return { session, events };
}

function upsert(messages: unknown[]) {
  socket.emit("messages.upsert", { messages, type: "notify" });
}

function fromLid(id: string, text: string, senderPn?: string) {
  return {
    key: { remoteJid: LID, id, fromMe: false, ...(senderPn ? { senderPn } : {}) },
    messageTimestamp: 1000 + Number(id.replace(/\D/g, "") || 0),
    pushName: "Karine",
    message: { conversation: text },
  };
}

describe("mensagem de contato em LID", () => {
  it("com o número ao lado, cai direto na conversa do número", async () => {
    const { session } = await startSession();
    upsert([fromLid("m1", "oi", PHONE)]);

    const store = session.getStore();
    expect(store.getChat(LID)).toBeUndefined();
    expect(store.getMessages(PHONE, 50).map((m) => m.text)).toEqual(["oi"]);
    expect(store.getChat(PHONE)?.name).toBe("Karine");
    expect(store.pnForLid(LID)).toBe(PHONE);
  });

  it("conversa @lid já existente é juntada na do número quando a correspondência aparece", async () => {
    const { session, events } = await startSession();
    const store = session.getStore();
    // Conversa pelo número (enviada daqui antes) e mensagens pelo LID sem
    // número ao lado: duas conversas, como estava em produção.
    upsert([
      {
        key: { remoteJid: PHONE, id: "out1", fromMe: true },
        messageTimestamp: 900,
        message: { conversation: "bom dia" },
      },
    ]);
    upsert([fromLid("m1", "oi"), fromLid("m2", "tudo bem?")]);
    expect(store.getChat(LID)).toBeDefined();

    upsert([fromLid("m3", "pode me ligar?", PHONE)]);

    expect(store.getChat(LID)).toBeUndefined();
    expect(store.getMessages(LID, 50)).toEqual([]);
    expect(store.getMessages(PHONE, 50).map((m) => m.id)).toEqual([
      "out1",
      "m1",
      "m2",
      "m3",
    ]);
    expect(store.getMessages(PHONE, 50).every((m) => m.chatId === PHONE)).toBe(
      true,
    );
    expect(store.getChat(PHONE)?.lastText).toBe("pode me ligar?");
    // O painel tira a conversa @lid da lista.
    expect(
      events.some((e) => e.type === "chat-deleted" && e.chatId === LID),
    ).toBe(true);
  });
});

describe("outras fontes da correspondência", () => {
  it("histórico: conversa @lid com pnJid vai para o número", async () => {
    const { session } = await startSession();
    socket.emit("messaging-history.set", {
      chats: [{ id: LID, pnJid: PHONE, name: "Karine", conversationTimestamp: 1000 }],
      messages: [fromLid("h1", "mensagem antiga")],
    });

    const store = session.getStore();
    expect(store.getChat(LID)).toBeUndefined();
    expect(store.getMessages(PHONE, 50).map((m) => m.id)).toEqual(["h1"]);
  });

  it("contato com lid ao lado do número ensina a correspondência", async () => {
    const { session } = await startSession();
    socket.emit("contacts.upsert", [{ id: PHONE, lid: LID, name: "Karine" }]);
    upsert([fromLid("m1", "oi")]);

    expect(session.getStore().getMessages(PHONE, 50)).toHaveLength(1);
    expect(session.getStore().getChat(LID)).toBeUndefined();
  });

  it('"digitando…" de contato em LID aparece na conversa do número', async () => {
    const { events } = await startSession();
    socket.emit("contacts.upsert", [{ id: PHONE, lid: LID }]);
    socket.emit("presence.update", {
      id: LID,
      presences: { [LID]: { lastKnownPresence: "composing" } },
    });
    expect(
      events.some(
        (e) =>
          e.type === "presence" &&
          e.chatId === PHONE &&
          e.presence === "composing",
      ),
    ).toBe(true);
  });
});

describe("persistência da correspondência", () => {
  it("sobrevive a reinício do gateway", () => {
    const dir = fs.mkdtempSync(path.join(tmpRoot, "store-"));
    const store = new SessionStore(dir);
    expect(store.rememberLid(LID, PHONE)).toBe(true);
    expect(store.rememberLid(LID, PHONE)).toBe(false);
    (store as unknown as { persist: () => void }).persist();

    const reloaded = new SessionStore(dir);
    expect(reloaded.pnForLid(LID)).toBe(PHONE);
    expect(reloaded.lidAliases()).toEqual([{ from: LID, to: PHONE }]);
  });
});
