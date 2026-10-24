/**
 * Direito contratado por compra self-service, sem contrato (PR 4E.7), contra o
 * Postgres de teste. Cada teste usa um tenant ISOLADO (`t-4e7-…`).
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

import { prisma } from "@backend/lib/prisma";
import { requireTestDatabaseUrl } from "../../../../test/guard-database";
import {
  effectiveAccess,
  endSitePackageEntitlements,
  grantSitePackageEntitlements,
  hasActiveFeatureEntitlement,
} from "./entitlements";
import { computeCompetenceLines } from "./bolten-cost-accrual-repository";

vi.setConfig({ testTimeout: 30_000, hookTimeout: 30_000 });

const SPACE = "marketing";
const tenants: string[] = [];

beforeAll(() => requireTestDatabaseUrl());

afterEach(async () => {
  const where = { tenantId: { in: tenants } };
  await prisma.externalAddonCostAccrual.deleteMany({ where });
  await prisma.clientFeatureEntitlement.deleteMany({ where });
  await prisma.clientIntegrationLinkEvent.deleteMany({ where });
  await prisma.clientIntegration.deleteMany({ where });
  await prisma.client.deleteMany({ where });
  await prisma.externalAddon.deleteMany({ where });
  tenants.length = 0;
});

function tenant(): string {
  const id = `t-4e7-${randomUUID()}`;
  tenants.push(id);
  return id;
}

async function setup(tenantId: string, featureKey = "bolten.ai_agent") {
  const addon = await prisma.externalAddon.create({
    data: {
      tenantId,
      space: SPACE,
      internalName: featureKey,
      commercialName: "Agente de IA",
      slug: `ai-${randomUUID()}`,
      provider: "BOLTEN",
      featureKey,
      active: false,
      costAmount: 60,
      costCurrency: "BRL",
      exchangeRateToBRL: 1,
      costBillingMode: "PER_CLIENT_MONTHLY",
      targetMarginPercent: 30,
      suggestedPrice: 100,
    },
  });
  const client = await prisma.client.create({
    data: { tenantId, space: SPACE, companyName: `Cliente ${randomUUID()}` },
  });
  return { addon, client };
}

const snapshot = (
  addon: { id: string; featureKey: string },
  over: Record<string, unknown> = {},
) => [
  {
    externalAddonId: addon.id,
    commercialName: "Agente de IA",
    featureKey: addon.featureKey,
    sourceType: "COMBO",
    sourceId: "combo-1",
    saleMode: "INCLUDED",
    quantity: 1,
    saleBillingPeriod: "MONTHLY",
    ...over,
  },
];

const rows = (tenantId: string, clientId: string) =>
  prisma.clientFeatureEntitlement.findMany({
    where: { tenantId, clientId },
  });

describe("grantSitePackageEntitlements", () => {
  it("concede sem contrato, congela o preço atribuído e é idempotente", async () => {
    const tenantId = tenant();
    const { addon, client } = await setup(tenantId);
    const input = {
      tenantId,
      space: SPACE,
      clientId: client.id,
      sitePackageId: "pkg-1",
      addons: snapshot(addon, { quantity: 2 }),
      startedAt: new Date("2026-10-01T12:00:00Z"),
    };
    expect((await grantSitePackageEntitlements(input)).granted).toBe(1);
    expect((await grantSitePackageEntitlements(input)).granted).toBe(0);

    const list = await rows(tenantId, client.id);
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({
      contractId: null,
      sourceType: "SITE_PACKAGE",
      sourceId: "pkg-1",
      active: true,
    });
    expect(Number(list[0].quantity)).toBe(2);
    expect(list[0].attributedMonthlyPrice).not.toBeNull();
  });

  it("concessões concorrentes geram UMA linha (índice parcial)", async () => {
    const tenantId = tenant();
    const { addon, client } = await setup(tenantId);
    const input = {
      tenantId,
      space: SPACE,
      clientId: client.id,
      sitePackageId: "pkg-1",
      addons: snapshot(addon),
      startedAt: new Date(),
    };
    await Promise.all(
      Array.from({ length: 5 }, () => grantSitePackageEntitlements(input)),
    );
    expect(await rows(tenantId, client.id)).toHaveLength(1);
  });

  it("encerra sem apagar e a recompra reativa a mesma linha", async () => {
    const tenantId = tenant();
    const { addon, client } = await setup(tenantId);
    const base = {
      tenantId,
      space: SPACE,
      clientId: client.id,
      sitePackageId: "pkg-1",
    };
    await grantSitePackageEntitlements({
      ...base,
      addons: snapshot(addon),
      startedAt: new Date("2026-08-01T12:00:00Z"),
    });
    expect(await endSitePackageEntitlements(base)).toBe(1);
    expect(await endSitePackageEntitlements(base)).toBe(0);
    let [row] = await rows(tenantId, client.id);
    expect(row.active).toBe(false);
    expect(row.endedAt).not.toBeNull();

    await grantSitePackageEntitlements({
      ...base,
      addons: snapshot(addon),
      startedAt: new Date("2026-10-01T12:00:00Z"),
    });
    const after = await rows(tenantId, client.id);
    expect(after).toHaveLength(1);
    [row] = after;
    expect(row.active).toBe(true);
    expect(row.endedAt).toBeNull();
  });

  it("add-on de outro tenant/espaço no snapshot nunca concede", async () => {
    const tenantId = tenant();
    const other = tenant();
    const { client } = await setup(tenantId);
    const foreign = await setup(other, "bolten.crm");
    const result = await grantSitePackageEntitlements({
      tenantId,
      space: SPACE,
      clientId: client.id,
      sitePackageId: "pkg-1",
      addons: snapshot(foreign.addon),
      startedAt: new Date(),
    });
    expect(result.granted).toBe(0);
    expect(await rows(tenantId, client.id)).toHaveLength(0);
  });
});

describe("consumidores enxergam o direito sem contrato", () => {
  it("hasActiveFeatureEntitlement: ativo e encerrado", async () => {
    const tenantId = tenant();
    const { addon, client } = await setup(tenantId);
    const base = {
      tenantId,
      space: SPACE,
      clientId: client.id,
      sitePackageId: "pkg-1",
    };
    await grantSitePackageEntitlements({
      ...base,
      addons: snapshot(addon),
      startedAt: new Date(),
    });
    expect(
      await hasActiveFeatureEntitlement(
        client.id,
        addon.featureKey,
        SPACE,
        tenantId,
      ),
    ).toBe(true);
    await endSitePackageEntitlements(base);
    expect(
      await hasActiveFeatureEntitlement(
        client.id,
        addon.featureKey,
        SPACE,
        tenantId,
      ),
    ).toBe(false);
  });

  it("apuração Bolten (4D.2) conta o cliente self-service", async () => {
    const tenantId = tenant();
    const { addon, client } = await setup(tenantId);
    const integration = await prisma.clientIntegration.create({
      data: {
        tenantId,
        space: SPACE,
        clientId: client.id,
        platform: "BOLTEN",
        externalId: `proj-${randomUUID()}`,
        status: "CONNECTED",
      },
    });
    await prisma.clientIntegration.update({
      where: { id: integration.id },
      data: { createdAt: new Date("2026-08-01T12:00:00Z") },
    });
    await grantSitePackageEntitlements({
      tenantId,
      space: SPACE,
      clientId: client.id,
      sitePackageId: "pkg-1",
      addons: snapshot(addon),
      startedAt: new Date("2026-08-01T12:00:00Z"),
    });

    const lines = await computeCompetenceLines(
      { tenantId, space: SPACE },
      "2026-10",
      "America/Sao_Paulo",
    );
    expect(lines).toHaveLength(1);
    expect(lines[0].clientId).toBe(client.id);
    expect(lines[0].forecastAmount).toBe(60);
  });
});

describe("effectiveAccess", () => {
  it("direito contratado não é acesso efetivo", () => {
    expect(effectiveAccess("TRIAL", false)).toBe("FULL");
    expect(effectiveAccess("ACTIVE", true)).toBe("FULL");
    expect(effectiveAccess("GRACE_PERIOD", true)).toBe("FULL");
    expect(effectiveAccess("READ_ONLY", true)).toBe("READ_ONLY");
    expect(effectiveAccess("SUSPENDED", true)).toBe("NONE");
    expect(effectiveAccess("CANCELLED", true)).toBe("NONE");
    expect(effectiveAccess("AWAITING_PAYMENT", true)).toBe("NONE");
    expect(effectiveAccess("ACTIVE", false)).toBe("NONE");
    expect(effectiveAccess(null, true)).toBe("NONE");
  });
});
