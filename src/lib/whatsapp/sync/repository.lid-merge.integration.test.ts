/**
 * Junção da conversa @lid na do número — Postgres real (TEST_DATABASE_URL).
 *
 * A mesma pessoa virava duas conversas: uma pelo número e outra pelo id
 * interno `@lid` do WhatsApp (o "número" de 15 dígitos na lista). Quando o
 * gateway aprende a correspondência, manda o par no lote de sync; aqui o
 * caminho completo: mensagens, prévia, não lidas, atendimento, notas e
 * histórico vão para a conversa do número, e a @lid fica arquivada.
 *
 * Como rodar: npm run test -- repository.lid-merge
 */

import { randomUUID } from "crypto";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@/lib/prisma";
import { resolveTenantIdForChannelAccount } from "@/lib/tenant/context";
import type { WaMessage } from "@/lib/whatsapp/types";
import { ingestSyncBatch, listChats, listMessages } from "./repository";

const SPACE = "solar";
const PHONE = `5541${Date.now().toString().slice(-8)}@s.whatsapp.net`;
const LID = `9${Date.now().toString().slice(-8)}${randomUUID().replace(/\D/g, "").slice(0, 6)}@lid`;

let tenantId = "";

function msg(chatId: string, id: string, ts: number, text: string): WaMessage {
  return { id, chatId, fromMe: false, timestamp: ts, text, type: "text" };
}

async function batch(extra: Partial<Parameters<typeof ingestSyncBatch>[0]>) {
  await ingestSyncBatch({
    account: SPACE,
    contacts: [],
    chats: [],
    messages: [],
    deletedChatJids: [],
    ...extra,
  });
}

beforeEach(async () => {
  tenantId = await resolveTenantIdForChannelAccount(SPACE);
  const now = Math.floor(Date.now() / 1000);
  // Conversa pelo número: uma mensagem nossa e uma que também está na @lid.
  await batch({
    chats: [
      {
        id: PHONE,
        name: "Karine",
        unread: 1,
        timestamp: now - 300,
        lastText: "bom dia",
        lastFromMe: true,
        isGroup: false,
      },
    ],
    messages: [
      { ...msg(PHONE, "out1", now - 300, "bom dia"), fromMe: true },
      msg(PHONE, "dup1", now - 200, "repetida"),
    ],
  });
  // Conversa pela @lid: a repetida, uma nova (mais recente) e atendimento.
  await batch({
    chats: [
      {
        id: LID,
        name: LID.split("@")[0],
        unread: 2,
        timestamp: now - 10,
        lastText: "pode me ligar?",
        lastFromMe: false,
        isGroup: false,
      },
    ],
    messages: [
      msg(LID, "dup1", now - 200, "repetida"),
      msg(LID, "new1", now - 10, "pode me ligar?"),
    ],
  });
  await prisma.waInboxConversation.create({
    data: {
      tenantId,
      space: SPACE,
      chatJid: LID,
      status: "em_atendimento",
      tagNames: ["vip"],
    },
  });
  await prisma.waInboxNote.create({
    data: {
      tenantId,
      space: SPACE,
      chatJid: LID,
      text: "cliente prefere ligação",
    },
  });
});

afterEach(async () => {
  const jids = [PHONE, LID];
  await prisma.waInboxNote.deleteMany({
    where: { tenantId, space: SPACE, chatJid: { in: jids } },
  });
  await prisma.waInboxEvent.deleteMany({
    where: { tenantId, space: SPACE, chatJid: { in: jids } },
  });
  await prisma.waInboxConversation.deleteMany({
    where: { tenantId, space: SPACE, chatJid: { in: jids } },
  });
  await prisma.waMessage.deleteMany({
    where: { space: SPACE, chatJid: { in: jids } },
  });
  await prisma.waChat.deleteMany({
    where: { tenantId, space: SPACE, jid: { in: jids } },
  });
});

describe("ingestSyncBatch — jidAliases", () => {
  it("junta mensagens, prévia, não lidas e atendimento na conversa do número", async () => {
    await batch({ jidAliases: [{ from: LID, to: PHONE }] });

    const messages = await listMessages(SPACE, PHONE);
    expect(messages.map((m) => m.id)).toEqual(["out1", "dup1", "new1"]);

    const page = await listChats(SPACE, { q: "Karine", limit: 10 });
    const chat = page.chats.find((c) => c.id === PHONE)!;
    expect(chat).toMatchObject({
      name: "Karine",
      unread: 3,
      lastText: "pode me ligar?",
    });

    // A @lid some da lista (arquivada, não apagada).
    const lidRow = await prisma.waChat.findUniqueOrThrow({
      where: { tenantId_space_jid: { tenantId, space: SPACE, jid: LID } },
    });
    expect(lidRow.deletedAt).not.toBeNull();

    const conversation = await prisma.waInboxConversation.findUnique({
      where: {
        tenantId_space_chatJid: { tenantId, space: SPACE, chatJid: PHONE },
      },
    });
    expect(conversation).toMatchObject({
      status: "em_atendimento",
      tagNames: ["vip"],
    });
    expect(
      await prisma.waInboxNote.count({
        where: { tenantId, space: SPACE, chatJid: PHONE },
      }),
    ).toBe(1);
  });

  it("reenviar o mesmo par (reconexão) não soma as não lidas de novo", async () => {
    await batch({ jidAliases: [{ from: LID, to: PHONE }] });
    await batch({ jidAliases: [{ from: LID, to: PHONE }] });

    const row = await prisma.waChat.findUniqueOrThrow({
      where: { tenantId_space_jid: { tenantId, space: SPACE, jid: PHONE } },
    });
    expect(row.unread).toBe(3);
    expect(await listMessages(SPACE, PHONE)).toHaveLength(3);
  });

  it("par que não é @lid → número é ignorado", async () => {
    await batch({ jidAliases: [{ from: PHONE, to: LID }] });
    const row = await prisma.waChat.findUniqueOrThrow({
      where: { tenantId_space_jid: { tenantId, space: SPACE, jid: PHONE } },
    });
    expect(row.deletedAt).toBeNull();
  });
});
