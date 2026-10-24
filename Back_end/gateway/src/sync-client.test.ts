import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { WaChat, WaMessage } from "./types";

// `logLevel` é usado pelo logger, que o SyncClient importa para avisar quando
// um lote não chega ao Postgres — sem ele o pino recusa a inicialização.
vi.mock("./env", () => ({
  env: {
    syncWebhookUrl: undefined as string | undefined,
    syncWebhookSecret: undefined as string | undefined,
    logLevel: "silent",
    baileysLogLevel: "silent",
  },
}));

const FLUSH_IDLE_MS = 400;
const FLUSH_MAX_WAIT_MS = 2000;
const FLUSH_MAX_ITEMS = 300;
const RETRY_BASE_MS = 2000;

interface MutableEnv {
  syncWebhookUrl: string | undefined;
  syncWebhookSecret: string | undefined;
}

/** O `env` real é `as const` (readonly); a versão mockada aqui não é, mas o
 *  TS ainda resolve o tipo importado pelo módulo original — cast local. */
async function setSyncEnv(url: string | undefined, secret: string | undefined): Promise<void> {
  const mod = await import("./env");
  const env = mod.env as unknown as MutableEnv;
  env.syncWebhookUrl = url;
  env.syncWebhookSecret = secret;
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

describe("SyncClient", () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(async () => {
    vi.useFakeTimers();
    fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    await setSyncEnv(undefined, undefined);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("não chama fetch quando WPP_SYNC_WEBHOOK_URL/SECRET não estão configurados", async () => {
    const { SyncClient } = await import("./sync-client");
    const client = new SyncClient("marketing");
    client.enqueueMessage(makeMessage());
    await vi.advanceTimersByTimeAsync(FLUSH_MAX_WAIT_MS + 100);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("agrupa múltiplos enqueues dentro da janela de inatividade num único POST", async () => {
    await setSyncEnv("http://localhost:9/wa-sync", "segredo");
    const { SyncClient } = await import("./sync-client");
    const client = new SyncClient("marketing");

    client.enqueueMessage(makeMessage({ id: "msg-1" }));
    client.enqueueChat(makeChat());
    client.enqueueMessage(makeMessage({ id: "msg-2" }));

    await vi.advanceTimersByTimeAsync(FLUSH_IDLE_MS + 50);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("http://localhost:9/wa-sync");
    expect(init.headers).toMatchObject({ "x-wpp-sync-secret": "segredo" });
    const body = JSON.parse(init.body as string);
    expect(body.account).toBe("marketing");
    expect(body.messages).toHaveLength(2);
    expect(body.chats).toHaveLength(1);
  });

  it("deduplica por id — reenfileirar a mesma mensagem antes do flush manda só a última versão", async () => {
    await setSyncEnv("http://localhost:9/wa-sync", "segredo");
    const { SyncClient } = await import("./sync-client");
    const client = new SyncClient("marketing");

    client.enqueueMessage(makeMessage({ id: "msg-1", ackStatus: 2 }));
    client.enqueueMessage(makeMessage({ id: "msg-1", ackStatus: 4 }));
    await vi.advanceTimersByTimeAsync(FLUSH_IDLE_MS + 50);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const body = JSON.parse((fetchMock.mock.calls[0]?.[1] as RequestInit).body as string);
    expect(body.messages).toHaveLength(1);
    expect(body.messages[0].ackStatus).toBe(4);
  });

  it("dá flush imediato ao atingir o teto de itens, sem esperar a inatividade", async () => {
    await setSyncEnv("http://localhost:9/wa-sync", "segredo");
    const { SyncClient } = await import("./sync-client");
    const client = new SyncClient("marketing");

    for (let i = 0; i < FLUSH_MAX_ITEMS; i++) {
      client.enqueueMessage(makeMessage({ id: `msg-${i}` }));
    }
    // Sem avançar o timer de inatividade — o flush deve ter disparado pelo teto de tamanho.
    await vi.advanceTimersByTimeAsync(0);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const body = JSON.parse((fetchMock.mock.calls[0]?.[1] as RequestInit).body as string);
    expect(body.messages).toHaveLength(FLUSH_MAX_ITEMS);
  });

  it("nunca lança erro quando o fetch falha (best-effort)", async () => {
    await setSyncEnv("http://localhost:9/wa-sync", "segredo");
    fetchMock.mockRejectedValue(new Error("offline"));
    const { SyncClient } = await import("./sync-client");
    const client = new SyncClient("marketing");

    client.enqueueMessage(makeMessage());
    await expect(vi.advanceTimersByTimeAsync(FLUSH_IDLE_MS + 50)).resolves.not.toThrow();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("fatia um snapshot grande em vários POSTs em vez de um corpo único gigante", async () => {
    await setSyncEnv("http://localhost:9/wa-sync", "segredo");
    const { SyncClient } = await import("./sync-client");
    const client = new SyncClient("marketing");

    // 1 conversa + 700 mensagens de histórico = 3 lotes (300/300/101).
    const messages = Array.from({ length: 700 }, (_, i) =>
      makeMessage({ id: `msg-${i}` }),
    );
    client.enqueueSnapshot([makeChat()], [], [messages]);
    await vi.advanceTimersByTimeAsync(FLUSH_IDLE_MS + 50);

    expect(fetchMock).toHaveBeenCalledTimes(3);
    const bodies = fetchMock.mock.calls.map((call) =>
      JSON.parse((call[1] as RequestInit).body as string),
    );
    for (const body of bodies) {
      const items =
        body.contacts.length +
        body.chats.length +
        body.messages.length +
        body.deletedChatJids.length;
      expect(items).toBeLessThanOrEqual(FLUSH_MAX_ITEMS);
    }
    // Nada se perde no fatiamento, e a conversa vai antes das mensagens dela.
    expect(bodies[0].chats).toHaveLength(1);
    expect(bodies.reduce((sum, b) => sum + b.messages.length, 0)).toBe(700);
    const ids = new Set(bodies.flatMap((b) => b.messages.map((m: { id: string }) => m.id)));
    expect(ids.size).toBe(700);
  });

  it("retenta o lote que falhou em vez de descartá-lo", async () => {
    await setSyncEnv("http://localhost:9/wa-sync", "segredo");
    fetchMock.mockRejectedValueOnce(new Error("Next.js reiniciando"));
    const { SyncClient } = await import("./sync-client");
    const client = new SyncClient("marketing");

    client.enqueueMessage(makeMessage({ id: "msg-1" }));
    await vi.advanceTimersByTimeAsync(FLUSH_IDLE_MS + 50);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(RETRY_BASE_MS + 50);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const body = JSON.parse((fetchMock.mock.calls[1]?.[1] as RequestInit).body as string);
    expect(body.messages).toHaveLength(1);
    expect(body.messages[0].id).toBe("msg-1");
  });

  it("trata resposta HTTP de erro (ex.: segredo errado) como falha, não como sucesso", async () => {
    await setSyncEnv("http://localhost:9/wa-sync", "segredo-errado");
    fetchMock.mockResolvedValue(new Response(null, { status: 401 }));
    const { SyncClient } = await import("./sync-client");
    const client = new SyncClient("marketing");

    client.enqueueMessage(makeMessage({ id: "msg-1" }));
    await vi.advanceTimersByTimeAsync(FLUSH_IDLE_MS + 50);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // Continua na fila para a próxima tentativa — antes, um 401 silencioso
    // fazia o gateway achar que tinha sincronizado.
    await vi.advanceTimersByTimeAsync(RETRY_BASE_MS + 50);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("ingest() roteia message/chat/chat-deleted e ignora qr/status/presence", async () => {
    await setSyncEnv("http://localhost:9/wa-sync", "segredo");
    const { SyncClient } = await import("./sync-client");
    const client = new SyncClient("marketing");

    client.ingest({ type: "qr", qr: "abc" });
    client.ingest({ type: "message", message: makeMessage() });
    client.ingest({ type: "chat", chat: makeChat() });
    client.ingest({ type: "chat-deleted", chatId: "5554999999999@s.whatsapp.net" });

    await vi.advanceTimersByTimeAsync(FLUSH_IDLE_MS + 50);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const body = JSON.parse((fetchMock.mock.calls[0]?.[1] as RequestInit).body as string);
    expect(body.messages).toHaveLength(1);
    expect(body.chats).toHaveLength(1);
    expect(body.deletedChatJids).toEqual(["5554999999999@s.whatsapp.net"]);
  });
});
