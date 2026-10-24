/**
 * Iniciar o teste de um negócio convertido (PR 4E.10) — Postgres real.
 * Módulo single-tenant (`leadforge`/`marketing`); nomes únicos e limpeza.
 */

import { randomUUID } from "crypto";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("@/auth", () => ({ auth: vi.fn() }));
vi.mock("@backend/lib/spaces/server", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@backend/lib/spaces/server")>();
  return {
    ...actual,
    getActiveSpaceId: vi.fn().mockResolvedValue("marketing"),
    getActiveSpace: vi.fn().mockResolvedValue({ id: "marketing" }),
  };
});
vi.mock("@backend/lib/tenant/context", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@backend/lib/tenant/context")>();
  return {
    ...actual,
    getCurrentTenantId: vi.fn().mockResolvedValue("leadforge"),
  };
});
vi.mock("@backend/lib/email/sender", async (importOriginal) => {
  const real =
    await importOriginal<typeof import("@backend/lib/email/sender")>();
  return { ...real, sendEmail: vi.fn().mockResolvedValue({ success: true }) };
});

import { prisma } from "@backend/lib/prisma";
import { BadRequestError, ConflictError } from "@backend/lib/api";
import { requireTestDatabaseUrl } from "../../../../test/guard-database";
import { startTrialForAcquisitionDeal } from "./acquisition-conversion";

vi.setConfig({ testTimeout: 30_000, hookTimeout: 30_000 });

const TENANT = "leadforge";
const SPACE = "marketing";
const made = { clients: [] as string[], pkgs: [] as string[] };

beforeAll(() => requireTestDatabaseUrl());

afterEach(async () => {
  const deals = await prisma.deal.findMany({
    where: { clientId: { in: made.clients } },
    select: { id: true },
  });
  const dealIds = deals.map((d) => d.id);
  await prisma.commercialFlowEvent.deleteMany({
    where: { dealId: { in: dealIds } },
  });
  await prisma.emailDeliveryQueue.deleteMany({
    where: { clientId: { in: made.clients } },
  });
  await prisma.deal.deleteMany({ where: { id: { in: dealIds } } });
  await prisma.client.deleteMany({ where: { id: { in: made.clients } } });
  await prisma.sitePackage.deleteMany({ where: { id: { in: made.pkgs } } });
  made.clients = [];
  made.pkgs = [];
});

async function convertedDeal(
  over: { withClient?: boolean; slug?: string; trialDays?: number | null } = {},
) {
  const stage = await prisma.pipelineStage.findFirstOrThrow({
    where: {
      slug: over.slug ?? "checkout_iniciado",
      active: true,
      pipeline: { tenantId: TENANT, space: SPACE, active: true },
    },
  });
  const client = await prisma.client.create({
    data: {
      tenantId: TENANT,
      space: SPACE,
      companyName: `Cliente 4E10 ${randomUUID()}`,
      email: `c-${randomUUID()}@example.test`,
    },
  });
  const pkg = await prisma.sitePackage.create({
    data: {
      tenantId: TENANT,
      space: SPACE,
      category: "PACOTES_DIGITAIS",
      name: `Plano 4E10 ${randomUUID()}`,
      slug: `plano-4e10-${randomUUID()}`,
      ctaLabel: "Testar",
      ctaType: "TRIAL",
      trialDays: over.trialDays === undefined ? 10 : over.trialDays,
      priceOverride: 99,
    },
  });
  const deal = await prisma.deal.create({
    data: {
      tenantId: TENANT,
      space: SPACE,
      title: "Convertido",
      clientId: over.withClient === false ? null : client.id,
      sitePackageId: pkg.id,
      pipelineId: stage.pipelineId,
      stageId: stage.id,
      stage: stage.category,
      estimatedValue: 99,
    },
  });
  made.clients.push(client.id);
  made.pkgs.push(pkg.id);
  return { deal, client, pkg };
}

describe("startTrialForAcquisitionDeal", () => {
  it("move para 'Teste 7 dias', grava as datas do pacote e registra o marco", async () => {
    const { deal } = await convertedDeal({ trialDays: 10 });
    const result = await startTrialForAcquisitionDeal({ dealId: deal.id });
    expect(result.trialDays).toBe(10);

    const after = await prisma.deal.findUniqueOrThrow({
      where: { id: deal.id },
      include: { pipelineStage: true },
    });
    expect(after.pipelineStage?.slug).toBe("teste_7_dias");
    expect(after.trialStartedAt).not.toBeNull();
    const days =
      (after.trialEndsAt!.getTime() - after.trialStartedAt!.getTime()) /
      86_400_000;
    expect(Math.round(days)).toBe(10);
    expect(
      await prisma.commercialFlowEvent.count({
        where: { dealId: deal.id, type: "lifecycle.trial_started" },
      }),
    ).toBe(1);
  });

  it("duplo clique: o segundo recebe 409 e nada duplica", async () => {
    const { deal } = await convertedDeal();
    const [a, b] = await Promise.allSettled([
      startTrialForAcquisitionDeal({ dealId: deal.id }),
      startTrialForAcquisitionDeal({ dealId: deal.id }),
    ]);
    const ok = [a, b].filter((r) => r.status === "fulfilled");
    const failed = [a, b].filter(
      (r): r is PromiseRejectedResult => r.status === "rejected",
    );
    expect(ok).toHaveLength(1);
    expect(failed).toHaveLength(1);
    expect(failed[0].reason).toBeInstanceOf(ConflictError);
    expect(
      await prisma.commercialFlowEvent.count({
        where: { dealId: deal.id, type: "lifecycle.trial_started" },
      }),
    ).toBe(1);
  });

  it("sem cliente, em outra etapa ou já ganho: recusa", async () => {
    const noClient = await convertedDeal({ withClient: false });
    await expect(
      startTrialForAcquisitionDeal({ dealId: noClient.deal.id }),
    ).rejects.toBeInstanceOf(BadRequestError);

    const wrongStage = await convertedDeal({ slug: "aguardando_pagamento" });
    await expect(
      startTrialForAcquisitionDeal({ dealId: wrongStage.deal.id }),
    ).rejects.toBeInstanceOf(BadRequestError);

    const won = await convertedDeal();
    await prisma.deal.update({
      where: { id: won.deal.id },
      data: { stage: "WON" },
    });
    await expect(
      startTrialForAcquisitionDeal({ dealId: won.deal.id }),
    ).rejects.toBeInstanceOf(BadRequestError);
  });
});
