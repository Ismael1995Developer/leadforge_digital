/**
 * Núcleo de canais com Telegram no schema — Postgres real (TEST_DATABASE_URL).
 *
 * - `Message(conversationId, idempotencyKey)` é única: o segundo envio da
 *   mesma ação (duplo clique) colide no banco, não só no código;
 * - NULL não colide: as mensagens do dual-write do WhatsApp (sem chave)
 *   continuam entrando aos montes na mesma conversa;
 * - a mesma chave em outra conversa é outra ação;
 * - a autoria grava e, por padrão, fica nula (o dual-write não a preenche);
 * - uma conta TELEGRAM é invisível para a resolução do WhatsApp, e o tenant
 *   dela só é achado pelo par provedor + id externo — nunca pelo espaço.
 *
 * Como rodar: npm run test -- message-idempotency
 */

import { randomUUID } from "crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@backend/lib/prisma";
import {
  getDefaultTenantId,
  resolveTenantIdForChannelAccount,
} from "@backend/lib/tenant/context";
import { getWhatsAppProvider } from "./registry";
import { WhatsAppGatewayProvider } from "./providers/whatsapp-gateway";
import { ingestGenericChannelBatch } from "./sync";

const suffix = randomUUID().slice(0, 8);
const TENANT_ID = `test-chan-tg-${suffix}`;
const SPACE = "marketing";
const BOT_ID = `9${Date.now().toString().slice(-9)}`;
// Espaço só deste teste para o dual-write do WhatsApp (o `account` do lote
// vira o externalId da conta WHATSAPP_GATEWAY — não pode colidir com um real).
const WA_TEST_SPACE = `test-chan-wa-${suffix}`;

let accountId = "";
let conversationA = "";
let conversationB = "";

function baseMessage(conversationId: string) {
  return {
    tenantId: TENANT_ID,
    space: SPACE,
    channelAccountId: accountId,
    conversationId,
    externalId: `ext-${randomUUID()}`,
    direction: "OUTBOUND" as const,
    sentAt: new Date(),
    text: "olá",
    type: "text",
  };
}

beforeAll(async () => {
  await prisma.tenant.create({
    data: { id: TENANT_ID, slug: TENANT_ID, name: TENANT_ID },
  });
  const account = await prisma.channelAccount.create({
    data: {
      tenantId: TENANT_ID,
      space: SPACE,
      channel: "TELEGRAM",
      provider: "TELEGRAM_BOT_API",
      externalId: BOT_ID,
      displayName: "@atendimento_teste_bot",
    },
  });
  accountId = account.id;
  for (const chat of ["111", "222"]) {
    const conversation = await prisma.conversation.create({
      data: {
        tenantId: TENANT_ID,
        space: SPACE,
        channelAccountId: accountId,
        externalId: chat,
      },
    });
    if (chat === "111") conversationA = conversation.id;
    else conversationB = conversation.id;
  }
});

afterAll(async () => {
  // Contact/Conversation/Message caem pelo CASCADE da conta; o tenant é
  // Restrict, então as contas saem antes.
  await prisma.channelAccount.deleteMany({
    where: {
      OR: [
        { tenantId: TENANT_ID },
        { provider: "WHATSAPP_GATEWAY", externalId: WA_TEST_SPACE },
      ],
    },
  });
  await prisma.tenant.deleteMany({ where: { id: TENANT_ID } });
});

describe("Telegram no schema do núcleo", () => {
  it("canal TELEGRAM e provedor TELEGRAM_BOT_API persistem", async () => {
    const account = await prisma.channelAccount.findUnique({
      where: { id: accountId },
      select: { channel: true, provider: true, tenantId: true, space: true },
    });
    expect(account).toEqual({
      channel: "TELEGRAM",
      provider: "TELEGRAM_BOT_API",
      tenantId: TENANT_ID,
      space: SPACE,
    });
  });
});

describe("Message.idempotencyKey", () => {
  it("mesma conversa + mesma chave: o segundo envio colide no banco (P2002)", async () => {
    const key = randomUUID();
    await prisma.message.create({
      data: { ...baseMessage(conversationA), idempotencyKey: key },
    });
    await expect(
      prisma.message.create({
        data: { ...baseMessage(conversationA), idempotencyKey: key },
      }),
    ).rejects.toMatchObject({ code: "P2002" });
    expect(
      await prisma.message.count({
        where: { conversationId: conversationA, idempotencyKey: key },
      }),
    ).toBe(1);
  });

  it("o envio já feito é achado pela chave composta (consulta do reenvio)", async () => {
    const key = randomUUID();
    const created = await prisma.message.create({
      data: { ...baseMessage(conversationA), idempotencyKey: key },
    });
    const found = await prisma.message.findUnique({
      where: {
        conversationId_idempotencyKey: {
          conversationId: conversationA,
          idempotencyKey: key,
        },
      },
      select: { id: true },
    });
    expect(found?.id).toBe(created.id);
  });

  it("a mesma chave em OUTRA conversa não colide", async () => {
    const key = randomUUID();
    await prisma.message.create({
      data: { ...baseMessage(conversationA), idempotencyKey: key },
    });
    await expect(
      prisma.message.create({
        data: { ...baseMessage(conversationB), idempotencyKey: key },
      }),
    ).resolves.toMatchObject({ conversationId: conversationB });
  });

  it("sem chave (NULL) não colide: várias mensagens na mesma conversa", async () => {
    await prisma.message.create({ data: baseMessage(conversationB) });
    await prisma.message.create({ data: baseMessage(conversationB) });
    await prisma.message.create({ data: baseMessage(conversationB) });
    expect(
      await prisma.message.count({
        where: { conversationId: conversationB, idempotencyKey: null },
      }),
    ).toBeGreaterThanOrEqual(3);
  });
});

describe("Message — autoria", () => {
  it("grava atendente, nome congelado e tipo; nula quando não informada", async () => {
    const withSender = await prisma.message.create({
      data: {
        ...baseMessage(conversationA),
        senderUserId: "user-1",
        senderName: "Ana",
        senderType: "agent",
      },
    });
    expect(withSender).toMatchObject({
      senderUserId: "user-1",
      senderName: "Ana",
      senderType: "agent",
    });
    const without = await prisma.message.create({
      data: baseMessage(conversationA),
    });
    expect(without).toMatchObject({
      senderUserId: null,
      senderName: null,
      senderType: null,
      idempotencyKey: null,
    });
  });
});

describe("isolamento — conta TELEGRAM fora da resolução do WhatsApp", () => {
  it("o tenant só sai do par provedor + id externo, nunca do espaço", async () => {
    // Pelo provedor padrão (gateway do WhatsApp) o bot não existe: cai no
    // tenant padrão, não no tenant da conta de Telegram.
    expect(await resolveTenantIdForChannelAccount(BOT_ID)).toBe(
      getDefaultTenantId(),
    );
    expect(await resolveTenantIdForChannelAccount(SPACE)).not.toBe(TENANT_ID);
    expect(
      await resolveTenantIdForChannelAccount(BOT_ID, "TELEGRAM_BOT_API"),
    ).toBe(TENANT_ID);
  });

  it("getWhatsAppProvider ignora a conta TELEGRAM do mesmo tenant + espaço", async () => {
    const provider = await getWhatsAppProvider(SPACE, TENANT_ID);
    // Sem conta WHATSAPP nesse tenant/espaço: fallback do gateway com o
    // próprio espaço — exatamente o comportamento anterior. Nunca o bot.
    expect(provider).toBeInstanceOf(WhatsAppGatewayProvider);
    expect(provider.accountExternalId).toBe(SPACE);
    expect(provider.accountExternalId).not.toBe(BOT_ID);
  });

  it("o dual-write do WhatsApp segue gravando, com autoria e chave nulas", async () => {
    const jid = "5511988887777@s.whatsapp.net";
    await ingestGenericChannelBatch(TENANT_ID, {
      account: WA_TEST_SPACE,
      contacts: [{ id: jid, name: "Cliente" }],
      chats: [
        {
          id: jid,
          name: "Cliente",
          unread: 1,
          timestamp: Math.floor(Date.now() / 1000),
          lastText: "oi",
          lastFromMe: false,
          isGroup: false,
        },
      ],
      messages: [
        {
          id: `wa-${suffix}`,
          chatId: jid,
          fromMe: false,
          timestamp: Math.floor(Date.now() / 1000),
          text: "oi",
          type: "text",
        },
      ],
      deletedChatJids: [],
    });
    const message = await prisma.message.findFirst({
      where: {
        externalId: `wa-${suffix}`,
        channelAccount: { externalId: WA_TEST_SPACE },
      },
      select: {
        direction: true,
        senderUserId: true,
        senderName: true,
        senderType: true,
        idempotencyKey: true,
        channelAccount: { select: { channel: true, provider: true } },
      },
    });
    expect(message).toEqual({
      direction: "INBOUND",
      senderUserId: null,
      senderName: null,
      senderType: null,
      idempotencyKey: null,
      channelAccount: { channel: "WHATSAPP", provider: "WHATSAPP_GATEWAY" },
    });
  });
});
