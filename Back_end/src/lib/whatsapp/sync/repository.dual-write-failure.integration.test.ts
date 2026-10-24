/**
 * Teste de INTEGRAÇÃO contra o Postgres real de desenvolvimento (mesma
 * exceção deliberada de Back_end/src/lib/social-publications/repository.claim.integration.test.ts)
 * — prova a causa raiz corrigida: uma falha no dual-write genérico
 * (ingestGenericChannelBatch) não pode impedir a ingestão legada (WaChat/
 * WaMessage), que é a única fonte de leitura da tela de atendimento hoje.
 * Sem o try/catch em ingestSyncBatch, esta suíte falha porque a promise
 * rejeita e nada é persistido.
 *
 * Como rodar localmente:
 *   docker compose -f docker-compose.dev.yml up -d postgres
 *   npx prisma migrate deploy
 *   npm run test -- repository.dual-write-failure.integration
 */

import { afterEach, describe, expect, it, vi } from "vitest";
import { prisma } from "@backend/lib/prisma";
import type { WaChat, WaMessage } from "@backend/lib/whatsapp/types";

vi.mock("@backend/lib/channels/sync", () => ({
  ingestGenericChannelBatch: vi
    .fn()
    .mockRejectedValue(new Error("falha simulada no dual-write genérico")),
}));

const { ingestSyncBatch } = await import("./repository");

const TEST_SPACE = "test-dual-write-failure";

afterEach(async () => {
  await prisma.waMessage.deleteMany({ where: { space: TEST_SPACE } });
  await prisma.waChat.deleteMany({ where: { space: TEST_SPACE } });
  await prisma.waContact.deleteMany({ where: { space: TEST_SPACE } });
});

describe("ingestSyncBatch — resiliência a falha do dual-write genérico", () => {
  it("mantém a ingestão legada (WaChat/WaMessage) mesmo quando ingestGenericChannelBatch falha", async () => {
    const jid = "5511999999999@s.whatsapp.net";
    const chat: WaChat = {
      id: jid,
      name: "Cliente Teste",
      unread: 1,
      timestamp: Math.floor(Date.now() / 1000),
      lastText: "oi",
      lastFromMe: false,
      isGroup: false,
    };
    const message: WaMessage = {
      id: "wa-msg-dual-write-failure-1",
      chatId: jid,
      fromMe: false,
      timestamp: chat.timestamp,
      text: "oi",
      type: "text",
    };

    await expect(
      ingestSyncBatch({
        account: TEST_SPACE,
        contacts: [{ id: jid, name: "Cliente Teste" }],
        chats: [chat],
        messages: [message],
        deletedChatJids: [],
      }),
    ).resolves.toBeUndefined();

    const chatRow = await prisma.waChat.findFirst({
      where: { space: TEST_SPACE, jid },
    });
    expect(chatRow?.lastText).toBe("oi");

    const messageRow = await prisma.waMessage.findFirst({
      where: { space: TEST_SPACE, waMessageId: message.id },
    });
    expect(messageRow?.text).toBe("oi");
  });
});
