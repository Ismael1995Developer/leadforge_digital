/**
 * Pausa de envio por conta (`sendPaused`): toda saída da conta pausada é
 * recusada — sem chamar o socket e sem fila para sair depois —, enquanto
 * receber mensagens e a outra conta seguem normais.
 *
 * Mesmo harness de session.retry.test.ts: socket falso e eventos crus do
 * Baileys.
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

import { SendPausedError, WaSession } from "./session";
import { SEND_PAUSED_ERROR_CODE, sendFailure } from "./send-errors";

const JID = "5511988887777@s.whatsapp.net";

function createFakeSocket() {
  const bus = new EventEmitter();
  bus.setMaxListeners(50);
  let seq = 0;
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
    sendMessage: vi.fn(async (jid: string, content: { text?: string }) => ({
      key: { remoteJid: jid, id: `enviada-${++seq}`, fromMe: true },
      messageTimestamp: 1000,
      message: { conversation: content.text },
    })),
    user: { id: "5554999999999:12@s.whatsapp.net" },
    emit: (event: string, payload: unknown) => void bus.emit(event, payload),
  };
}

type FakeSocket = ReturnType<typeof createFakeSocket>;

let tmpRoot: string;
let sockets: FakeSocket[];

beforeEach(() => {
  tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "wpp-session-pausa-"));
  // Zera o jitter do anti-ban: o primeiro envio da sessão sai sem espera.
  vi.spyOn(Math, "random").mockReturnValue(0);
  sockets = [];
  hoisted.makeWASocket.mockReset();
  hoisted.makeWASocket.mockImplementation(() => {
    const socket = createFakeSocket();
    sockets.push(socket);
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

async function connected(id: string) {
  const session = new WaSession(id, tmpRoot);
  await session.start();
  const socket = sockets.at(-1);
  if (!socket) throw new Error("socket não criado");
  socket.emit("connection.update", { connection: "open" });
  return { session, socket };
}

function incoming(socket: FakeSocket, id: string, text: string) {
  socket.emit("messages.upsert", {
    type: "notify",
    messages: [
      {
        key: { remoteJid: JID, id, fromMe: false },
        messageTimestamp: 1000,
        message: { conversation: text },
      },
    ],
  });
}

describe("pausa de envio por conta", () => {
  it("conta pausada recusa texto, reação e apagar para todos sem tocar no socket", async () => {
    const { session, socket } = await connected("marketing");
    await session.send(JID, "antes da pausa");
    socket.sendMessage.mockClear();

    session.setConfig({ sendPaused: true });

    await expect(session.send(JID, "oi")).rejects.toBeInstanceOf(
      SendPausedError,
    );
    await expect(session.react(JID, "enviada-1", "👍")).rejects.toBeInstanceOf(
      SendPausedError,
    );
    await expect(
      session.deleteMessage(JID, "enviada-1", "everyone"),
    ).rejects.toBeInstanceOf(SendPausedError);
    expect(socket.sendMessage).not.toHaveBeenCalled();
  });

  it("a outra conta continua enviando normalmente", async () => {
    const marketing = await connected("marketing");
    const particular = await connected("particular");
    marketing.session.setConfig({ sendPaused: true });

    await expect(marketing.session.send(JID, "oi")).rejects.toBeInstanceOf(
      SendPausedError,
    );
    const msg = await particular.session.send(JID, "oi da particular");
    expect(msg.text).toBe("oi da particular");
    expect(particular.socket.sendMessage).toHaveBeenCalledTimes(1);
    expect(marketing.socket.sendMessage).not.toHaveBeenCalled();
  });

  it("receber continua normal com o envio pausado", async () => {
    const { session, socket } = await connected("marketing");
    session.setConfig({ sendPaused: true });
    incoming(socket, "r-1", "bom dia");
    expect(session.getStore().getMessageById(JID, "r-1")?.text).toBe(
      "bom dia",
    );
  });

  it("nada fica em fila: ao retomar, o que foi recusado não sai sozinho", async () => {
    const { session, socket } = await connected("marketing");
    session.setConfig({ sendPaused: true });
    await expect(session.send(JID, "recusada")).rejects.toBeInstanceOf(
      SendPausedError,
    );

    session.setConfig({ sendPaused: false });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(socket.sendMessage).not.toHaveBeenCalled();

    await session.send(JID, "nova depois de retomar");
    expect(socket.sendMessage).toHaveBeenCalledTimes(1);
    expect(socket.sendMessage.mock.calls[0]?.[1]).toEqual({
      text: "nova depois de retomar",
    });
  });

  it("resposta automática não sai pausada e não gasta o intervalo de 6h", async () => {
    const { session, socket } = await connected("marketing");
    session.setConfig({
      autoReply: true,
      autoReplyText: "Já respondemos!",
      sendPaused: true,
    });

    incoming(socket, "r-1", "oi");
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(socket.sendMessage).not.toHaveBeenCalled();

    // Retomado: a próxima mensagem do cliente dispara (o intervalo não foi
    // consumido pela tentativa pausada) — e só ela.
    session.setConfig({ sendPaused: false });
    incoming(socket, "r-2", "alguém?");
    await vi.waitFor(() =>
      expect(socket.sendMessage).toHaveBeenCalledTimes(1),
    );
    expect(socket.sendMessage.mock.calls[0]?.[1]).toEqual({
      text: "Já respondemos!",
    });
  });

  it("a pausa fica gravada na pasta da conta e vale após reiniciar", async () => {
    const first = new WaSession("marketing", tmpRoot);
    expect(first.getConfig().sendPaused).toBe(false);
    first.setConfig({ sendPaused: true });

    const reloaded = new WaSession("marketing", tmpRoot);
    expect(reloaded.getConfig().sendPaused).toBe(true);
    expect(new WaSession("particular", tmpRoot).getConfig().sendPaused).toBe(
      false,
    );
  });
});

describe("resposta HTTP de envio recusado", () => {
  it("pausa vira 423 com código próprio; outra falha segue 409", () => {
    expect(sendFailure(new SendPausedError())).toEqual({
      status: 423,
      body: {
        error: "Envio pausado nesta conta.",
        errorCode: SEND_PAUSED_ERROR_CODE,
      },
    });
    expect(sendFailure(new Error("Sessão não conectada"))).toEqual({
      status: 409,
      body: { error: "Sessão não conectada" },
    });
  });
});
