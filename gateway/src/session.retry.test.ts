/**
 * Regressão das "mensagens que aparecem enviadas no painel mas não chegam no
 * WhatsApp":
 *
 * - quando o aparelho de destino (ou o nosso celular) não decifra a mensagem,
 *   o WhatsApp pede reenvio e o Baileys chama `getMessage` — o socket subia
 *   sem ele (default `async () => undefined`) e o pedido ficava sem resposta;
 * - a recusa do servidor (status ERROR) precisa ficar gravada na mensagem,
 *   que é o que o painel usa para mostrar "não entregue".
 *
 * Mesmo harness de session.protocol.test.ts: socket falso, eventos crus do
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

const JID = "5511988887777@s.whatsapp.net";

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
    sendMessage: vi.fn(async (jid: string, content: { text?: string }) => ({
      key: { remoteJid: jid, id: "enviada-1", fromMe: true },
      messageTimestamp: 1000,
      message: { conversation: content.text },
    })),
    user: { id: "5554999999999:12@s.whatsapp.net" },
    emit: (event: string, payload: unknown) => void bus.emit(event, payload),
  };
}

type GetMessage = (key: {
  remoteJid?: string;
  id?: string;
  fromMe?: boolean;
}) => Promise<unknown>;

let tmpRoot: string;
let socket: ReturnType<typeof createFakeSocket>;

beforeEach(() => {
  tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "wpp-session-retry-"));
  // Zera o jitter do anti-ban: o primeiro envio da sessão sai sem espera.
  vi.spyOn(Math, "random").mockReturnValue(0);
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

async function connectedSession() {
  const session = new WaSession("particular", tmpRoot);
  await session.start();
  socket.emit("connection.update", { connection: "open" });
  const config = hoisted.makeWASocket.mock.calls[0]?.[0] as {
    getMessage?: GetMessage;
  };
  return { session, getMessage: config.getMessage };
}

describe("pedido de reenvio do WhatsApp (getMessage)", () => {
  it("o socket sobe com getMessage — sem ele o Baileys nunca reenvia", async () => {
    const { getMessage } = await connectedSession();
    expect(getMessage).toBeTypeOf("function");
  });

  it("devolve o conteúdo da mensagem que enviamos", async () => {
    const { session, getMessage } = await connectedSession();
    await session.send(JID, "olá, tudo bem?");

    await expect(
      getMessage!({ remoteJid: JID, id: "enviada-1", fromMe: true }),
    ).resolves.toEqual({ conversation: "olá, tudo bem?" });
  });

  it("a enviada sobrevive a um lote grande de histórico recebido", async () => {
    const { session, getMessage } = await connectedSession();
    await session.send(JID, "proposta em anexo");

    // Mais que o cache bruto (500) comporta: antes, era exatamente este
    // backfill de reconexão que expulsava a mensagem enviada.
    socket.emit("messaging-history.set", {
      contacts: [],
      chats: [],
      messages: Array.from({ length: 600 }, (_, i) => ({
        key: { remoteJid: JID, id: `hist-${i}`, fromMe: false },
        messageTimestamp: 500 + i,
        message: { conversation: `antiga ${i}` },
      })),
    });

    await expect(
      getMessage!({ remoteJid: JID, id: "enviada-1", fromMe: true }),
    ).resolves.toEqual({ conversation: "proposta em anexo" });
  });

  it("continua respondendo depois de um restart do gateway (deploy)", async () => {
    const { session } = await connectedSession();
    await session.send(JID, "enviada antes do deploy");
    session.shutdown(); // SIGTERM do deploy: grava o que estava pendente

    const restarted = new WaSession("particular", tmpRoot);
    await restarted.start();
    const config = hoisted.makeWASocket.mock.calls.at(-1)?.[0] as {
      getMessage: GetMessage;
    };

    await expect(
      config.getMessage({ remoteJid: JID, id: "enviada-1", fromMe: true }),
    ).resolves.toEqual({ conversation: "enviada antes do deploy" });
  });

  it("mensagem desconhecida devolve undefined (o Baileys só registra)", async () => {
    const { getMessage } = await connectedSession();
    await expect(
      getMessage!({ remoteJid: JID, id: "nunca-enviada", fromMe: true }),
    ).resolves.toBeUndefined();
  });
});

describe("recusa do servidor (status ERROR)", () => {
  it("fica gravada na mensagem enviada — o painel mostra não entregue", async () => {
    const { session } = await connectedSession();
    await session.send(JID, "oi");

    socket.emit("messages.update", [
      {
        key: { remoteJid: JID, id: "enviada-1", fromMe: true },
        update: { status: 0, messageStubParameters: ["479"] },
      },
    ]);

    expect(
      session.getStore().getMessageById(JID, "enviada-1")?.ackStatus,
    ).toBe(0);
  });
});
