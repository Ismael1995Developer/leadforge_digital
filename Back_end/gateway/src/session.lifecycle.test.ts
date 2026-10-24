/**
 * Ciclo de vida da sessão: concorrência, geração, timers e erros definitivos.
 *
 * O Baileys inteiro é mockado — nenhum teste abre socket, toca a rede ou lê
 * credenciais de verdade. Cada teste roda numa pasta temporária própria, então
 * o reset de uma sessão nunca mexe na de outra.
 */

import { EventEmitter } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const hoisted = vi.hoisted(() => {
  // `env.ts` exige o token no import — definido antes do grafo de módulos subir.
  // (Sem imports aqui dentro: o callback roda antes dos imports do arquivo.)
  process.env.WPP_GATEWAY_TOKEN = "token-de-teste";
  delete process.env.WPP_SYNC_WEBHOOK_URL;
  delete process.env.WPP_FLOW_WEBHOOK_URL;
  return {
    makeWASocket: vi.fn(),
    fetchLatestBaileysVersion: vi.fn(),
    saveCreds: vi.fn(async () => undefined),
    logs: [] as Array<{ level: string; args: unknown[] }>,
    // Mesmos valores do enum DisconnectReason do Baileys instalado.
    disconnectReason: {
      connectionClosed: 428,
      connectionLost: 408,
      connectionReplaced: 440,
      timedOut: 408,
      loggedOut: 401,
      badSession: 500,
      restartRequired: 515,
      multideviceMismatch: 411,
      forbidden: 403,
      unavailableService: 503,
    },
  };
});

const DISCONNECT_REASON = hoisted.disconnectReason;

vi.mock("@whiskeysockets/baileys", () => ({
  default: (...args: unknown[]) => hoisted.makeWASocket(...args),
  Browsers: {
    macOS: (browser: string) => ["Mac OS", browser, "14.4.1"],
    ubuntu: (browser: string) => ["Ubuntu", browser, "22.04.4"],
    appropriate: (browser: string) => ["Ubuntu", browser, "6.8.0-fake-kernel"],
  },
  DisconnectReason: hoisted.disconnectReason,
  downloadMediaMessage: vi.fn(),
  fetchLatestBaileysVersion: (...args: unknown[]) =>
    hoisted.fetchLatestBaileysVersion(...args),
  useMultiFileAuthState: vi.fn(async () => ({
    state: { creds: {}, keys: {} },
    saveCreds: hoisted.saveCreds,
  })),
}));

vi.mock("./logger", () => {
  const record =
    (level: string) =>
    (...args: unknown[]) =>
      hoisted.logs.push({ level, args });
  return {
    logger: {
      debug: record("debug"),
      info: record("info"),
      warn: record("warn"),
      error: record("error"),
    },
    baileysLogger: {
      debug: record("baileys"),
      info: record("baileys"),
      warn: record("baileys"),
      error: record("baileys"),
      child: () => ({
        debug: record("baileys"),
        info: record("baileys"),
        warn: record("baileys"),
        error: record("baileys"),
      }),
      level: "silent",
    },
  };
});

import { WaSession } from "./session";

/** Socket falso com o mesmo formato de barramento de eventos do Baileys. */
interface FakeSocket {
  ev: {
    on: (event: string, handler: (arg: unknown) => void) => void;
    off: (event: string, handler: (arg: unknown) => void) => void;
    removeAllListeners: (event: string) => void;
  };
  end: ReturnType<typeof vi.fn>;
  logout: ReturnType<typeof vi.fn>;
  user: { id: string };
  emitConnection: (update: Record<string, unknown>) => void;
  connectionListeners: () => number;
}

function createFakeSocket(): FakeSocket {
  const bus = new EventEmitter();
  bus.setMaxListeners(50);
  return {
    ev: {
      on: (event, handler) => void bus.on(event, handler),
      off: (event, handler) => void bus.off(event, handler),
      removeAllListeners: (event) => void bus.removeAllListeners(event),
    },
    end: vi.fn(),
    logout: vi.fn(async () => undefined),
    user: { id: "5554999999999:12@s.whatsapp.net" },
    emitConnection: (update) => void bus.emit("connection.update", update),
    connectionListeners: () => bus.listenerCount("connection.update"),
  };
}

/** Erro no formato Boom que o Baileys entrega em `lastDisconnect.error`. */
function boom(statusCode: number): { output: { statusCode: number } } {
  return { output: { statusCode } };
}

function closeWith(statusCode: number): Record<string, unknown> {
  return { connection: "close", lastDisconnect: { error: boom(statusCode) } };
}

let tmpRoot: string;
let sockets: FakeSocket[];

beforeEach(() => {
  vi.useFakeTimers();
  hoisted.logs.length = 0;
  sockets = [];
  tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "wpp-session-"));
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
  vi.useRealTimers();
  fs.rmSync(tmpRoot, { recursive: true, force: true });
});

function newSession(id = "particular"): WaSession {
  return new WaSession(id, tmpRoot);
}

describe("versão e browser anunciados no handshake", () => {
  it("passa a versão resolvida e o browser macOS/Desktop ao socket", async () => {
    const session = newSession();

    await session.start();

    const options = hoisted.makeWASocket.mock.calls[0]?.[0] as {
      version?: number[];
      browser?: string[];
    };
    expect(options.version).toEqual([2, 3000, 9999999]);
    expect(options.browser).toEqual(["Mac OS", "Desktop", "14.4.1"]);
  });

  it("sobe com o default do Baileys quando a checagem de versão não responde", async () => {
    // `fetchLatestBaileysVersion` pendurada: o withTimeout precisa desistir e o
    // socket subir sem `version` — nunca com uma versão antiga fixa no código.
    hoisted.fetchLatestBaileysVersion.mockImplementation(
      () => new Promise(() => undefined),
    );
    const session = newSession();

    const starting = session.start();
    await vi.advanceTimersByTimeAsync(30_000);
    await starting;

    const options = hoisted.makeWASocket.mock.calls[0]?.[0] as {
      version?: number[];
    };
    expect(options.version).toBeUndefined();
    expect(hoisted.makeWASocket).toHaveBeenCalledTimes(1);
  });
});

describe("concorrência por sessão", () => {
  it("duas chamadas simultâneas de start criam somente um socket", async () => {
    const session = newSession();

    const [a, b] = await Promise.all([session.start(), session.start()]);

    expect(hoisted.makeWASocket).toHaveBeenCalledTimes(1);
    expect(a.status).toBe("connecting");
    expect(b.status).toBe("connecting");
  });

  it("múltiplas leituras de status não iniciam novas conexões", async () => {
    const session = newSession();
    await session.start();

    for (let i = 0; i < 10; i++) session.state();
    await vi.advanceTimersByTimeAsync(30_000);

    expect(hoisted.makeWASocket).toHaveBeenCalledTimes(1);
  });

  it("start com a sessão já conectada não abre outro socket", async () => {
    const session = newSession();
    await session.start();
    sockets[0]?.emitConnection({ connection: "open" });

    await session.start();

    expect(hoisted.makeWASocket).toHaveBeenCalledTimes(1);
    expect(session.state().status).toBe("connected");
  });
});

describe("geração da sessão", () => {
  it("ignora callback de socket de geração antiga", async () => {
    const session = newSession();
    await session.start();
    const stale = sockets[0];
    stale?.emitConnection(closeWith(DISCONNECT_REASON.connectionClosed));

    // Nova tentativa (geração nova) — o socket velho continua tentando falar.
    await vi.advanceTimersByTimeAsync(5000);
    expect(hoisted.makeWASocket).toHaveBeenCalledTimes(2);
    stale?.emitConnection({ connection: "open" });

    expect(session.state().status).not.toBe("connected");
  });

  it("solta os listeners do socket substituído", async () => {
    const session = newSession();
    await session.start();
    const first = sockets[0];
    expect(first?.connectionListeners()).toBe(1);

    first?.emitConnection(closeWith(DISCONNECT_REASON.connectionClosed));
    await vi.advanceTimersByTimeAsync(5000);

    expect(first?.connectionListeners()).toBe(0);
    expect(first?.end).toHaveBeenCalled();
  });
});

describe("erros definitivos (não repetir)", () => {
  it("405 não agenda reconexão automática", async () => {
    const session = newSession();
    await session.start();

    sockets[0]?.emitConnection(closeWith(405));
    await vi.advanceTimersByTimeAsync(10 * 60 * 1000);

    expect(hoisted.makeWASocket).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("405 muda o estado para error com código e mensagem próprios", async () => {
    const session = newSession();
    await session.start();

    sockets[0]?.emitConnection(closeWith(405));

    const state = session.state();
    expect(state.status).toBe("error");
    expect(state.error).toEqual({
      code: "WA_CONNECTION_405",
      message:
        "O WhatsApp recusou o registro do dispositivo antes da geração do QR.",
      retryable: false,
    });
  });

  it("expõe o erro pela mesma API de status que o painel consulta", async () => {
    const session = newSession();
    await session.start();
    sockets[0]?.emitConnection(closeWith(405));

    const payload = JSON.parse(JSON.stringify({ state: session.state() })) as {
      state: { status: string; error?: { code: string; retryable: boolean } };
    };

    expect(payload.state.status).toBe("error");
    expect(payload.state.error?.code).toBe("WA_CONNECTION_405");
    expect(payload.state.error?.retryable).toBe(false);
  });

  it("logout confirmado pelo WhatsApp (401) também para sem repetir", async () => {
    const session = newSession();
    await session.start();

    sockets[0]?.emitConnection(closeWith(DISCONNECT_REASON.loggedOut));
    await vi.advanceTimersByTimeAsync(10 * 60 * 1000);

    expect(session.state().error?.code).toBe("WA_LOGGED_OUT");
    expect(hoisted.makeWASocket).toHaveBeenCalledTimes(1);
  });
});

describe("erros temporários (backoff)", () => {
  it("428 cria somente um timer de backoff, mesmo com closes repetidos", async () => {
    const session = newSession();
    await session.start();

    sockets[0]?.emitConnection(closeWith(DISCONNECT_REASON.connectionClosed));
    sockets[0]?.emitConnection(closeWith(DISCONNECT_REASON.connectionClosed));
    sockets[0]?.emitConnection(closeWith(DISCONNECT_REASON.connectionClosed));

    expect(vi.getTimerCount()).toBe(1);
    expect(session.state().status).toBe("connecting");
  });

  it("503 reconecta uma vez por queda", async () => {
    const session = newSession();
    await session.start();

    sockets[0]?.emitConnection(closeWith(DISCONNECT_REASON.unavailableService));
    await vi.advanceTimersByTimeAsync(5000);

    expect(hoisted.makeWASocket).toHaveBeenCalledTimes(2);
  });

  it("desiste depois do limite e explica o motivo no estado", async () => {
    const session = newSession();
    await session.start();

    // Backoff exponencial com teto de 60s: cada queda leva à tentativa
    // seguinte, até estourar MAX_AUTO_RECONNECT_ATTEMPTS.
    const backoffMs = [2500, 5000, 10_000, 20_000, 40_000, 60_000];
    for (const delay of backoffMs) {
      sockets[sockets.length - 1]?.emitConnection(
        closeWith(DISCONNECT_REASON.connectionClosed),
      );
      expect(session.state().status).toBe("connecting");
      await vi.advanceTimersByTimeAsync(delay + 1);
    }
    // Queda seguinte já passa do limite de tentativas automáticas.
    sockets[sockets.length - 1]?.emitConnection(
      closeWith(DISCONNECT_REASON.connectionClosed),
    );

    const state = session.state();
    expect(state.status).toBe("error");
    expect(state.error?.code).toBe("WA_RECONNECT_EXHAUSTED");
    expect(state.error?.retryable).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
    expect(hoisted.makeWASocket).toHaveBeenCalledTimes(backoffMs.length + 1);
  });

  it("515 (restart pedido após o pareamento) reconecta sem gastar tentativa", async () => {
    const session = newSession();
    await session.start();

    sockets[0]?.emitConnection(closeWith(DISCONNECT_REASON.restartRequired));
    await vi.advanceTimersByTimeAsync(1000);
    sockets[1]?.emitConnection({ connection: "open" });

    expect(hoisted.makeWASocket).toHaveBeenCalledTimes(2);
    expect(session.state().status).toBe("connected");
  });
});

describe("transições de estado", () => {
  it("evento de QR muda o estado para qr_ready", async () => {
    const session = newSession();
    await session.start();

    sockets[0]?.emitConnection({ qr: "codigo-qr-falso" });

    const state = session.state();
    expect(state.status).toBe("qr_ready");
    expect(state.qr).toBe("codigo-qr-falso");
  });

  it("evento de conexão muda o estado para connected e limpa o QR", async () => {
    const session = newSession();
    await session.start();
    sockets[0]?.emitConnection({ qr: "codigo-qr-falso" });

    sockets[0]?.emitConnection({ connection: "open" });

    const state = session.state();
    expect(state.status).toBe("connected");
    expect(state.qr).toBeUndefined();
    expect(state.phone).toBe("5554999999999");
  });

  it("tentativa sem QR nem erro vira QR_GENERATION_TIMEOUT (encerra o spinner)", async () => {
    const session = newSession();
    await session.start();

    // Socket mudo: nem QR, nem conexão, nem close.
    await vi.advanceTimersByTimeAsync(60_000);

    const state = session.state();
    expect(state.status).toBe("error");
    expect(state.error?.code).toBe("QR_GENERATION_TIMEOUT");
    expect(state.error?.retryable).toBe(true);
  });
});

describe("reset", () => {
  it("cancela o timer de reconexão anterior e sobe um único socket", async () => {
    const session = newSession();
    await session.start();
    sockets[0]?.emitConnection(closeWith(DISCONNECT_REASON.connectionClosed));
    expect(vi.getTimerCount()).toBe(1); // backoff pendente

    const resetting = session.reset();
    await vi.advanceTimersByTimeAsync(0);
    sockets[sockets.length - 1]?.emitConnection({ qr: "qr-do-reset" });
    const state = await resetting;

    // 1 do start inicial + 1 do reset. O timer velho não abriu um terceiro.
    expect(hoisted.makeWASocket).toHaveBeenCalledTimes(2);
    expect(state.status).toBe("qr_ready");

    await vi.advanceTimersByTimeAsync(120_000);
    expect(hoisted.makeWASocket).toHaveBeenCalledTimes(2);
  });

  it("resets concorrentes compartilham o mesmo fluxo", async () => {
    const session = newSession();
    await session.start();

    const a = session.reset();
    const b = session.reset();
    await vi.advanceTimersByTimeAsync(0);
    sockets[sockets.length - 1]?.emitConnection({ qr: "qr-do-reset" });
    const [first, second] = await Promise.all([a, b]);

    expect(hoisted.makeWASocket).toHaveBeenCalledTimes(2);
    expect(first.status).toBe("qr_ready");
    expect(second.status).toBe("qr_ready");
  });

  it("responde com QR_GENERATION_TIMEOUT quando o QR não chega", async () => {
    const session = newSession();

    const resetting = session.reset();
    await vi.advanceTimersByTimeAsync(120_000);
    const state = await resetting;

    expect(state.status).toBe("error");
    expect(state.error?.code).toBe("QR_GENERATION_TIMEOUT");
  });

  it("sai de um 405 quando o reset consegue o QR", async () => {
    const session = newSession();
    await session.start();
    sockets[0]?.emitConnection(closeWith(405));
    expect(session.state().status).toBe("error");

    const resetting = session.reset();
    await vi.advanceTimersByTimeAsync(0);
    sockets[sockets.length - 1]?.emitConnection({ qr: "qr-novo" });
    const state = await resetting;

    expect(state.status).toBe("qr_ready");
    expect(state.error).toBeUndefined();
  });

  it("reset de particular não afeta solar, marketing nem myfamily", async () => {
    const particular = newSession("particular");
    const outras = ["solar", "marketing", "myfamily"].map((id) => newSession(id));
    await Promise.all([particular.start(), ...outras.map((s) => s.start())]);
    for (const session of outras) {
      fs.writeFileSync(path.join(tmpRoot, session.id, "creds.json"), "{}");
    }
    const socketsDasOutras = sockets.slice(1);
    for (const socket of socketsDasOutras) socket.emitConnection({ connection: "open" });

    const resetting = particular.reset();
    await vi.advanceTimersByTimeAsync(0);
    sockets[sockets.length - 1]?.emitConnection({ qr: "qr-do-particular" });
    await resetting;

    for (const session of outras) {
      expect(fs.existsSync(path.join(tmpRoot, session.id, "creds.json"))).toBe(true);
      expect(session.state().status).toBe("connected");
    }
    for (const socket of socketsDasOutras) expect(socket.end).not.toHaveBeenCalled();
  });
});

describe("logout", () => {
  it("cancela o timer de reconexão pendente (nenhum socket depois)", async () => {
    const session = newSession();
    await session.start();
    sockets[0]?.emitConnection(closeWith(DISCONNECT_REASON.connectionClosed));

    await session.logout();
    await vi.advanceTimersByTimeAsync(10 * 60 * 1000);

    expect(hoisted.makeWASocket).toHaveBeenCalledTimes(1);
    expect(session.state().status).toBe("disconnected");
    expect(vi.getTimerCount()).toBe(0);
  });

  it("preserva o nome exibido configurado para a conta", async () => {
    const session = newSession();
    session.setConfig({ displayName: "Atendimento LeadForge" });

    await session.logout();

    expect(session.getConfig().displayName).toBe("Atendimento LeadForge");
  });
});

describe("shutdown", () => {
  it("solta socket e timers no encerramento do processo", async () => {
    const session = newSession();
    await session.start();
    sockets[0]?.emitConnection(closeWith(DISCONNECT_REASON.connectionClosed));

    session.shutdown();
    await vi.advanceTimersByTimeAsync(10 * 60 * 1000);

    expect(vi.getTimerCount()).toBe(0);
    expect(hoisted.makeWASocket).toHaveBeenCalledTimes(1);
    expect(sockets[0]?.end).toHaveBeenCalled();
  });
});

describe("higiene dos logs", () => {
  it("não registra QR, token nem credenciais", async () => {
    const session = newSession();
    await session.start();
    sockets[0]?.emitConnection({ qr: "QR-SECRETO-NAO-LOGAR" });
    sockets[0]?.emitConnection(closeWith(405));

    const dump = JSON.stringify(hoisted.logs);
    expect(dump).not.toContain("QR-SECRETO-NAO-LOGAR");
    expect(dump).not.toContain("token-de-teste");
    expect(dump).not.toContain("creds");
    // ...mas a versão resolvida (informação útil, não sensível) aparece.
    expect(dump).toContain("2.3000.9999999");
  });
});
