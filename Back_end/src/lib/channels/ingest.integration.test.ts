/**
 * Gravação Telegram no Postgres de teste: uma vez só, mesmo com replay e
 * corrida, e invisível para outro tenant. Não usa leadforge_dev.
 *
 * npm run test -- ingest.integration
 */

import { randomUUID } from "crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@backend/lib/prisma";
import { requireTestDatabaseUrl } from "../../../../test/guard-database";
import { IngestScopeError, ingestTelegramMessages } from "./ingest";
import type { InboundMessage } from "./inbound";

requireTestDatabaseUrl();

const suffix = randomUUID().slice(0, 8);
const TENANT_A = `test-tg-a-${suffix}`;
const TENANT_B = `test-tg-b-${suffix}`;
const SPACE_A = `tg-a-${suffix}`;
const SPACE_B = `tg-b-${suffix}`;

function item(externalId = "7"): {
  direction: "INBOUND";
  message: InboundMessage;
} {
  return {
    direction: "INBOUND",
    message: {
      externalId,
      conversationExternalId: "99",
      contactExternalId: "99",
      sentAt: new Date("2026-11-04T12:00:00.000Z"),
      type: "text",
      text: "olá",
      contactDisplay: { name: "Ana", handle: "ana_teste" },
    },
  };
}

beforeAll(async () => {
  await prisma.tenant.createMany({
    data: [
      { id: TENANT_A, slug: TENANT_A, name: TENANT_A },
      { id: TENANT_B, slug: TENANT_B, name: TENANT_B },
    ],
  });
});

afterAll(async () => {
  await prisma.channelAccount.deleteMany({
    where: { externalId: { in: [SPACE_A, SPACE_B] } },
  });
  await prisma.tenant.deleteMany({
    where: { id: { in: [TENANT_A, TENANT_B] } },
  });
});

describe("ingestTelegramMessages", () => {
  it("grava uma vez no replay e na corrida", async () => {
    const first = await ingestTelegramMessages({
      tenantId: TENANT_A,
      space: SPACE_A,
      items: [item()],
    });
    const replay = await ingestTelegramMessages({
      tenantId: TENANT_A,
      space: SPACE_A,
      items: [item()],
    });
    expect(first.stored).toBe(1);
    expect(replay.duplicates).toBe(1);
    await Promise.all(
      Array.from({ length: 5 }, () =>
        ingestTelegramMessages({
          tenantId: TENANT_A,
          space: SPACE_A,
          items: [item("8")],
        }),
      ),
    );
    const rows = await prisma.message.findMany({
      where: {
        tenantId: TENANT_A,
        space: SPACE_A,
        externalId: { in: ["7", "8"] },
      },
    });
    expect(rows).toHaveLength(2);
    const contact = await prisma.contact.findFirst({
      where: { tenantId: TENANT_A, space: SPACE_A, externalId: "99" },
    });
    expect(contact?.handle).toBe("ana_teste");
  });

  it("não entrega a conversa a outro tenant nem aceita o espaço alheio", async () => {
    await expect(
      ingestTelegramMessages({
        tenantId: TENANT_B,
        space: SPACE_A,
        items: [item("9")],
      }),
    ).rejects.toBeInstanceOf(IngestScopeError);
    const leaked = await prisma.message.count({
      where: { tenantId: TENANT_B, space: SPACE_A },
    });
    expect(leaked).toBe(0);
    await ingestTelegramMessages({
      tenantId: TENANT_B,
      space: SPACE_B,
      items: [item("10")],
    });
    const otherSpace = await prisma.message.count({
      where: { tenantId: TENANT_A, space: SPACE_B },
    });
    expect(otherSpace).toBe(0);
    const own = await prisma.message.count({
      where: { tenantId: TENANT_B, space: SPACE_B, externalId: "10" },
    });
    expect(own).toBe(1);
  });
});
