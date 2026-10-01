/**
 * Regressão das "conversas que não ficam certas":
 *
 * - apagar para todos e edição chegam como `protocolMessage` no próprio
 *   `messages.upsert` — antes viravam uma linha "Mensagem não suportada" e a
 *   mensagem original ficava intacta;
 * - a mensagem entregue antes de ser decifrada (stub CIPHERTEXT) era gravada
 *   como placeholder e a versão decifrada, com o MESMO id, era descartada
 *   como duplicata — ficava "Mensagem não suportada" para sempre;
 * - envelopes sem conteúdo (evento de grupo, distribuição de chave) também
 *   viravam fantasma.
 *
 * Mesmo harness de session.reactions.test.ts: socket falso, eventos crus do
 * Baileys e o SessionStore público.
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
    groupMetadata: vi.fn(async () => ({ subject: "Grupo de teste" })),
    user: { id: "5554999999999:12@s.whatsapp.net" },
    emit: (event: string, payload: unknown) => void bus.emit(event, payload),
  };
}

let tmpRoot: string;
let socket: ReturnType<typeof createFakeSocket>;

beforeEach(() => {
  tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "wpp-session-protocol-"));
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

const JID = "5511988887777@s.whatsapp.net";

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

function text(id: string, body: string, ts = 1000) {
  return {
    key: { remoteJid: JID, id, fromMe: false },
    messageTimestamp: ts,
    message: { conversation: body },
  };
}

describe("apagar para todos (protocolMessage REVOKE)", () => {
  it("marca a mensagem original como apagada e não cria linha nova", async () => {
    const { session, events } = await startSession();
    upsert([text("orig-1", "segredo")]);

    upsert([
      {
        key: { remoteJid: JID, id: "revoke-1", fromMe: false },
        messageTimestamp: 1005,
        message: {
          protocolMessage: {
            type: 0,
            key: { remoteJid: JID, id: "orig-1", fromMe: false },
          },
        },
      },
    ]);

    const messages = session.getStore().getMessages(JID, 50);
    expect(messages).toHaveLength(1);
    expect(messages[0]).toMatchObject({ id: "orig-1", deleted: true, text: "" });
    // A prévia da conversa não mostra mais o texto apagado.
    expect(session.getStore().getChat(JID)?.lastText).toBe(
      "🚫 Mensagem apagada",
    );
    // A atualização vai ao vivo para o painel (e, por ele, ao Postgres).
    expect(
      events.some(
        (e) =>
          e.type === "message" && e.message.id === "orig-1" && e.message.deleted,
      ),
    ).toBe(true);
  });
});

describe("edição (protocolMessage MESSAGE_EDIT)", () => {
  it("troca o texto da original e marca editedAt, sem linha nova", async () => {
    const { session } = await startSession();
    upsert([text("orig-1", "valor é 100")]);

    upsert([
      {
        key: { remoteJid: JID, id: "edit-1", fromMe: false },
        messageTimestamp: 1010,
        message: {
          editedMessage: {
            message: {
              protocolMessage: {
                type: 14,
                key: { remoteJid: JID, id: "orig-1", fromMe: false },
                timestampMs: 1_010_000,
                editedMessage: { conversation: "valor é 120" },
              },
            },
          },
        },
      },
    ]);

    const messages = session.getStore().getMessages(JID, 50);
    expect(messages).toHaveLength(1);
    expect(messages[0]).toMatchObject({
      id: "orig-1",
      text: "valor é 120",
      editedAt: 1010,
    });
    expect(session.getStore().getChat(JID)?.lastText).toBe("valor é 120");
  });

  it("edição mais velha que a aplicada não volta o texto", async () => {
    const { session } = await startSession();
    upsert([text("orig-1", "v1")]);
    const edit = (id: string, body: string, ms: number) => ({
      key: { remoteJid: JID, id, fromMe: false },
      messageTimestamp: Math.floor(ms / 1000),
      message: {
        protocolMessage: {
          type: 14,
          key: { remoteJid: JID, id: "orig-1" },
          timestampMs: ms,
          editedMessage: { conversation: body },
        },
      },
    });
    upsert([edit("e2", "v3", 1_030_000)]);
    upsert([edit("e1", "v2", 1_020_000)]);

    expect(session.getStore().getMessageById(JID, "orig-1")?.text).toBe("v3");
  });
});

describe("mensagem entregue antes de ser decifrada", () => {
  it("o placeholder ganha o conteúdo quando a versão decifrada chega com o mesmo id", async () => {
    const { session, events } = await startSession();
    upsert([
      {
        key: { remoteJid: JID, id: "m-1", fromMe: false },
        messageTimestamp: 1000,
        messageStubType: 2, // CIPHERTEXT
      },
    ]);
    expect(session.getStore().getMessageById(JID, "m-1")?.type).toBe("other");
    const unreadAfterPlaceholder = session.getStore().getChat(JID)?.unread;

    upsert([text("m-1", "chegou de verdade")]);

    const messages = session.getStore().getMessages(JID, 50);
    expect(messages).toHaveLength(1);
    expect(messages[0]).toMatchObject({
      id: "m-1",
      type: "text",
      text: "chegou de verdade",
    });
    expect(session.getStore().getChat(JID)?.lastText).toBe("chegou de verdade");
    // Não conta de novo como não lida — o placeholder já contou.
    expect(session.getStore().getChat(JID)?.unread).toBe(
      unreadAfterPlaceholder,
    );
    expect(
      events.some(
        (e) =>
          e.type === "message" &&
          e.message.id === "m-1" &&
          e.message.text === "chegou de verdade",
      ),
    ).toBe(true);
  });

  it("reentrega de mensagem que já tinha conteúdo não muda nada", async () => {
    const { session } = await startSession();
    upsert([text("m-1", "original")]);
    upsert([text("m-1", "outra coisa")]);
    expect(session.getStore().getMessageById(JID, "m-1")?.text).toBe(
      "original",
    );
  });
});

describe("envelopes sem conteúdo", () => {
  it("evento de grupo e distribuição de chave não viram mensagem", async () => {
    const { session } = await startSession();
    const GROUP = "120363000000000000@g.us";
    upsert([
      {
        key: { remoteJid: GROUP, id: "stub-1", fromMe: false },
        messageTimestamp: 1000,
        messageStubType: 27, // participante entrou
      },
      {
        key: { remoteJid: GROUP, id: "skdm-1", fromMe: false },
        messageTimestamp: 1001,
        message: {
          senderKeyDistributionMessage: { groupId: GROUP },
          messageContextInfo: {},
        },
      },
      {
        key: { remoteJid: GROUP, id: "real-1", fromMe: false },
        messageTimestamp: 1002,
        message: {
          senderKeyDistributionMessage: { groupId: GROUP },
          conversation: "bom dia",
        },
      },
    ]);

    const messages = session.getStore().getMessages(GROUP, 50);
    expect(messages.map((m) => m.id)).toEqual(["real-1"]);
  });

  it("tipo desconhecido com conteúdo continua aparecendo como não suportado", async () => {
    const { session } = await startSession();
    upsert([
      {
        key: { remoteJid: JID, id: "poll-1", fromMe: false },
        messageTimestamp: 1000,
        message: { pollCreationMessageV3: { name: "Qual horário?" } },
      },
    ]);
    expect(session.getStore().getMessageById(JID, "poll-1")?.type).toBe(
      "other",
    );
  });
});
