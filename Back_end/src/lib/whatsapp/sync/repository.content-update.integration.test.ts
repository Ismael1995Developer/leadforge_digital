/**
 * Conteúdo de mensagem que o gateway corrige depois — Postgres real
 * (TEST_DATABASE_URL).
 *
 * O banco tratava o conteúdo como imutável: a mensagem decifrada depois do
 * placeholder ficava "Mensagem não suportada" para sempre, e a edição de quem
 * enviou nunca chegava. Aqui o caminho completo: lote do webhook → linha.
 *
 * Como rodar: npm run test -- repository.content-update
 */

import { randomUUID } from "crypto";
import { afterEach, describe, expect, it } from "vitest";
import { prisma } from "@backend/lib/prisma";
import type { WaMessage } from "@backend/lib/whatsapp/types";
import { ingestSyncBatch, listMessages } from "./repository";

const SPACE = "solar";
const JID = `5521${Date.now().toString().slice(-8)}@s.whatsapp.net`;

function batch(message: WaMessage) {
  return ingestSyncBatch({
    account: SPACE,
    contacts: [],
    chats: [],
    messages: [message],
    deletedChatJids: [],
  });
}

function message(overrides: Partial<WaMessage>): WaMessage {
  return {
    id: `msg-${randomUUID()}`,
    chatId: JID,
    fromMe: false,
    timestamp: Math.floor(Date.now() / 1000),
    text: "",
    type: "other",
    ...overrides,
  };
}

afterEach(async () => {
  await prisma.waMessage.deleteMany({ where: { space: SPACE, chatJid: JID } });
  await prisma.waChat.deleteMany({ where: { space: SPACE, jid: JID } });
});

describe("ingestSyncBatch — conteúdo corrigido depois", () => {
  it("placeholder ganha o conteúdo decifrado, mantendo a mesma linha", async () => {
    const placeholder = message({});
    await batch(placeholder);
    await batch({
      ...placeholder,
      type: "image",
      text: "foto da obra",
      mimetype: "image/jpeg",
    });

    const rows = await prisma.waMessage.findMany({
      where: { space: SPACE, chatJid: JID },
    });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      type: "image",
      text: "foto da obra",
      mimetype: "image/jpeg",
    });
  });

  it("edição troca o texto e chega à tela com editedAt", async () => {
    const original = message({ type: "text", text: "valor 100" });
    await batch(original);
    const editedAt = original.timestamp + 30;
    await batch({ ...original, text: "valor 120", editedAt });

    const [wire] = await listMessages(SPACE, JID);
    expect(wire).toMatchObject({ text: "valor 120", editedAt });

    // Reentrega sem edição (ex.: snapshot da reconexão) não desfaz.
    await batch({ ...original, text: "valor 100" });
    const [after] = await listMessages(SPACE, JID);
    expect(after.text).toBe("valor 120");
  });

  it("mensagem apagada guarda o conteúdo original no banco", async () => {
    const original = message({ type: "text", text: "segredo" });
    await batch(original);
    await batch({ ...original, text: "", deleted: true });

    const row = await prisma.waMessage.findFirstOrThrow({
      where: { space: SPACE, chatJid: JID },
    });
    expect(row).toMatchObject({ deleted: true, text: "segredo" });
  });
});
