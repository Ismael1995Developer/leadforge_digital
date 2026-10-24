/**
 * Webhook nativo do Telegram contra o Postgres real: do update ao vínculo e
 * à resposta. A Bot API é sempre um transporte INJETADO (`fetchImpl`) —
 * nenhum teste daqui alcança `api.telegram.org` (ver test/guard-telegram.ts).
 *
 * Como rodar localmente:
 *   npm run test -- telegram/webhook.integration
 */

import { randomInt, randomUUID } from "crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@backend/lib/observability/logger", () => ({
  logWarn: vi.fn(),
  logError: vi.fn(),
  logInfo: vi.fn(),
}));

import { prisma } from "@backend/lib/prisma";
import { logWarn } from "@backend/lib/observability/logger";
import { CHAT_RATE_LIMIT_MAX, generateTelegramLinkCode } from "./link";
import { LINK_REPLIES } from "./updates";
import type { TelegramFetch } from "./bot-api";
import {
  handleTelegramUpdate,
  resetTelegramUpdateMemory,
  type TelegramWebhookDeps,
} from "./webhook";

const BOT = "LeadForgeBot";
const createdUserIds: string[] = [];
const touchedChatIds: string[] = [];
let nextUpdateId = randomInt(1_000_000, 900_000_000);

async function novoUsuario() {
  const user = await prisma.user.create({
    data: {
      email: `telegram-webhook-${randomUUID()}@example.com`,
      password: "hash-de-teste-nao-real",
      name: "Usuário do webhook do Telegram",
      role: "colaborador",
      active: true,
    },
  });
  createdUserIds.push(user.id);
  return user;
}

function novoChat(): number {
  const id = randomInt(100_000_000, 2_000_000_000);
  touchedChatIds.push(String(id));
  return id;
}

function update(
  text: string | undefined,
  chatId: number,
  opts: { type?: string; updateId?: number } = {},
) {
  return {
    update_id: opts.updateId ?? nextUpdateId++,
    message: {
      message_id: 1,
      date: Math.floor(Date.now() / 1000),
      chat: { id: chatId, type: opts.type ?? "private" },
      ...(text === undefined ? {} : { text }),
    },
  };
}

function botApiOk(): TelegramFetch {
  return vi.fn(
    async () =>
      new Response(JSON.stringify({ ok: true, result: { message_id: 1 } }), {
        status: 200,
      }),
  );
}

/** Texto enviado na N-ésima chamada à Bot API. */
function enviado(fetchImpl: TelegramFetch, call = 0) {
  return JSON.parse(vi.mocked(fetchImpl).mock.calls[call][1].body as string);
}

async function chatDoUsuario(userId: string) {
  return (
    await prisma.user.findUniqueOrThrow({
      where: { id: userId },
      select: { telegramChatId: true },
    })
  ).telegramChatId;
}

async function falhasDoChat(chatId: number) {
  return (
    await prisma.telegramChatRateLimit.findUnique({
      where: { chatId: String(chatId) },
    })
  )?.failCount;
}

let deps: TelegramWebhookDeps;

beforeEach(() => {
  vi.stubEnv("TELEGRAM_BOT_TOKEN", "123456:TOKEN-DE-TESTE");
  resetTelegramUpdateMemory();
  deps = { botUsername: BOT, fetchImpl: botApiOk() };
});

afterEach(async () => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  vi.mocked(logWarn).mockClear();
  const userIds = createdUserIds.splice(0);
  if (userIds.length) {
    await prisma.telegramLinkToken.deleteMany({
      where: { userId: { in: userIds } },
    });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
  }
  const chatIds = touchedChatIds.splice(0);
  if (chatIds.length) {
    await prisma.telegramChatRateLimit.deleteMany({
      where: { chatId: { in: chatIds } },
    });
  }
});

describe("vínculo pelo webhook", () => {
  it("/vincular válido: conecta o chat ao dono do código e responde", async () => {
    const user = await novoUsuario();
    const { code } = await generateTelegramLinkCode(user.id);
    const chat = novoChat();

    const res = await handleTelegramUpdate(
      update(`/vincular ${code}`, chat),
      deps,
    );

    expect(res).toEqual({ outcome: "linked", replied: true });
    expect(await chatDoUsuario(user.id)).toBe(String(chat));
    expect(enviado(deps.fetchImpl!)).toEqual({
      chat_id: String(chat),
      text: LINK_REPLIES.linked,
    });
  });

  it("/start válido (deep link t.me/<bot>?start=): conecta igual", async () => {
    const user = await novoUsuario();
    const { code } = await generateTelegramLinkCode(user.id);
    const chat = novoChat();

    const res = await handleTelegramUpdate(
      update(`/start ${code}`, chat),
      deps,
    );

    expect(res.outcome).toBe("linked");
    expect(await chatDoUsuario(user.id)).toBe(String(chat));
  });

  it("/vincular com código inexistente: recusa, conta tentativa e explica", async () => {
    const chat = novoChat();

    const res = await handleTelegramUpdate(
      update("/vincular 000000", chat),
      deps,
    );

    expect(res).toEqual({ outcome: "link_failed", replied: true });
    expect(enviado(deps.fetchImpl!).text).toBe(LINK_REPLIES.invalid);
    expect(await falhasDoChat(chat)).toBe(1);
  });

  it("/start sem código e /vincular malformado: instrução, sem gastar tentativa", async () => {
    const chat = novoChat();

    const a = await handleTelegramUpdate(update("/start", chat), deps);
    const b = await handleTelegramUpdate(
      update("/vincular 12ab56", chat),
      deps,
    );

    expect(a.outcome).toBe("help");
    expect(b.outcome).toBe("help");
    expect(enviado(deps.fetchImpl!).text).toBe(LINK_REPLIES.help);
    expect(await falhasDoChat(chat)).toBeUndefined();
  });

  it("rate limit do chat continua valendo", async () => {
    const user = await novoUsuario();
    const { code } = await generateTelegramLinkCode(user.id);
    const chat = novoChat();
    for (let i = 0; i < CHAT_RATE_LIMIT_MAX; i++) {
      await handleTelegramUpdate(update("/vincular 000000", chat), deps);
    }

    const res = await handleTelegramUpdate(
      update(`/vincular ${code}`, chat),
      deps,
    );

    expect(res.outcome).toBe("link_failed");
    expect(enviado(deps.fetchImpl!, CHAT_RATE_LIMIT_MAX).text).toBe(
      LINK_REPLIES.rate_limited,
    );
    expect(await chatDoUsuario(user.id)).toBeNull();
  });
});

describe("reentrega do mesmo update", () => {
  it("duplicado imediato: tratado uma vez só, uma resposta só", async () => {
    const user = await novoUsuario();
    const { code } = await generateTelegramLinkCode(user.id);
    const chat = novoChat();
    const u = update(`/vincular ${code}`, chat);

    await handleTelegramUpdate(u, deps);
    const segunda = await handleTelegramUpdate(u, deps);

    expect(segunda).toEqual({ outcome: "duplicate", replied: false });
    expect(deps.fetchImpl).toHaveBeenCalledTimes(1);
    expect(await falhasDoChat(chat)).toBeUndefined();
  });

  it("reentrega depois de um restart: idempotente, sem contar como tentativa errada", async () => {
    const user = await novoUsuario();
    const { code } = await generateTelegramLinkCode(user.id);
    const chat = novoChat();
    const u = update(`/vincular ${code}`, chat);

    await handleTelegramUpdate(u, deps);
    resetTelegramUpdateMemory(); // o processo reiniciou
    const segunda = await handleTelegramUpdate(u, deps);

    expect(segunda.outcome).toBe("replay");
    expect(enviado(deps.fetchImpl!, 1).text).toBe(LINK_REPLIES.replay);
    expect(await falhasDoChat(chat)).toBeUndefined();
    expect(await chatDoUsuario(user.id)).toBe(String(chat));
  });

  it("o mesmo código vindo de OUTRO chat continua recusado", async () => {
    const user = await novoUsuario();
    const { code } = await generateTelegramLinkCode(user.id);
    const dono = novoChat();
    const outro = novoChat();

    await handleTelegramUpdate(update(`/vincular ${code}`, dono), deps);
    const res = await handleTelegramUpdate(
      update(`/vincular ${code}`, outro),
      deps,
    );

    expect(res.outcome).toBe("link_failed");
    expect(enviado(deps.fetchImpl!, 1).text).toBe(LINK_REPLIES.used);
    expect(await chatDoUsuario(user.id)).toBe(String(dono));
  });

  it("falha técnica: lança e o update NÃO fica marcado — a reentrega do Telegram completa", async () => {
    const user = await novoUsuario();
    const { code } = await generateTelegramLinkCode(user.id);
    const chat = novoChat();
    const u = update(`/vincular ${code}`, chat);
    vi.spyOn(prisma, "$transaction").mockRejectedValueOnce(
      new Error("banco fora do ar"),
    );

    await expect(handleTelegramUpdate(u, deps)).rejects.toThrow();
    expect(deps.fetchImpl).not.toHaveBeenCalled();

    const retry = await handleTelegramUpdate(u, deps);
    expect(retry.outcome).toBe("linked");
    expect(await chatDoUsuario(user.id)).toBe(String(chat));
  });
});

describe("o que o bot ignora", () => {
  it("grupo ou canal: não vincula nem responde, e o código continua valendo", async () => {
    const user = await novoUsuario();
    const { code } = await generateTelegramLinkCode(user.id);
    const grupo = -novoChat();
    touchedChatIds.push(String(grupo));

    for (const type of ["group", "supergroup", "channel"]) {
      const res = await handleTelegramUpdate(
        update(`/vincular ${code}`, grupo, { type }),
        deps,
      );
      expect(res).toEqual({ outcome: "ignored", replied: false });
    }

    expect(deps.fetchImpl).not.toHaveBeenCalled();
    expect(await chatDoUsuario(user.id)).toBeNull();
    const token = await prisma.telegramLinkToken.findFirstOrThrow({
      where: { userId: user.id },
    });
    expect(token.usedAt).toBeNull();
  });

  it("updates não suportados e texto comum: 'ignored', sem resposta", async () => {
    const chat = novoChat();
    const casos: unknown[] = [
      { update_id: nextUpdateId++, callback_query: { id: "1" } },
      {
        update_id: nextUpdateId++,
        edited_message: update("/start", chat).message,
      },
      update(undefined, chat), // foto, figurinha: mensagem sem texto
      update("olá, bot", chat),
      update("/vincular@OutroBot 123456", chat),
    ];

    for (const raw of casos) {
      expect(await handleTelegramUpdate(raw, deps)).toEqual({
        outcome: "ignored",
        replied: false,
      });
    }
    expect(deps.fetchImpl).not.toHaveBeenCalled();
  });

  it("payload com estrutura inválida: 'ignored'", async () => {
    for (const raw of [null, "texto", { foo: 1 }, { update_id: -1 }]) {
      expect(await handleTelegramUpdate(raw, deps)).toEqual({
        outcome: "ignored",
        replied: false,
      });
    }
    expect(deps.fetchImpl).not.toHaveBeenCalled();
  });
});

describe("falha da Bot API ao responder", () => {
  it("vínculo fica gravado; a falha vira aviso sem chat, código nem texto", async () => {
    const user = await novoUsuario();
    const { code } = await generateTelegramLinkCode(user.id);
    const chat = novoChat();
    const fetchImpl: TelegramFetch = vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            ok: false,
            error_code: 403,
            description: "Forbidden: bot was blocked by the user",
          }),
          { status: 403 },
        ),
    );

    const res = await handleTelegramUpdate(update(`/vincular ${code}`, chat), {
      botUsername: BOT,
      fetchImpl,
    });

    expect(res).toEqual({ outcome: "linked", replied: false });
    expect(await chatDoUsuario(user.id)).toBe(String(chat));
    expect(logWarn).toHaveBeenCalledTimes(1);
    const aviso = JSON.stringify(vi.mocked(logWarn).mock.calls[0][0]);
    expect(aviso).not.toContain(String(chat));
    expect(aviso).not.toContain(code);
    expect(aviso).toContain("403");
  });

  it("rede fora: idem, sem lançar", async () => {
    const user = await novoUsuario();
    const { code } = await generateTelegramLinkCode(user.id);
    const chat = novoChat();
    const fetchImpl: TelegramFetch = vi.fn(async () => {
      throw new Error("ECONNRESET");
    });

    const res = await handleTelegramUpdate(update(`/start ${code}`, chat), {
      botUsername: BOT,
      fetchImpl,
    });

    expect(res).toEqual({ outcome: "linked", replied: false });
    expect(await chatDoUsuario(user.id)).toBe(String(chat));
  });
});
