/**
 * Abandono de checkout (PR 4E.8) contra o Postgres de teste. Módulo
 * single-tenant (`leadforge`/`marketing`): nomes únicos, limpeza no fim.
 */

import { randomUUID } from "crypto";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("@/auth", () => ({ auth: vi.fn() }));

import { prisma } from "@backend/lib/prisma";
import { requireTestDatabaseUrl } from "../../../../test/guard-database";
import { sweepAbandonedCheckouts } from "./abandonment";

vi.setConfig({ testTimeout: 30_000, hookTimeout: 30_000 });

const TENANT = "leadforge";
const SPACE = "marketing";
const NOW = new Date("2026-11-20T12:00:00Z");
const made = { deals: [] as string[], clients: [] as string[] };

beforeAll(() => requireTestDatabaseUrl());

afterEach(async () => {
  await prisma.commercialFlowEvent.deleteMany({
    where: { dealId: { in: made.deals } },
  });
  await prisma.deal.deleteMany({ where: { id: { in: made.deals } } });
  await prisma.client.deleteMany({ where: { id: { in: made.clients } } });
  made.deals = [];
  made.clients = [];
});

async function deal(
  over: {
    ageDays?: number;
    stage?: "NEGOTIATION" | "WON";
    purchase?: boolean;
    slug?: string;
  } = {},
) {
  const client = await prisma.client.create({
    data: {
      tenantId: TENANT,
      space: SPACE,
      companyName: `Cliente 4E8 ${randomUUID()}`,
    },
  });
  const stage = await prisma.pipelineStage.findFirstOrThrow({
    where: {
      slug: over.slug ?? "checkout_iniciado",
      pipeline: { tenantId: TENANT, space: SPACE, active: true },
      active: true,
    },
  });
  const created = await prisma.deal.create({
    data: {
      tenantId: TENANT,
      space: SPACE,
      title: "Checkout 4E8",
      clientId: client.id,
      pipelineId: stage.pipelineId,
      stageId: stage.id,
      stage: over.stage ?? "NEGOTIATION",
      interest: "Plano X",
      createdAt: new Date(NOW.getTime() - (over.ageDays ?? 5) * 86_400_000),
      metadata: over.purchase === false ? {} : { purchase: { price: 99 } },
    },
  });
  made.clients.push(client.id);
  made.deals.push(created.id);
  return created;
}

const events = (dealId: string) =>
  prisma.commercialFlowEvent.count({
    where: { dealId, type: "checkout.abandoned" },
  });

describe("sweepAbandonedCheckouts", () => {
  it("registra o abandono uma vez e não mexe em etapa nem cria cobrança", async () => {
    const stale = await deal({ ageDays: 5 });
    const first = await sweepAbandonedCheckouts(SPACE, { now: NOW });
    expect(first.abandoned).toBeGreaterThanOrEqual(1);
    expect(await events(stale.id)).toBe(1);

    const again = await sweepAbandonedCheckouts(SPACE, { now: NOW });
    expect(again.abandoned).toBe(0);
    expect(await events(stale.id)).toBe(1);

    const after = await prisma.deal.findUniqueOrThrow({
      where: { id: stale.id },
      include: { pipelineStage: true },
    });
    expect(after.deletedAt).toBeNull();
    expect(after.pipelineStage?.slug).toBe("checkout_iniciado");
    expect(after.nextAction).toContain("Follow-up");
    expect(
      await prisma.invoice.count({ where: { clientId: after.clientId! } }),
    ).toBe(0);
  });

  it("recente, ganho, em outra etapa ou sem a venda congelada ficam de fora", async () => {
    const fresh = await deal({ ageDays: 1 });
    const won = await deal({ ageDays: 9, stage: "WON" });
    const awaiting = await deal({
      ageDays: 9,
      slug: "aguardando_pagamento",
    });
    const noPurchase = await deal({ ageDays: 9, purchase: false });
    await sweepAbandonedCheckouts(SPACE, { now: NOW });
    for (const d of [fresh, won, awaiting, noPurchase]) {
      expect(await events(d.id)).toBe(0);
    }
  });
});
