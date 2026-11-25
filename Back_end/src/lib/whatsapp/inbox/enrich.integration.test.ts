/**
 * Bug-043 — a lista de conversas do Atendimento (polling de 5 s) fazia duas
 * consultas POR CONVERSA, em paralelo, a cada chamada: `ChannelAccount` e
 * `WaInboxConversation.findUnique` via `ensureInboxConversation`. Com centenas
 * de conversas isso esgotava o pool e a CPU do banco e deixava todo o painel
 * lento. Aqui: o resultado continua o mesmo e o número de consultas não cresce
 * com o número de conversas.
 *
 *   node scripts/run-with-test-env.mjs npx vitest run Back_end/src/lib/whatsapp/inbox/enrich.integration.test.ts --maxWorkers=1
 */

import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { prisma } from "@backend/lib/prisma";
import type { WaChat } from "@backend/lib/whatsapp/types";
import { ingestSyncBatch, listChats } from "../sync/repository";
import { enrichChatsWithInbox } from "./repository";

const SPACE = "marketing";
const RUN = `${Date.now()}${Math.floor(Math.random() * 1000)}`;
const jids: string[] = [];

async function seedChats(count: number): Promise<WaChat[]> {
  const now = Math.floor(Date.now() / 1000);
  const chats: WaChat[] = Array.from({ length: count }, (_, i) => {
    const jid = `5599${RUN}${String(i).padStart(3, "0")}@s.whatsapp.net`;
    jids.push(jid);
    return {
      id: jid,
      name: `Bug-043 ${i}`,
      unread: 0,
      timestamp: now - i,
      lastText: `mensagem ${i}`,
      lastFromMe: false,
      isGroup: false,
    };
  });
  await ingestSyncBatch({
    account: SPACE,
    contacts: [],
    chats,
    messages: [],
    deletedChatJids: [],
  });
  const listed = await listChats(SPACE, { q: "Bug-043" });
  return listed.chats.filter((c) => jids.includes(c.id));
}

// Espiões criados uma vez e só zerados: restaurar quebra os delegates do
// Prisma (são proxies), e o espião sem mock chama a consulta de verdade.
const spies = () => ({
  perChat: vi.spyOn(prisma.waInboxConversation, "findUnique"),
  account: vi.spyOn(prisma.channelAccount, "findUnique"),
});
let perChat: ReturnType<typeof spies>["perChat"];
let account: ReturnType<typeof spies>["account"];
beforeAll(() => {
  ({ perChat, account } = spies());
});

afterEach(async () => {
  await prisma.waInboxConversation
    .deleteMany({ where: { space: SPACE, chatJid: { in: jids } } })
    .catch(() => undefined);
  await prisma.waChat.deleteMany({
    where: { space: SPACE, jid: { in: jids } },
  });
  jids.length = 0;
});

describe("enrichChatsWithInbox (Bug-043)", () => {
  it("primeira vez cria o acompanhamento de cada conversa; o resultado traz o inbox de todas", async () => {
    const chats = await seedChats(4);
    expect(chats).toHaveLength(4);
    const enriched = await enrichChatsWithInbox(SPACE, chats);
    expect(enriched.map((c) => c.id)).toEqual(chats.map((c) => c.id));
    expect(enriched.every((c) => c.inbox?.status === "novo")).toBe(true);
  });

  it("chamadas seguintes não consultam conversa por conversa (o custo não cresce com a lista)", async () => {
    const chats = await seedChats(12);
    await enrichChatsWithInbox(SPACE, chats);

    perChat.mockClear();
    account.mockClear();
    const again = await enrichChatsWithInbox(SPACE, chats);

    expect(again.every((c) => c.inbox !== undefined)).toBe(true);
    expect(perChat).not.toHaveBeenCalled();
    expect(account.mock.calls.length).toBeLessThanOrEqual(1);
  });

  it("só a conversa sem acompanhamento é criada; as outras ficam como estavam", async () => {
    const chats = await seedChats(3);
    const first = await enrichChatsWithInbox(SPACE, chats);
    const target = chats[1]!.id;
    await prisma.waInboxConversation.deleteMany({
      where: { space: SPACE, chatJid: target },
    });

    perChat.mockClear();
    const again = await enrichChatsWithInbox(SPACE, chats);

    expect(again.find((c) => c.id === target)?.inbox?.status).toBe("novo");
    // Só a que faltava passou pelo caminho de criação.
    expect(
      perChat.mock.calls.every(
        (call) =>
          (
            call[0] as {
              where: { tenantId_space_chatJid: { chatJid: string } };
            }
          ).where.tenantId_space_chatJid.chatJid === target,
      ),
    ).toBe(true);
    const untouched = again.filter((c) => c.id !== target);
    expect(untouched.map((c) => c.inbox?.id)).toEqual(
      first.filter((c) => c.id !== target).map((c) => c.inbox?.id),
    );
  });

  it("lista vazia devolve vazia", async () => {
    expect(await enrichChatsWithInbox(SPACE, [])).toEqual([]);
  });
});
