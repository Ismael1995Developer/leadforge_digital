/**
 * Envio que não duplica e recibo de leitura de contato migrado para LID.
 *
 * - O mesmo envio do painel (mesmo `clientId`) nunca sai duas vezes para o
 *   WhatsApp: clique duplo, "tentar de novo" depois de uma resposta perdida e
 *   repetição de rede recebem o resultado do primeiro.
 * - Recibo (✓✓), reação e apagar de contato em LID chegam com `remoteJid`
 *   `@lid`, mas a mensagem está gravada sob o número — antes eram descartados.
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

let sent = 0;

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
    sendMessage: vi.fn(async (jid: string) => {
      sent += 1;
      return {
        key: { remoteJid: jid, id: `SENT-${sent}`, fromMe: true },
        messageTimestamp: 2000 + sent,
      };
    }),
    user: { id: "5554999999999:12@s.whatsapp.net" },
    emit: (event: string, payload: unknown) => void bus.emit(event, payload),
  };
}

let tmpRoot: string;
let socket: ReturnType<typeof createFakeSocket>;

beforeEach(() => {
  sent = 0;
  vi.spyOn(Math, "random").mockReturnValue(0); // sem jitter no throttle
  tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "wpp-session-envio-"));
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
  vi.restoreAllMocks();
  fs.rmSync(tmpRoot, { recursive: true, force: true });
});

const PHONE = "5511988887777@s.whatsapp.net";
const LID = "215238477647958@lid";

async function connected() {
  const session = new WaSession("particular", tmpRoot);
  await session.start();
  socket.emit("connection.update", { connection: "open" });
  expect(session.state().status).toBe("connected");
  return session;
}

describe("envio idempotente pelo id do painel", () => {
  it("o mesmo clientId sai uma vez só, mesmo chamado em paralelo e depois", async () => {
    const session = await connected();
    const [a, b] = await Promise.all([
      session.send(PHONE, "oi", undefined, undefined, "local:1"),
      session.send(PHONE, "oi", undefined, undefined, "local:1"),
    ]);
    const c = await session.send(PHONE, "oi", undefined, undefined, "local:1");

    expect(socket.sendMessage).toHaveBeenCalledTimes(1);
    expect(a.id).toBe("SENT-1");
    expect(b.id).toBe("SENT-1");
    expect(c.id).toBe("SENT-1");
  });

  it("ids diferentes são envios diferentes", async () => {
    const session = await connected();
    await session.send(PHONE, "oi", undefined, undefined, "local:1");
    await session.send(PHONE, "oi", undefined, undefined, "local:2");
    expect(socket.sendMessage).toHaveBeenCalledTimes(2);
  });

  it("falha de verdade libera o id para tentar de novo", async () => {
    const session = await connected();
    socket.sendMessage.mockRejectedValueOnce(new Error("rede caiu"));
    await expect(
      session.send(PHONE, "oi", undefined, undefined, "local:1"),
    ).rejects.toThrow("rede caiu");

    const retry = await session.send(
      PHONE,
      "oi",
      undefined,
      undefined,
      "local:1",
    );
    expect(retry.id).toBe("SENT-1");
    expect(socket.sendMessage).toHaveBeenCalledTimes(2);
  });
});

describe("eventos de contato em LID acham a mensagem gravada sob o número", () => {
  it("recibo de leitura com remoteJid @lid marca ✓✓ na mensagem enviada", async () => {
    const session = await connected();
    const msg = await session.send(PHONE, "oi");

    socket.emit("messages.update", [
      { key: { remoteJid: LID, id: msg.id, fromMe: true }, update: { status: 4 } },
    ]);

    expect(session.getStore().getMessageById(PHONE, msg.id)?.ackStatus).toBe(4);
  });

  it("reação com remoteJid @lid vai para a mensagem certa", async () => {
    const session = await connected();
    const msg = await session.send(PHONE, "orçamento enviado");

    socket.emit("messages.reaction", [
      {
        key: { remoteJid: LID, id: msg.id, fromMe: true },
        reaction: { text: "👍", key: { fromMe: false, participant: LID } },
      },
    ]);

    expect(
      session.getStore().getMessageById(PHONE, msg.id)?.reactions,
    ).toEqual([{ emoji: "👍", fromMe: false, participant: LID }]);
  });
});
