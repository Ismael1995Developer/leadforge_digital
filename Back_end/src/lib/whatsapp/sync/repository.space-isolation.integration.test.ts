/**
 * Teste de INTEGRAÇÃO contra o Postgres real de desenvolvimento (mesma
 * exceção documentada em `./repository.dual-write-failure.integration.test.ts`)
 * — isolamento por Space da reorganização do Atendimento: prova que chats,
 * mensagens, contatos e o detalhe de conversa (inbox) nunca vazam entre
 * espaços, mesmo quando os dois têm um jid IGUAL (número de telefone que
 * escreve pros dois números de negócio).
 *
 * Como rodar localmente:
 *   docker compose -f docker-compose.dev.yml up -d postgres
 *   npx prisma migrate deploy
 *   npm run test -- repository.space-isolation.integration
 */

import { randomUUID } from "crypto";
import { afterEach, describe, expect, it } from "vitest";
import { prisma } from "@backend/lib/prisma";
import { NotFoundError } from "@backend/lib/api";
import type { WaChat, WaMessage } from "@backend/lib/whatsapp/types";
import {
  ingestSyncBatch,
  listChats,
  listMessages,
  listContacts,
} from "./repository";
import { ensureInboxConversation } from "../inbox/repository";

const MARKETING = "marketing";
const MYFAMILY = "myfamily";
const PARTICULAR = "particular";
// Mesmo jid nos DOIS espaços de propósito — o mesmo número de telefone pode
// legitimamente escrever pra mais de um número de negócio; isolar por
// (tenantId, space, jid) precisa continuar funcionando mesmo nesse caso, não
// só quando os jids são todos diferentes.
const SHARED_JID = `5511${Date.now()}@s.whatsapp.net`;

async function seedSpace(space: string, text: string) {
  const chat: WaChat = {
    id: SHARED_JID,
    name: `Contato ${space}`,
    unread: 3,
    timestamp: Math.floor(Date.now() / 1000),
    lastText: text,
    lastFromMe: false,
    isGroup: false,
  };
  const message: WaMessage = {
    id: `msg-${space}-${randomUUID()}`,
    chatId: SHARED_JID,
    fromMe: false,
    timestamp: chat.timestamp,
    text,
    type: "text",
  };
  await ingestSyncBatch({
    account: space,
    contacts: [{ id: SHARED_JID, name: `Contato ${space}` }],
    chats: [chat],
    messages: [message],
    deletedChatJids: [],
  });
}

afterEach(async () => {
  for (const space of [MARKETING, MYFAMILY, PARTICULAR]) {
    await prisma.waMessage.deleteMany({
      where: { space, chatJid: SHARED_JID },
    });
    await prisma.waChat.deleteMany({ where: { space, jid: SHARED_JID } });
    await prisma.waContact.deleteMany({ where: { space, jid: SHARED_JID } });
    await prisma.waInboxConversation
      .deleteMany({ where: { space, chatJid: SHARED_JID } })
      .catch(() => undefined);
  }
});

describe("isolamento por Space — chats/mensagens/contatos nunca vazam (mesmo jid nos dois espaços)", () => {
  it("myfamily nunca recebe chats de marketing", async () => {
    await seedSpace(MARKETING, "mensagem só de marketing");
    await seedSpace(MYFAMILY, "mensagem só de myfamily");

    const myfamilyChats = await listChats(MYFAMILY);
    const marketingChatInMyfamily = myfamilyChats.chats.find(
      (c) => c.id === SHARED_JID,
    );
    expect(marketingChatInMyfamily?.lastText).toBe("mensagem só de myfamily");
    expect(marketingChatInMyfamily?.lastText).not.toBe(
      "mensagem só de marketing",
    );
  });

  it("marketing nunca recebe chats de myfamily", async () => {
    await seedSpace(MARKETING, "mensagem só de marketing");
    await seedSpace(MYFAMILY, "mensagem só de myfamily");

    const marketingChats = await listChats(MARKETING);
    const chat = marketingChats.chats.find((c) => c.id === SHARED_JID);
    expect(chat?.lastText).toBe("mensagem só de marketing");
  });

  it("particular isolado — nenhum chat de marketing/myfamily aparece nele", async () => {
    await seedSpace(MARKETING, "mensagem só de marketing");
    await seedSpace(MYFAMILY, "mensagem só de myfamily");

    const particularChats = await listChats(PARTICULAR);
    expect(
      particularChats.chats.find((c) => c.id === SHARED_JID),
    ).toBeUndefined();
  });

  it("mensagens não vazam entre spaces — mesmo jid, mesmo momento, conteúdo diferente por space", async () => {
    await seedSpace(MARKETING, "texto marketing");
    await seedSpace(MYFAMILY, "texto myfamily");

    const marketingMessages = await listMessages(MARKETING, SHARED_JID);
    const myfamilyMessages = await listMessages(MYFAMILY, SHARED_JID);

    expect(marketingMessages.every((m) => m.text === "texto marketing")).toBe(
      true,
    );
    expect(myfamilyMessages.every((m) => m.text === "texto myfamily")).toBe(
      true,
    );
    expect(marketingMessages.length).toBeGreaterThan(0);
    expect(myfamilyMessages.length).toBeGreaterThan(0);
  });

  it("contatos não vazam entre spaces", async () => {
    await seedSpace(MARKETING, "x");
    await seedSpace(MYFAMILY, "y");

    const marketingContacts = await listContacts(MARKETING);
    const myfamilyContacts = await listContacts(MYFAMILY);

    expect(marketingContacts.find((c) => c.id === SHARED_JID)?.name).toBe(
      `Contato ${MARKETING}`,
    );
    expect(myfamilyContacts.find((c) => c.id === SHARED_JID)?.name).toBe(
      `Contato ${MYFAMILY}`,
    );
  });

  it("unread não mistura spaces — contagem de cada space reflete só as próprias mensagens", async () => {
    await seedSpace(MARKETING, "x");
    await seedSpace(MYFAMILY, "y");

    const marketingChats = await listChats(MARKETING);
    const myfamilyChats = await listChats(MYFAMILY);
    const marketingChat = marketingChats.chats.find((c) => c.id === SHARED_JID);
    const myfamilyChat = myfamilyChats.chats.find((c) => c.id === SHARED_JID);

    // Cada ingestSyncBatch grava seu próprio `unread` (3, fixo no seed) — o
    // ponto é que um não pode ter herdado/somado o do outro.
    expect(marketingChat?.unread).toBe(3);
    expect(myfamilyChat?.unread).toBe(3);
  });

  it("jid inexistente NESTE space (mas real em outro) → getInboxDetails/ensureInboxConversation nunca cria conversa nem vaza dado — 404 seguro", async () => {
    await seedSpace(MARKETING, "existe só em marketing");
    // NÃO semeia em `particular` — o jid é real em marketing, mas não em particular.

    await expect(
      ensureInboxConversation(PARTICULAR, SHARED_JID),
    ).rejects.toBeInstanceOf(NotFoundError);

    // Confirma que nada foi criado silenciosamente em particular.
    const leaked = await prisma.waInboxConversation.findFirst({
      where: { space: PARTICULAR, chatJid: SHARED_JID },
    });
    expect(leaked).toBeNull();
  });
});
