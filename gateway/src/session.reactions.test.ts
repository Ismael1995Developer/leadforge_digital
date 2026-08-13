/**
 * Regressão do bug de reação "vazando" como mensagem-fantasma: uma reação
 * (👍❤️😂...) entregue como envelope de mensagem comum — acontece no
 * backfill de `messaging-history.set` e às vezes em `messages.upsert` — não
 * pode virar uma linha nova em WaMessage nem aparecer como "Mensagem não
 * suportada". Ela só deve atualizar `reactions` da mensagem alvo, igual ao
 * evento dedicado `messages.reaction`.
 *
 * Harness próprio (independente de session.lifecycle.test.ts) porque só
 * precisa disparar eventos crus do Baileys num socket falso e inspecionar o
 * SessionStore público — não testa reconexão/geração.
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

/** Socket falso com um `emit` genérico — o teste dispara os eventos crus do
 *  Baileys que quiser, sem precisar de um helper dedicado por evento. */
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
  tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "wpp-session-reactions-"));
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

const JID = "5554999999999@s.whatsapp.net";

describe("reactionMessage entregue como envelope de mensagem (history-sync/upsert)", () => {
  it("não cria uma linha nova em WaMessage — só atualiza a reação da mensagem alvo", async () => {
    const session = new WaSession("particular", tmpRoot);
    await session.start();

    // 1) A mensagem original chega primeiro (como no mundo real).
    socket.emit("messaging-history.set", {
      messages: [
        {
          key: { remoteJid: JID, id: "orig-1", fromMe: false },
          messageTimestamp: 1000,
          message: { conversation: "Oi, gostaria de saber o valor" },
        },
      ],
    });

    // 2) A reação chega como um envelope de mensagem comum (não como
    // `messages.reaction`) — o cenário que vazava antes da correção.
    socket.emit("messaging-history.set", {
      messages: [
        {
          key: { remoteJid: JID, id: "reaction-1", fromMe: true },
          messageTimestamp: 1001,
          message: {
            reactionMessage: {
              key: { remoteJid: JID, id: "orig-1", fromMe: false },
              text: "👍",
            },
          },
        },
      ],
    });

    const messages = session.getStore().getMessages(JID, 50);

    // Nunca uma segunda linha (nem com o id da reação, nem tipo "other").
    expect(messages).toHaveLength(1);
    expect(messages.find((m) => m.id === "reaction-1")).toBeUndefined();
    expect(messages.some((m) => m.type === "other")).toBe(false);

    // A reação foi aplicada na mensagem original.
    const original = session.getStore().getMessageById(JID, "orig-1");
    expect(original?.reactions).toEqual([
      { emoji: "👍", fromMe: true, participant: "__me__" },
    ]);
  });

  it('texto vazio ("") remove a reação em vez de adicionar uma vazia', async () => {
    const session = new WaSession("particular", tmpRoot);
    await session.start();

    socket.emit("messaging-history.set", {
      messages: [
        {
          key: { remoteJid: JID, id: "orig-1", fromMe: false },
          messageTimestamp: 1000,
          message: { conversation: "oi" },
        },
        {
          key: { remoteJid: JID, id: "reaction-1", fromMe: true },
          messageTimestamp: 1001,
          message: {
            reactionMessage: {
              key: { remoteJid: JID, id: "orig-1", fromMe: false },
              text: "👍",
            },
          },
        },
        {
          key: { remoteJid: JID, id: "reaction-2", fromMe: true },
          messageTimestamp: 1002,
          message: {
            reactionMessage: {
              key: { remoteJid: JID, id: "orig-1", fromMe: false },
              text: "",
            },
          },
        },
      ],
    });

    const original = session.getStore().getMessageById(JID, "orig-1");
    expect(original?.reactions).toEqual([]);
    expect(session.getStore().getMessages(JID, 50)).toHaveLength(1);
  });

  it("reação cujo alvo ainda não existe no store é descartada sem lançar", async () => {
    const session = new WaSession("particular", tmpRoot);
    await session.start();

    expect(() =>
      socket.emit("messaging-history.set", {
        messages: [
          {
            key: { remoteJid: JID, id: "reaction-1", fromMe: true },
            messageTimestamp: 1001,
            message: {
              reactionMessage: {
                key: { remoteJid: JID, id: "nunca-chegou" },
                text: "👍",
              },
            },
          },
        ],
      }),
    ).not.toThrow();

    expect(session.getStore().getMessages(JID, 50)).toHaveLength(0);
  });
});
