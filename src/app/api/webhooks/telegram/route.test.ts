/**
 * Borda HTTP do webhook do Telegram: segredo, tamanho e formato do corpo, e
 * o código de resposta que o Telegram recebe. O tratamento do update em si
 * (vínculo, resposta) é coberto em `lib/telegram/webhook.integration.test.ts`;
 * aqui `handleTelegramUpdate` é substituído para isolar a borda.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

vi.mock("@backend/lib/observability/logger", () => ({
  logWarn: vi.fn(),
  logError: vi.fn(),
}));
vi.mock("@backend/lib/telegram/webhook", async (importOriginal) => {
  const real =
    await importOriginal<typeof import("@backend/lib/telegram/webhook")>();
  return { ...real, handleTelegramUpdate: vi.fn() };
});

import { logError } from "@backend/lib/observability/logger";
import {
  handleTelegramUpdate,
  TELEGRAM_MAX_BODY_BYTES,
} from "@backend/lib/telegram/webhook";
import { POST } from "./route";

const SECRET = "segredo_de-teste_123";
const URL_WEBHOOK = "http://localhost/api/webhooks/telegram";
const UPDATE = {
  update_id: 1,
  message: { message_id: 1, chat: { id: 42, type: "private" }, text: "/start" },
};

function post(
  body: BodyInit | null,
  headers: Record<string, string> = {
    "x-telegram-bot-api-secret-token": SECRET,
  },
) {
  return POST(
    new NextRequest(URL_WEBHOOK, {
      method: "POST",
      headers: { "content-type": "application/json", ...headers },
      body,
      ...(body instanceof ReadableStream ? { duplex: "half" } : {}),
    } as ConstructorParameters<typeof NextRequest>[1]),
  );
}

beforeEach(() => {
  vi.stubEnv("TELEGRAM_WEBHOOK_SECRET", SECRET);
  vi.stubEnv("TELEGRAM_BOT_USERNAME", "@LeadForgeBot");
  vi.mocked(handleTelegramUpdate).mockReset();
  vi.mocked(handleTelegramUpdate).mockResolvedValue({
    outcome: "help",
    replied: true,
  });
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.mocked(logError).mockClear();
});

describe("POST /api/webhooks/telegram — segredo", () => {
  it("sem TELEGRAM_WEBHOOK_SECRET: 503 (desligado), nada processado", async () => {
    vi.stubEnv("TELEGRAM_WEBHOOK_SECRET", "");
    const res = await post(JSON.stringify(UPDATE));
    expect(res.status).toBe(503);
    expect(handleTelegramUpdate).not.toHaveBeenCalled();
  });

  it("segredo configurado fora do formato do Telegram: 503", async () => {
    vi.stubEnv("TELEGRAM_WEBHOOK_SECRET", "tem espaço");
    const res = await post(JSON.stringify(UPDATE), {
      "x-telegram-bot-api-secret-token": "tem espaço",
    });
    expect(res.status).toBe(503);
  });

  it("header ausente ou errado: 401, nada processado", async () => {
    expect((await post(JSON.stringify(UPDATE), {})).status).toBe(401);
    expect(
      (
        await post(JSON.stringify(UPDATE), {
          "x-telegram-bot-api-secret-token": `${SECRET}x`,
        })
      ).status,
    ).toBe(401);
    expect(handleTelegramUpdate).not.toHaveBeenCalled();
  });

  it("a resposta de recusa nunca ecoa o segredo", async () => {
    const res = await post(JSON.stringify(UPDATE), {
      "x-telegram-bot-api-secret-token": "errado",
    });
    expect(await res.text()).not.toContain(SECRET);
  });

  it("não depende da chave do n8n", async () => {
    vi.stubEnv("LEADFORGE_N8N_API_KEY", "");
    const res = await post(JSON.stringify(UPDATE));
    expect(res.status).toBe(200);
    expect(handleTelegramUpdate).toHaveBeenCalledTimes(1);
  });
});

describe("POST /api/webhooks/telegram — corpo", () => {
  it("update válido: entregue ao handler, com o @ do bot normalizado", async () => {
    const res = await post(JSON.stringify(UPDATE));
    expect(res.status).toBe(200);
    expect(handleTelegramUpdate).toHaveBeenCalledWith(UPDATE, {
      botUsername: "LeadForgeBot",
    });
  });

  it("JSON inválido: 200 (o Telegram não repete) e nada processado", async () => {
    const res = await post("{isto não é json");
    expect(res.status).toBe(200);
    expect(handleTelegramUpdate).not.toHaveBeenCalled();
  });

  it("acima do teto declarado: 200 e ignorado", async () => {
    const res = await post(JSON.stringify(UPDATE), {
      "x-telegram-bot-api-secret-token": SECRET,
      "content-length": String(TELEGRAM_MAX_BODY_BYTES + 1),
    });
    expect(res.status).toBe(200);
    expect(handleTelegramUpdate).not.toHaveBeenCalled();
  });

  it("acima do teto sem tamanho declarado: para de ler e ignora", async () => {
    const pedaco = new Uint8Array(64 * 1024).fill(32);
    let enviados = 0;
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (enviados++ < 10) controller.enqueue(pedaco);
        else controller.close();
      },
    });
    const res = await post(stream);
    expect(res.status).toBe(200);
    expect(handleTelegramUpdate).not.toHaveBeenCalled();
    // Parou antes de consumir o corpo inteiro (10 pedaços de 64 KB).
    expect(enviados).toBeLessThan(10);
  });

  it("falha técnica no tratamento: 500 para o Telegram reentregar, sem detalhe", async () => {
    vi.mocked(handleTelegramUpdate).mockRejectedValueOnce(
      new Error("banco fora do ar"),
    );
    const res = await post(JSON.stringify(UPDATE));
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({
      ok: false,
      error: "Erro interno do servidor.",
    });
    expect(logError).toHaveBeenCalledTimes(1);
  });
});
