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
    expect(messages[0]).toMatchObject({
      id: "orig-1",
      deleted: true,
      text: "",
    });
    // A prévia da conversa não mostra mais o texto apagado.
    expect(session.getStore().getChat(JID)?.lastText).toBe(
      "🚫 Mensagem apagada",
    );
    // A atualização vai ao vivo para o painel (e, por ele, ao Postgres).
    expect(
      events.some(
        (e) =>
          e.type === "message" &&
          e.message.id === "orig-1" &&
          e.message.deleted,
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

  it("o placeholder não dispara resposta automática nem fluxo; a versão decifrada dispara", async () => {
    const { session } = await startSession();
    // Privados de propósito: o teste observa só SE a automação foi acionada.
    const auto = session as unknown as {
      maybeAutoReply: (jid: string) => Promise<void>;
      notifyFlowWebhook: (jid: string) => Promise<void>;
    };
    const autoReply = vi
      .spyOn(auto, "maybeAutoReply")
      .mockResolvedValue(undefined);
    const flow = vi
      .spyOn(auto, "notifyFlowWebhook")
      .mockResolvedValue(undefined);

    upsert([
      {
        key: { remoteJid: JID, id: "m-1", fromMe: false },
        messageTimestamp: 1000,
        messageStubType: 2, // CIPHERTEXT
        messageStubParameters: ["Bad MAC"],
      },
    ]);
    expect(autoReply).not.toHaveBeenCalled();
    expect(flow).not.toHaveBeenCalled();

    upsert([text("m-1", "chegou de verdade")]);
    expect(autoReply).toHaveBeenCalledTimes(1);
    expect(flow).toHaveBeenCalledTimes(1);
    expect(autoReply).toHaveBeenCalledWith(JID);
  });

  it("mensagem comum recebida continua disparando a automação uma vez", async () => {
    const { session } = await startSession();
    const auto = session as unknown as {
      maybeAutoReply: (jid: string) => Promise<void>;
      notifyFlowWebhook: (jid: string) => Promise<void>;
    };
    const autoReply = vi
      .spyOn(auto, "maybeAutoReply")
      .mockResolvedValue(undefined);
    const flow = vi
      .spyOn(auto, "notifyFlowWebhook")
      .mockResolvedValue(undefined);

    upsert([text("m-1", "oi")]);
    upsert([text("m-1", "oi")]); // reentrega: não dispara de novo
    expect(autoReply).toHaveBeenCalledTimes(1);
    expect(flow).toHaveBeenCalledTimes(1);
  });
});

describe("recibo de entrega por outro endereço (@lid × número)", () => {
  const LID = "157500000000001@lid";

  function sent(id: string, remoteJid = JID) {
    return {
      key: { remoteJid, id, fromMe: true },
      messageTimestamp: 1000,
      message: { conversation: "enviada" },
    };
  }

  it("recibo que volta pelo @lid atualiza a mensagem enviada pelo número", async () => {
    const { session, events } = await startSession();
    upsert([sent("s-1")]);

    socket.emit("messages.update", [
      { key: { remoteJid: LID, id: "s-1" }, update: { status: 3 } },
    ]);

    expect(session.getStore().getMessageById(JID, "s-1")?.ackStatus).toBe(3);
    expect(
      events.some(
        (e) =>
          e.type === "message" &&
          e.message.id === "s-1" &&
          e.message.chatId === JID &&
          e.message.ackStatus === 3,
      ),
    ).toBe(true);
  });

  it("recibo pelo mesmo endereço continua funcionando", async () => {
    const { session } = await startSession();
    upsert([sent("s-1")]);
    socket.emit("messages.update", [
      { key: { remoteJid: JID, id: "s-1" }, update: { status: 4 } },
    ]);
    expect(session.getStore().getMessageById(JID, "s-1")?.ackStatus).toBe(4);
  });

  it("id enviado em duas conversas: o recibo por outro endereço não altera nenhuma", async () => {
    const { session } = await startSession();
    const OUTRO = "5511977776666@s.whatsapp.net";
    upsert([sent("dup", JID), sent("dup", OUTRO)]);
    socket.emit("messages.update", [
      { key: { remoteJid: LID, id: "dup" }, update: { status: 3 } },
    ]);
    expect(
      session.getStore().getMessageById(JID, "dup")?.ackStatus,
    ).toBeUndefined();
    expect(
      session.getStore().getMessageById(OUTRO, "dup")?.ackStatus,
    ).toBeUndefined();
  });

  it("recibo de mensagem desconhecida é ignorado sem erro", async () => {
    const { session } = await startSession();
    socket.emit("messages.update", [
      { key: { remoteJid: LID, id: "nao-existe" }, update: { status: 3 } },
    ]);
    expect(
      session.getStore().getMessageById(LID, "nao-existe"),
    ).toBeUndefined();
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
        key: { remoteJid: JID, id: "evento-1", fromMe: false },
        messageTimestamp: 1000,
        message: { eventMessage: { name: "Reunião" } },
      },
    ]);
    expect(session.getStore().getMessageById(JID, "evento-1")?.type).toBe(
      "other",
    );
  });

  it("voto em enquete não vira mensagem nem conta como não lida", async () => {
    const { session } = await startSession();
    upsert([
      {
        key: { remoteJid: JID, id: "voto-1", fromMe: false },
        messageTimestamp: 1000,
        message: {
          pollUpdateMessage: { pollCreationMessageKey: { id: "poll-1" } },
          messageContextInfo: {},
        },
      },
    ]);
    expect(session.getStore().getMessages(JID, 50)).toEqual([]);
    expect(session.getStore().getChat(JID)).toBeUndefined();
  });
});

describe("conteúdos que antes ficavam vazios", () => {
  it("vídeo-recado (ptv) chega como vídeo, com a mídia baixável", async () => {
    const { session } = await startSession();
    upsert([
      {
        key: { remoteJid: JID, id: "ptv-1", fromMe: false },
        messageTimestamp: 1000,
        message: { ptvMessage: { mimetype: "video/mp4", url: "https://x" } },
      },
    ]);
    const msg = session.getStore().getMessageById(JID, "ptv-1");
    expect(msg).toMatchObject({ type: "video", mimetype: "video/mp4" });
    expect(session.getStore().getChat(JID)?.lastText).toBe("🎬 Vídeo");
  });

  it("enquete mostra a pergunta e as opções", async () => {
    const { session } = await startSession();
    upsert([
      {
        key: { remoteJid: JID, id: "poll-1", fromMe: false },
        messageTimestamp: 1000,
        message: {
          pollCreationMessageV3: {
            name: "Qual horário?",
            options: [{ optionName: "Manhã" }, { optionName: "Tarde" }],
          },
        },
      },
    ]);
    expect(session.getStore().getMessageById(JID, "poll-1")).toMatchObject({
      type: "text",
      text: "📊 Enquete: Qual horário?\n• Manhã\n• Tarde",
    });
  });

  it.each([
    ["botão", { buttonsResponseMessage: { selectedDisplayText: "Quero" } }],
    ["lista", { listResponseMessage: { title: "Plano Pro" } }],
    [
      "botão de modelo",
      { templateButtonReplyMessage: { selectedDisplayText: "Confirmar" } },
    ],
    [
      "interativa",
      { interactiveResponseMessage: { body: { text: "Agendar" } } },
    ],
  ])("resposta de %s chega como texto", async (_tipo, message) => {
    const { session } = await startSession();
    upsert([
      {
        key: { remoteJid: JID, id: "resp-1", fromMe: false },
        messageTimestamp: 1000,
        message,
      },
    ]);
    const msg = session.getStore().getMessageById(JID, "resp-1");
    expect(msg?.type).toBe("text");
    expect(msg?.text).toBeTruthy();
  });

  it("enquete decifrada depois substitui o placeholder", async () => {
    const { session } = await startSession();
    upsert([
      {
        key: { remoteJid: JID, id: "poll-2", fromMe: false },
        messageTimestamp: 1000,
        messageStubType: 2, // CIPHERTEXT
      },
    ]);
    upsert([
      {
        key: { remoteJid: JID, id: "poll-2", fromMe: false },
        messageTimestamp: 1000,
        message: { pollCreationMessage: { name: "Sim ou não?" } },
      },
    ]);
    expect(session.getStore().getMessageById(JID, "poll-2")?.text).toBe(
      "📊 Enquete: Sim ou não?",
    );
  });
});
