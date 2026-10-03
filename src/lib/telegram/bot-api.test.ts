import { afterEach, describe, expect, it, vi } from "vitest";
import {
  callTelegram,
  sendTelegramMessage,
  takeTelegramGuardAttempts,
  type TelegramFetch,
} from "./bot-api";

const TOKEN = "123456:TOKEN-DE-TESTE";

function respond(body: unknown, status = 200): TelegramFetch {
  return vi.fn(
    async () =>
      new Response(JSON.stringify(body), {
        status,
        headers: { "content-type": "application/json" },
      }),
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("trava de rede em teste", () => {
  it("sem transporte injetado, nenhuma conexão sai — nem pelo fetch global", async () => {
    const globalFetch = vi.fn();
    vi.stubGlobal("fetch", globalFetch);

    const res = await sendTelegramMessage("42", "oi", { token: TOKEN });

    expect(res.ok).toBe(false);
    expect(globalFetch).not.toHaveBeenCalled();
    // A tentativa fica registrada — é o que reprova um teste esquecido.
    expect(takeTelegramGuardAttempts()).toEqual(["sendMessage"]);
  });

  it("o setup tira o token do .env deste processo", () => {
    expect(process.env.TELEGRAM_BOT_TOKEN).toBe("");
  });
});

describe("callTelegram", () => {
  it("POST JSON no método certo; resultado do ok:true", async () => {
    const fetchImpl = respond({ ok: true, result: { message_id: 9 } });

    const res = await sendTelegramMessage("42", "olá", {
      token: TOKEN,
      fetchImpl,
    });

    expect(res).toEqual({ ok: true, result: { message_id: 9 } });
    const [url, init] = vi.mocked(fetchImpl).mock.calls[0];
    expect(url).toBe(`https://api.telegram.org/bot${TOKEN}/sendMessage`);
    expect(init.method).toBe("POST");
    expect(JSON.parse(init.body as string)).toEqual({
      chat_id: "42",
      text: "olá",
    });
  });

  it("erro da Bot API vira resultado tipado, com código e retry_after", async () => {
    const bloqueado = await callTelegram(
      "sendMessage",
      {},
      {
        token: TOKEN,
        fetchImpl: respond(
          {
            ok: false,
            error_code: 403,
            description: "Forbidden: bot was blocked by the user",
          },
          403,
        ),
      },
    );
    expect(bloqueado).toEqual({
      ok: false,
      error: "Forbidden: bot was blocked by the user",
      errorCode: 403,
    });

    const limitado = await callTelegram(
      "sendMessage",
      {},
      {
        token: TOKEN,
        fetchImpl: respond(
          {
            ok: false,
            error_code: 429,
            description: "Too Many Requests",
            parameters: { retry_after: 7 },
          },
          429,
        ),
      },
    );
    expect(limitado).toMatchObject({
      ok: false,
      errorCode: 429,
      retryAfter: 7,
    });
  });

  it("resposta que não é JSON: erro pelo status HTTP", async () => {
    const fetchImpl: TelegramFetch = vi.fn(
      async () => new Response("<html>bad gateway</html>", { status: 502 }),
    );
    const res = await callTelegram(
      "sendMessage",
      {},
      { token: TOKEN, fetchImpl },
    );
    expect(res).toEqual({ ok: false, error: "HTTP 502", errorCode: 502 });
  });

  it("falha de rede nunca devolve a mensagem crua — ela pode ter o token", async () => {
    const fetchImpl: TelegramFetch = vi.fn(async () => {
      throw new Error(
        `connect ECONNREFUSED https://api.telegram.org/bot${TOKEN}/x`,
      );
    });
    const res = await callTelegram(
      "sendMessage",
      {},
      { token: TOKEN, fetchImpl },
    );
    expect(res.ok).toBe(false);
    expect(JSON.stringify(res)).not.toContain(TOKEN);
  });

  it("tempo esgotado aborta a chamada", async () => {
    const fetchImpl: TelegramFetch = vi.fn(
      (_url, init) =>
        new Promise<Response>((_, reject) => {
          init.signal?.addEventListener("abort", () =>
            reject(new Error("aborted")),
          );
        }),
    );
    const res = await callTelegram(
      "sendMessage",
      {},
      { token: TOKEN, fetchImpl, timeoutMs: 10 },
    );
    expect(res).toEqual({
      ok: false,
      error: "Tempo esgotado ao falar com a Bot API.",
    });
  });

  it("sem token não chama ninguém", async () => {
    const fetchImpl = respond({ ok: true, result: true });
    const res = await callTelegram("getMe", {}, { token: null, fetchImpl });
    expect(res).toEqual({
      ok: false,
      error: "TELEGRAM_BOT_TOKEN não configurado.",
    });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("texto acima de 4096 é cortado no teto do Telegram", async () => {
    const fetchImpl = respond({ ok: true, result: {} });
    await sendTelegramMessage("42", "x".repeat(5000), {
      token: TOKEN,
      fetchImpl,
    });
    const body = JSON.parse(
      vi.mocked(fetchImpl).mock.calls[0][1].body as string,
    );
    expect(body.text).toHaveLength(4096);
  });
});
