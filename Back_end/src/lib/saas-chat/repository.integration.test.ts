/**
 * Chat do cliente SaaS (Feature-021.7): isolamento por organização,
 * idempotência, contadores de não lida, limite por hora e cursor do polling.
 */
import { randomUUID } from "crypto";
import { afterAll, describe, expect, it, vi } from "vitest";
import "../../../../test/pool-limit";
import { requireTestDatabaseUrl } from "../../../../test/guard-database";

requireTestDatabaseUrl();

vi.mock("@/auth", () => ({ auth: vi.fn() }));

import { prisma } from "@backend/lib/prisma";
import {
  CLIENT_HOURLY_LIMIT,
  listAdminThreads,
  readAdminThread,
  readClientChat,
  sendClientMessage,
  sendStaffMessage,
} from "./repository";

const RUN = `ch${Date.now()}`;
const tenantIds: string[] = [];
const orgIds: string[] = [];

async function org() {
  const tenantId = `${RUN}-${randomUUID().slice(0, 6)}`;
  await prisma.tenant.create({
    data: { id: tenantId, slug: tenantId, name: tenantId },
  });
  tenantIds.push(tenantId);
  const o = await prisma.saasOrganization.create({
    data: { name: `org ${tenantId}`, tenantId },
  });
  orgIds.push(o.id);
  return o.id;
}

const client = (organizationId: string, text: string, key?: string) =>
  sendClientMessage(prisma, {
    organizationId,
    userId: "user-1",
    userName: "Cliente",
    data: { text, key },
  });

afterAll(async () => {
  await prisma.saasChatThread.deleteMany({
    where: { organizationId: { in: orgIds } },
  });
  await prisma.saasOrganization.deleteMany({ where: { id: { in: orgIds } } });
  await prisma.tenant.deleteMany({ where: { id: { in: tenantIds } } });
});

describe("chat do cliente SaaS (021.7)", () => {
  it("cada organização só vê a própria conversa", async () => {
    const a = await org();
    const b = await org();
    await client(a, "olá da A");
    const deA = await readClientChat(prisma, { organizationId: a });
    const deB = await readClientChat(prisma, { organizationId: b });
    expect(deA.messages.map((m) => m.text)).toEqual(["olá da A"]);
    expect(deB.messages).toHaveLength(0);
  });

  it("mesma chave não duplica nem conta duas vezes; autor do cliente não aparece", async () => {
    const a = await org();
    const key = `chave-${randomUUID()}`;
    const [x, y] = await Promise.all([
      client(a, "uma vez", key),
      client(a, "uma vez", key),
    ]);
    expect(x.message.id).toBe(y.message.id);
    expect([x.created, y.created].filter(Boolean)).toHaveLength(1);
    const thread = await prisma.saasChatThread.findUniqueOrThrow({
      where: { organizationId: a },
    });
    expect(thread.staffUnread).toBe(1);
    const lida = await readClientChat(prisma, { organizationId: a });
    expect(lida.messages).toHaveLength(1);
    expect(lida.messages[0].authorName).toBeNull();
  });

  it("contadores: equipe vê não lida, abre e zera; resposta chega ao cliente", async () => {
    const a = await org();
    await client(a, "preciso de ajuda");
    const lista = await listAdminThreads(prisma);
    const t = lista.find((x) => x.organizationId === a);
    expect(t?.unread).toBe(1);

    const aberta = await readAdminThread(prisma, t!.id);
    expect(aberta.messages).toHaveLength(1);
    expect(
      (await listAdminThreads(prisma)).find((x) => x.id === t!.id)?.unread,
    ).toBe(0);

    await sendStaffMessage(prisma, {
      threadId: t!.id,
      actorId: "master-1",
      actorName: "Ana",
      data: { text: "claro, vamos ver" },
    });
    const cliente = await readClientChat(prisma, { organizationId: a });
    expect(cliente.messages.map((m) => m.direction)).toEqual([
      "CLIENT",
      "STAFF",
    ]);
    expect(cliente.messages[1].authorName).toBe("Ana");
    const depois = await prisma.saasChatThread.findUniqueOrThrow({
      where: { id: t!.id },
    });
    expect(depois.clientUnread).toBe(0);
  });

  it("cursor devolve o que é novo e não o que ficou antes da janela", async () => {
    const a = await org();
    const primeira = await client(a, "primeira");
    const segunda = await client(a, "segunda");
    await prisma.saasChatMessage.update({
      where: { id: primeira.message.id },
      data: { createdAt: new Date(Date.now() - 5 * 60_000) },
    });
    const novas = await readClientChat(prisma, {
      organizationId: a,
      after: segunda.message.createdAt,
    });
    expect(novas.messages.map((m) => m.text)).toEqual(["segunda"]);
  });

  it("Bug-025: mensagem que comita depois de outra mais nova não se perde", async () => {
    // `createdAt` é o início da transação: uma transação lenta comita DEPOIS
    // de outra mais nova e ganha data ANTERIOR ao cursor do polling.
    const a = await org();
    const primeira = await client(a, "primeira");
    const nova = await client(a, "nova");
    const t = await prisma.saasChatThread.findUniqueOrThrow({
      where: { organizationId: a },
    });
    const cursor = nova.message.createdAt;
    await prisma.saasChatMessage.create({
      data: {
        threadId: t.id,
        direction: "STAFF",
        authorUserId: "master-1",
        authorName: "Ana",
        text: "tardia",
        createdAt: new Date(new Date(cursor).getTime() - 2000),
      },
    });
    const lidas = await readClientChat(prisma, {
      organizationId: a,
      after: cursor,
    });
    expect(lidas.messages.map((m) => m.text)).toContain("tardia");
    // A janela repete mensagens já vistas; o cliente deduplica por id.
    expect(lidas.messages.map((m) => m.id)).toContain(primeira.message.id);
  });

  it("limite por hora por pessoa", async () => {
    const a = await org();
    for (let n = 0; n < CLIENT_HOURLY_LIMIT; n++) {
      await client(a, `m${n}`);
    }
    await expect(client(a, "passou")).rejects.toThrow();
  });
});
