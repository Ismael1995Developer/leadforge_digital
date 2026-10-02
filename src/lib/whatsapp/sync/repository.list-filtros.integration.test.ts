/**
 * Atalhos da lista de conversas (Todas | Não lidas | Grupos) — Postgres real
 * (TEST_DATABASE_URL). O filtro de grupos é pelo jid `@g.us`: é o que o
 * WhatsApp garante, e `isGroup` depende de a conversa ter chegado com
 * metadados.
 *
 * Como rodar: npm run test -- repository.list-filtros
 */

import { randomUUID } from "crypto";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@/lib/prisma";
import { resolveTenantIdForChannelAccount } from "@/lib/tenant/context";
import { listChats } from "./repository";

const SPACE = "solar";
const tag = randomUUID().slice(0, 8);
const PERSON_READ = `5531${Date.now().toString().slice(-8)}@s.whatsapp.net`;
const PERSON_UNREAD = `5532${Date.now().toString().slice(-8)}@s.whatsapp.net`;
const GROUP = `1203631${tag.replace(/\D/g, "1")}@g.us`;
const JIDS = [PERSON_READ, PERSON_UNREAD, GROUP];

let tenantId = "";

beforeEach(async () => {
  tenantId = await resolveTenantIdForChannelAccount(SPACE);
  await prisma.waChat.createMany({
    data: [
      { jid: PERSON_READ, unread: 0, name: `Lida ${tag}` },
      { jid: PERSON_UNREAD, unread: 3, name: `Não lida ${tag}` },
      // isGroup falso de propósito: veio sem metadados.
      { jid: GROUP, unread: 1, name: `Grupo ${tag}`, isGroup: false },
    ].map((c) => ({
      tenantId,
      space: SPACE,
      lastMessageAt: new Date(),
      ...c,
    })),
  });
});

afterEach(async () => {
  await prisma.waChat.deleteMany({
    where: { tenantId, space: SPACE, jid: { in: JIDS } },
  });
});

async function jidsFor(filters: Parameters<typeof listChats>[1]) {
  const page = await listChats(SPACE, { q: tag, limit: 50, ...filters });
  return page.chats.map((c) => c.id).sort();
}

describe("listChats — atalhos da lista", () => {
  it("Todas traz as três; Não lidas só as com contador; Grupos só @g.us", async () => {
    expect(await jidsFor({})).toEqual([...JIDS].sort());
    expect(await jidsFor({ unreadOnly: true })).toEqual(
      [PERSON_UNREAD, GROUP].sort(),
    );
    expect(await jidsFor({ groupsOnly: true })).toEqual([GROUP]);
  });

  it("grupo + não lidas combinam", async () => {
    await prisma.waChat.updateMany({
      where: { tenantId, space: SPACE, jid: GROUP },
      data: { unread: 0 },
    });
    expect(await jidsFor({ groupsOnly: true, unreadOnly: true })).toEqual([]);
  });
});
