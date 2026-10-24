/**
 * Teste de INTEGRAÇÃO contra o Postgres real de desenvolvimento (mesma
 * exceção deliberada dos demais `*.integration.test.ts` do projeto).
 *
 * Cobre a Fase 14 (vínculo `User` ↔ Telegram `chatId`) e o endurecimento de
 * segurança da Fase 15: unicidade de código ativo garantida no banco (com
 * retry na colisão), rate limit persistente por chat (força bruta), lock
 * consultivo fechando a corrida "duas chamadas concorrentes com o mesmo
 * código", e atomicidade transacional (rejeição nunca deixa vínculo parcial).
 *
 * Como rodar localmente:
 *   docker compose -f docker-compose.dev.yml up -d postgres
 *   npx prisma migrate deploy
 *   npm run test -- telegram/link.integration
 */

import crypto, { randomUUID } from "crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { prisma } from "@backend/lib/prisma";
import {
  getTelegramLinkStatus,
  generateTelegramLinkCode,
  consumeTelegramLinkCode,
  disconnectTelegram,
  CHAT_RATE_LIMIT_MAX,
} from "./link";

const createdUserIds: string[] = [];
const touchedChatIds: string[] = [];

async function createTestUser() {
  const user = await prisma.user.create({
    data: {
      email: `telegram-${randomUUID()}@example.com`,
      password: "hash-de-teste-nao-real",
      name: "Colaborador de teste (Fase 14/15)",
      role: "colaborador",
      active: true,
    },
  });
  createdUserIds.push(user.id);
  return user;
}

function trackChat(chatId: string): string {
  touchedChatIds.push(chatId);
  return chatId;
}

afterEach(async () => {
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
  vi.restoreAllMocks();
});

describe("generateTelegramLinkCode / getTelegramLinkStatus (Fase 14/15)", () => {
  it("usuário gera código — status vira PENDING com expiresAt", async () => {
    const user = await createTestUser();
    expect(await getTelegramLinkStatus(user.id)).toEqual({
      status: "NOT_CONNECTED",
    });

    const { code, expiresAt } = await generateTelegramLinkCode(user.id);
    expect(code).toMatch(/^\d{6}$/);

    const status = await getTelegramLinkStatus(user.id);
    expect(status.status).toBe("PENDING");
    expect(status.expiresAt).toBe(expiresAt.toISOString());
  });

  it("o código puro nunca é persistido — só o hash SHA-256", async () => {
    const user = await createTestUser();
    const { code } = await generateTelegramLinkCode(user.id);

    const row = await prisma.telegramLinkToken.findFirst({
      where: { userId: user.id },
    });
    expect(row).not.toBeNull();
    expect(row!.tokenHash).not.toBe(code);
    expect(row!.tokenHash).not.toContain(code);
    expect(row!.tokenHash).toMatch(/^[0-9a-f]{64}$/);
  });

  it("1. dois usuários nunca recebem o mesmo código ativo (tokenHash único no banco)", async () => {
    const userA = await createTestUser();
    const userB = await createTestUser();
    const a = await generateTelegramLinkCode(userA.id);
    const b = await generateTelegramLinkCode(userB.id);

    expect(a.code).not.toBe(b.code); // na prática (10^6 espaço, 2 códigos)
    // Garantia de verdade não é "não bateram desta vez" — é a constraint:
    // duas linhas ATIVAS com o mesmo tokenHash são impossíveis no banco.
    const rows = await prisma.telegramLinkToken.findMany({
      where: { userId: { in: [userA.id, userB.id] } },
    });
    const hashes = rows.map((r) => r.tokenHash);
    expect(new Set(hashes).size).toBe(hashes.length);
  });

  it("2. colisão de código simulada provoca regeneração automática (retry no P2002)", async () => {
    // Pré-existe um token ATIVO de outro usuário com o código "424242" — o
    // próximo `generateTelegramLinkCode` vai "sortear" exatamente esse valor
    // na 1ª tentativa (crypto.randomInt espiado), colidir de verdade contra
    // a constraint única do banco, e só então sortear outro.
    const collidingCode = "424242";
    const otherUser = await createTestUser();
    await prisma.telegramLinkToken.create({
      data: {
        userId: otherUser.id,
        tokenHash: crypto
          .createHash("sha256")
          .update(collidingCode)
          .digest("hex"),
        expiresAt: new Date(Date.now() + 10 * 60 * 1000),
      },
    });

    const user = await createTestUser();
    const randomIntSpy = vi
      .spyOn(crypto, "randomInt")
      .mockImplementationOnce(() => 424242) // colide de propósito
      .mockImplementationOnce(() => 555555); // segunda tentativa, livre

    const { code } = await generateTelegramLinkCode(user.id);

    expect(code).toBe("555555");
    expect(code).not.toBe(collidingCode);
    expect(randomIntSpy).toHaveBeenCalledTimes(2);

    const row = await prisma.telegramLinkToken.findFirst({
      where: { userId: user.id },
    });
    expect(row).not.toBeNull();
    expect(row!.tokenHash).toBe(
      crypto.createHash("sha256").update("555555").digest("hex"),
    );
  });
});

describe("consumeTelegramLinkCode — vínculo (Fase 14/15)", () => {
  it("7. código correto vincula o chatId ao usuário", async () => {
    const user = await createTestUser();
    const { code } = await generateTelegramLinkCode(user.id);
    const chatId = trackChat("123456789");

    const result = await consumeTelegramLinkCode(code, chatId);
    expect(result).toEqual({ success: true });

    const updated = await prisma.user.findUnique({ where: { id: user.id } });
    expect(updated?.telegramChatId).toBe(chatId);
    expect((await getTelegramLinkStatus(user.id)).status).toBe("CONNECTED");
  });

  it("código expirado é rejeitado, sem vincular", async () => {
    const user = await createTestUser();
    const { code } = await generateTelegramLinkCode(user.id);
    await prisma.telegramLinkToken.updateMany({
      where: { userId: user.id },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });

    const chatId = trackChat("chat-expired");
    const result = await consumeTelegramLinkCode(code, chatId);
    expect(result).toEqual({ success: false, reason: "expired" });
    expect(
      (await prisma.user.findUnique({ where: { id: user.id } }))
        ?.telegramChatId,
    ).toBeNull();
  });

  it("9. código já usado é rejeitado — não pode ser reutilizado", async () => {
    const user = await createTestUser();
    const { code } = await generateTelegramLinkCode(user.id);
    const chatId1 = trackChat("chat-111");
    const chatId2 = trackChat("chat-222");
    await consumeTelegramLinkCode(code, chatId1);

    const second = await consumeTelegramLinkCode(code, chatId2);
    expect(second).toEqual({ success: false, reason: "used" });

    const updated = await prisma.user.findUnique({ where: { id: user.id } });
    expect(updated?.telegramChatId).toBe(chatId1);
  });

  it("o MESMO chat reenviando o código que já consumiu: sucesso idempotente, sem contar falha", async () => {
    const user = await createTestUser();
    const { code } = await generateTelegramLinkCode(user.id);
    const chatId = trackChat("chat-replay");
    await consumeTelegramLinkCode(code, chatId);

    const replay = await consumeTelegramLinkCode(code, chatId);

    expect(replay).toEqual({ success: true, replay: true });
    expect(
      await prisma.telegramChatRateLimit.findUnique({ where: { chatId } }),
    ).toBeNull();
    expect(
      (await prisma.user.findUnique({ where: { id: user.id } }))
        ?.telegramChatId,
    ).toBe(chatId);
  });

  it("chatId já vinculado a outro usuário é rejeitado", async () => {
    const owner = await createTestUser();
    const chatId = trackChat("already-linked");
    await prisma.user.update({
      where: { id: owner.id },
      data: { telegramChatId: chatId },
    });

    const attacker = await createTestUser();
    const { code } = await generateTelegramLinkCode(attacker.id);

    const result = await consumeTelegramLinkCode(code, chatId);
    expect(result).toEqual({ success: false, reason: "chat_already_linked" });

    const attackerAfter = await prisma.user.findUnique({
      where: { id: attacker.id },
    });
    expect(attackerAfter?.telegramChatId).toBeNull();
  });

  it("consumir o código de A nunca altera o vínculo já existente de B", async () => {
    const userA = await createTestUser();
    const userB = await createTestUser();
    const chatB = trackChat("b-chat");
    await prisma.user.update({
      where: { id: userB.id },
      data: { telegramChatId: chatB },
    });

    const { code } = await generateTelegramLinkCode(userA.id);
    const chatA = trackChat("a-chat");
    await consumeTelegramLinkCode(code, chatA);

    const bAfter = await prisma.user.findUnique({ where: { id: userB.id } });
    expect(bAfter?.telegramChatId).toBe(chatB);
  });

  it("gerar um novo código invalida o anterior (o antigo nunca mais vincula)", async () => {
    const user = await createTestUser();
    const first = await generateTelegramLinkCode(user.id);
    const second = await generateTelegramLinkCode(user.id);
    expect(second.code).not.toBe(first.code);

    const chatId = trackChat("chat-1");
    const usingOld = await consumeTelegramLinkCode(first.code, chatId);
    expect(usingOld).toEqual({ success: false, reason: "invalid" });

    const usingNew = await consumeTelegramLinkCode(second.code, chatId);
    expect(usingNew).toEqual({ success: true });
  });

  it("rejeição (chatId já vinculado) não deixa vínculo parcial nem marca usado", async () => {
    const owner = await createTestUser();
    const takenChat = trackChat("taken-chat");
    await prisma.user.update({
      where: { id: owner.id },
      data: { telegramChatId: takenChat },
    });
    const user = await createTestUser();
    const { code } = await generateTelegramLinkCode(user.id);

    const result = await consumeTelegramLinkCode(code, takenChat);
    expect(result.success).toBe(false);

    const userAfter = await prisma.user.findUnique({ where: { id: user.id } });
    expect(userAfter?.telegramChatId).toBeNull();

    const tokenAfter = await prisma.telegramLinkToken.findFirst({
      where: { userId: user.id },
    });
    expect(tokenAfter?.usedAt).toBeNull();
  });
});

describe("rate limit por chat (Fase 15 — força bruta)", () => {
  it(`3/4. códigos errados incrementam o limite por chat — no ${CHAT_RATE_LIMIT_MAX}º, vira rate_limited`, async () => {
    const chatId = trackChat(`brute-${randomUUID()}`);

    for (let i = 0; i < CHAT_RATE_LIMIT_MAX; i++) {
      const r = await consumeTelegramLinkCode("000000", chatId);
      expect(r).toEqual({ success: false, reason: "invalid" });
    }

    const blocked = await consumeTelegramLinkCode("111111", chatId);
    expect(blocked).toEqual({ success: false, reason: "rate_limited" });

    const row = await prisma.telegramChatRateLimit.findUnique({
      where: { chatId },
    });
    expect(row?.failCount).toBe(CHAT_RATE_LIMIT_MAX);
  });

  it("5. um chat diferente nunca é bloqueado pelas falhas de outro", async () => {
    const chatA = trackChat(`brute-a-${randomUUID()}`);
    const chatB = trackChat(`brute-b-${randomUUID()}`);

    for (let i = 0; i < CHAT_RATE_LIMIT_MAX; i++) {
      await consumeTelegramLinkCode("000000", chatA);
    }
    expect(await consumeTelegramLinkCode("000000", chatA)).toEqual({
      success: false,
      reason: "rate_limited",
    });

    // B nunca tentou nada — não pode estar bloqueado.
    expect(await consumeTelegramLinkCode("000000", chatB)).toEqual({
      success: false,
      reason: "invalid", // não "rate_limited"
    });
  });

  it("6. janela expirada libera novas tentativas pro mesmo chat", async () => {
    const chatId = trackChat(`brute-window-${randomUUID()}`);
    for (let i = 0; i < CHAT_RATE_LIMIT_MAX; i++) {
      await consumeTelegramLinkCode("000000", chatId);
    }
    expect(await consumeTelegramLinkCode("000000", chatId)).toEqual({
      success: false,
      reason: "rate_limited",
    });

    // Força a janela a já ter vencido (não dá pra esperar 10min no teste).
    await prisma.telegramChatRateLimit.update({
      where: { chatId },
      data: { windowStart: new Date(Date.now() - 11 * 60 * 1000) },
    });

    const afterWindow = await consumeTelegramLinkCode("000000", chatId);
    expect(afterWindow).toEqual({ success: false, reason: "invalid" }); // não mais rate_limited
  });

  it("uma vinculação bem-sucedida zera o contador de falhas do chat", async () => {
    const user = await createTestUser();
    const chatId = trackChat(`brute-success-${randomUUID()}`);
    // 2 falhas (abaixo do limite)
    await consumeTelegramLinkCode("000000", chatId);
    await consumeTelegramLinkCode("111111", chatId);

    const { code } = await generateTelegramLinkCode(user.id);
    const success = await consumeTelegramLinkCode(code, chatId);
    expect(success).toEqual({ success: true });

    const row = await prisma.telegramChatRateLimit.findUnique({
      where: { chatId },
    });
    expect(row).toBeNull(); // zerado, não só decrementado
  });
});

describe("concorrência real — locks por código e por chat via pg_advisory_xact_lock (Fase 15/15.1)", () => {
  it("8. duas chamadas concorrentes com o MESMO código → exatamente 1 sucesso", async () => {
    const TRIALS = 8;
    for (let i = 0; i < TRIALS; i++) {
      const user = await createTestUser();
      const { code } = await generateTelegramLinkCode(user.id);
      const chatX = trackChat(`race-x-${i}-${randomUUID()}`);
      const chatY = trackChat(`race-y-${i}-${randomUUID()}`);

      const [r1, r2] = await Promise.all([
        consumeTelegramLinkCode(code, chatX),
        consumeTelegramLinkCode(code, chatY),
      ]);

      const successes = [r1, r2].filter((r) => r.success);
      expect(successes).toHaveLength(1); // nunca 0, nunca 2

      const updated = await prisma.user.findUnique({ where: { id: user.id } });
      // O chatId gravado é de QUEM venceu — nunca os dois, nunca nenhum.
      expect([chatX, chatY]).toContain(updated?.telegramChatId);

      const tokenAfter = await prisma.telegramLinkToken.findFirst({
        where: { userId: user.id },
      });
      expect(tokenAfter?.usedAt).not.toBeNull();
    }
  });

  it("rate limit do chat sob concorrência real: 10 chamadas paralelas do MESMO chat com códigos DIFERENTES → no máximo 5 passam pela validação, o resto vira rate_limited", async () => {
    const chatId = trackChat(`brute-race-${randomUUID()}`);
    const codes = Array.from({ length: 10 }, (_, i) =>
      String(900000 + i).padStart(6, "0"),
    );

    // Sem o lock por chat, as 10 podiam ler failCount=0 ao mesmo tempo e
    // todas passarem da checagem antes de qualquer incremento — é
    // exatamente essa corrida que o lock `telegram-rate-limit:${chatId}`
    // fecha (serializa a transação inteira de cada chamada do mesmo chat).
    const results = await Promise.all(
      codes.map((code) => consumeTelegramLinkCode(code, chatId)),
    );

    const passedValidation = results.filter(
      (r) => !r.success && r.reason === "invalid",
    );
    const rateLimited = results.filter(
      (r) => !r.success && r.reason === "rate_limited",
    );

    expect(passedValidation.length).toBeLessThanOrEqual(CHAT_RATE_LIMIT_MAX);
    expect(passedValidation.length + rateLimited.length).toBe(10);
    expect(rateLimited.length).toBeGreaterThan(0); // o excedente foi barrado

    const row = await prisma.telegramChatRateLimit.findUnique({
      where: { chatId },
    });
    // O contador nunca passa do limite, mesmo com 10 tentativas simultâneas.
    expect(row?.failCount).toBeLessThanOrEqual(CHAT_RATE_LIMIT_MAX);
  });

  it("outro chat continua independente durante a corrida de rate limit", async () => {
    const chatBusy = trackChat(`brute-race-busy-${randomUUID()}`);
    const chatFree = trackChat(`brute-race-free-${randomUUID()}`);
    const codes = Array.from({ length: 10 }, (_, i) =>
      String(910000 + i).padStart(6, "0"),
    );

    await Promise.all(
      codes.map((code) => consumeTelegramLinkCode(code, chatBusy)),
    );

    // chatFree nunca tentou nada — uma única chamada dele não pode ser
    // barrada pela corrida que aconteceu em chatBusy.
    const result = await consumeTelegramLinkCode("999999", chatFree);
    expect(result).toEqual({ success: false, reason: "invalid" });
  });

  it("janela expirada libera o chat de novo mesmo depois de uma corrida que o esgotou", async () => {
    const chatId = trackChat(`brute-race-window-${randomUUID()}`);
    const codes = Array.from({ length: 10 }, (_, i) =>
      String(920000 + i).padStart(6, "0"),
    );
    await Promise.all(
      codes.map((code) => consumeTelegramLinkCode(code, chatId)),
    );
    expect(await consumeTelegramLinkCode("929999", chatId)).toEqual({
      success: false,
      reason: "rate_limited",
    });

    await prisma.telegramChatRateLimit.update({
      where: { chatId },
      data: { windowStart: new Date(Date.now() - 11 * 60 * 1000) },
    });

    expect(await consumeTelegramLinkCode("929999", chatId)).toEqual({
      success: false,
      reason: "invalid",
    });
  });

  it("código correto continua vinculando normalmente depois do lock de chat entrar em cena", async () => {
    const user = await createTestUser();
    const chatId = trackChat(`brute-race-success-${randomUUID()}`);
    // Algumas falhas antes (abaixo do limite) — não deve atrapalhar o
    // vínculo válido em seguida.
    await consumeTelegramLinkCode("000000", chatId);
    await consumeTelegramLinkCode("111111", chatId);

    const { code } = await generateTelegramLinkCode(user.id);
    const result = await consumeTelegramLinkCode(code, chatId);

    expect(result).toEqual({ success: true });
    const updated = await prisma.user.findUnique({ where: { id: user.id } });
    expect(updated?.telegramChatId).toBe(chatId);
  });
});

describe("disconnectTelegram (Fase 14)", () => {
  it("10. desconexão limpa o chatId e volta pro estado NOT_CONNECTED", async () => {
    const user = await createTestUser();
    const { code } = await generateTelegramLinkCode(user.id);
    const chatId = trackChat("chat-x");
    await consumeTelegramLinkCode(code, chatId);
    expect((await getTelegramLinkStatus(user.id)).status).toBe("CONNECTED");

    await disconnectTelegram(user.id);

    const after = await prisma.user.findUnique({ where: { id: user.id } });
    expect(after?.telegramChatId).toBeNull();
    expect((await getTelegramLinkStatus(user.id)).status).toBe("NOT_CONNECTED");
  });
});
