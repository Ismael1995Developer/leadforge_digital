/**
 * Automação nunca fala com grupo — Postgres real (TEST_DATABASE_URL).
 *
 * A mensagem de ausência e o fluxo automático são respostas a UMA pessoa. A
 * resposta automática do gateway já ignorava grupos; estes dois não: fora do
 * horário, quem escrevesse num grupo fazia a ausência sair para todos os
 * participantes, e a primeira mensagem do grupo disparava o fluxo nele.
 *
 * Como rodar: npm run test -- automacao-grupos
 */

import { randomUUID } from "crypto";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { prisma } from "@backend/lib/prisma";
import { resolveTenantIdForChannelAccount } from "@backend/lib/tenant/context";
import { startInstanceIfNeeded } from "../flows/repository";
import { releaseAwayReply, touchInboxOnMessage } from "./repository";
import type { WaMessage } from "../types";

const SPACE = "solar";
const suffix = randomUUID().slice(0, 8);
const PERSON = `5511${Date.now().toString().slice(-8)}@s.whatsapp.net`;
const GROUP = `1203630${suffix.replace(/\D/g, "0")}@g.us`;

let tenantId = "";
let previousSettings: Awaited<
  ReturnType<typeof prisma.waInboxSettings.findUnique>
> = null;
const flowIds: string[] = [];

function inbound(chatId: string): WaMessage {
  return {
    id: `msg-${randomUUID()}`,
    chatId,
    fromMe: false,
    timestamp: Math.floor(Date.now() / 1000),
    text: "oi",
    type: "text",
  };
}

beforeEach(async () => {
  tenantId = await resolveTenantIdForChannelAccount(SPACE);
  previousSettings = await prisma.waInboxSettings.findUnique({
    where: { tenantId_space: { tenantId, space: SPACE } },
  });
  // Todos os dias desligados: qualquer instante é "fora do horário".
  const closed = Array.from({ length: 7 }, (_, weekday) => ({
    weekday,
    enabled: false,
    start: "09:00",
    end: "18:00",
  }));
  await prisma.waInboxSettings.upsert({
    where: { tenantId_space: { tenantId, space: SPACE } },
    create: {
      tenantId,
      space: SPACE,
      autoAssign: false,
      awayEnabled: true,
      awayMessage: "estamos fora",
      businessHours: closed,
    },
    update: {
      autoAssign: false,
      awayEnabled: true,
      awayMessage: "estamos fora",
      businessHours: closed,
    },
  });
  for (const jid of [PERSON, GROUP]) {
    await prisma.waChat.create({
      data: {
        tenantId,
        space: SPACE,
        jid,
        name: jid,
        isGroup: jid.endsWith("@g.us"),
      },
    });
  }
});

afterEach(async () => {
  const jids = [PERSON, GROUP];
  await prisma.waInboxEvent.deleteMany({
    where: { tenantId, space: SPACE, chatJid: { in: jids } },
  });
  await prisma.waInboxConversation.deleteMany({
    where: { tenantId, space: SPACE, chatJid: { in: jids } },
  });
  await prisma.waChat.deleteMany({
    where: { tenantId, space: SPACE, jid: { in: jids } },
  });
  if (flowIds.length) {
    await prisma.waFlow.deleteMany({
      where: { id: { in: flowIds.splice(0) } },
    });
  }
  if (previousSettings) {
    const p = previousSettings;
    await prisma.waInboxSettings.update({
      where: { tenantId_space: { tenantId, space: SPACE } },
      data: {
        autoAssign: p.autoAssign,
        awayEnabled: p.awayEnabled,
        awayMessage: p.awayMessage,
        businessHours: p.businessHours ?? undefined,
      },
    });
  } else {
    await prisma.waInboxSettings.deleteMany({
      where: { tenantId, space: SPACE },
    });
  }
});

describe("mensagem de ausência", () => {
  it("mensagem que chegou sem decifrar não dispara; a versão decifrada (mesmo id) dispara", async () => {
    const decifrada = inbound(PERSON);
    const placeholder: WaMessage = { ...decifrada, text: "", type: "other" };
    expect(await touchInboxOnMessage(SPACE, placeholder)).toBeNull();
    expect(await touchInboxOnMessage(SPACE, decifrada)).toMatchObject({
      jid: PERSON,
      text: "estamos fora",
    });
  });

  it("fora do horário responde a pessoa, mas nunca o grupo", async () => {
    expect(await touchInboxOnMessage(SPACE, inbound(GROUP))).toBeNull();

    const job = await touchInboxOnMessage(SPACE, inbound(PERSON));
    expect(job).toMatchObject({
      account: SPACE,
      jid: PERSON,
      text: "estamos fora",
    });
  });

  it("envio que falhou libera o cooldown — a próxima mensagem tenta de novo", async () => {
    const job = await touchInboxOnMessage(SPACE, inbound(PERSON));
    expect(job).not.toBeNull();
    // Reservado: dentro do cooldown, nova mensagem não gera outra ausência.
    expect(await touchInboxOnMessage(SPACE, inbound(PERSON))).toBeNull();

    await releaseAwayReply(job!);

    const retry = await touchInboxOnMessage(SPACE, inbound(PERSON));
    expect(retry).toMatchObject({ jid: PERSON, text: "estamos fora" });
  });

  it("não desfaz uma reserva mais nova feita depois", async () => {
    const stale = await touchInboxOnMessage(SPACE, inbound(PERSON));
    await releaseAwayReply(stale!);
    const fresh = await touchInboxOnMessage(SPACE, inbound(PERSON));
    expect(fresh).not.toBeNull();

    // A liberação atrasada da primeira reserva não pode apagar a segunda.
    await releaseAwayReply(stale!);

    const row = await prisma.waInboxConversation.findUniqueOrThrow({
      where: { id: fresh!.conversationId },
    });
    expect(row.lastAwayAt?.getTime()).toBe(fresh!.reservedAt.getTime());
  });
});

describe("fluxo automático", () => {
  it("começa na conversa com a pessoa, nunca no grupo", async () => {
    const existing = await prisma.waFlow.count({
      where: { tenantId: "leadforge", space: SPACE, active: true },
    });
    expect(existing, "banco de teste com fluxo ativo de sobra").toBe(0);
    const flow = await prisma.waFlow.create({
      data: {
        tenantId: "leadforge",
        space: SPACE,
        name: `Fluxo ${suffix}`,
        active: true,
        steps: { create: [{ order: 0, text: "bem-vindo" }] },
      },
    });
    flowIds.push(flow.id);

    expect(await startInstanceIfNeeded(SPACE, GROUP)).toBeNull();
    expect(
      await prisma.waFlowInstance.count({ where: { chatId: GROUP } }),
    ).toBe(0);

    expect(await startInstanceIfNeeded(SPACE, PERSON)).toMatchObject({
      jid: PERSON,
      text: "bem-vindo",
    });
  });
});
