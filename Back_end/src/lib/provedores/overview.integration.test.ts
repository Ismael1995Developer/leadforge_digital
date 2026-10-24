/**
 * Resumo dos providers para a tela (PR 5A.8): contadores reais, provider
 * legado (Bolten) só leitura e nada sensível na resposta.
 */

import { randomUUID } from "crypto";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { IntegrationPlatform } from "@prisma/client";

vi.mock("@/auth", () => ({ auth: vi.fn() }));
vi.mock("@backend/lib/auth-guard", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@backend/lib/auth-guard")>();
  return { ...actual, requireAdmin: vi.fn() };
});
vi.mock("@backend/lib/spaces/server", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@backend/lib/spaces/server")>();
  return {
    ...actual,
    getActiveSpaceId: vi.fn().mockResolvedValue("marketing"),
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

import { prisma } from "@backend/lib/prisma";
import { ForbiddenError } from "@backend/lib/api";
import { requireAdmin } from "@backend/lib/auth-guard";
import { requireTestDatabaseUrl } from "../../../../test/guard-database";
import { GET as overviewRoute } from "@/app/api/painel/provedores/route";
import { getProvidersOverview } from "./overview";
import { BOLTEN_PROVIDER_DEFINITION, createProviderRegistry } from "./registry";
import { FIXTURE_PLATFORM, makeFixtureProviders } from "./testing/fakes";

const TENANT = "leadforge";
const SPACE = "marketing";
const NOW = new Date("2026-10-26T15:00:00Z");
const f = makeFixtureProviders();
const registry = createProviderRegistry([
  ...f.registry.list(),
  BOLTEN_PROVIDER_DEFINITION,
]);
const Y = FIXTURE_PLATFORM.Y_API as IntegrationPlatform;
const created: string[] = [];

beforeAll(() => requireTestDatabaseUrl());

afterEach(async () => {
  await prisma.providerOperation.deleteMany({
    where: { clientId: { in: created } },
  });
  await prisma.boltenProjectAction.deleteMany({
    where: { clientId: { in: created } },
  });
  await prisma.clientIntegration.deleteMany({
    where: { clientId: { in: created } },
  });
  await prisma.client.deleteMany({ where: { id: { in: created } } });
  created.length = 0;
  vi.mocked(requireAdmin).mockReset();
});

async function client(over: { tenantId?: string; space?: string } = {}) {
  const row = await prisma.client.create({
    data: {
      tenantId: over.tenantId ?? TENANT,
      space: over.space ?? SPACE,
      companyName: `Cliente ${randomUUID()}`,
    },
  });
  created.push(row.id);
  return row;
}

const op = (clientId: string, over: Record<string, unknown> = {}) =>
  prisma.providerOperation.create({
    data: {
      tenantId: TENANT,
      space: SPACE,
      clientId,
      platform: Y,
      kind: "SUSPEND",
      executionMode: "API",
      sequence: 1,
      requestedAt: NOW,
      reason: "SUSPENDED",
      dedupKey: `k-${randomUUID()}`,
      externalRef: `acct-${randomUUID().slice(0, 6)}`,
      ...over,
    },
  });

describe("getProvidersOverview", () => {
  it("conta pendentes, escaladas, incertas, tentativas, vínculos e a última ação do escopo", async () => {
    const [a, b, c, other] = [
      await client(),
      await client(),
      await client(),
      await client({ space: "solar" }),
    ];
    await op(a.id, { attempts: 2 });
    await op(b.id, { attempts: 4, escalatedAt: NOW, outcomeUnknown: true });
    await op(c.id, {
      status: "APPLIED",
      appliedAt: NOW,
      confirmedAt: NOW,
      kind: "REACTIVATE",
    });
    await op(other.id, { space: "solar", attempts: 5 });
    await prisma.clientIntegration.create({
      data: {
        tenantId: TENANT,
        space: SPACE,
        clientId: a.id,
        platform: Y,
        externalId: "acct-a",
        status: "CONNECTED",
      },
    });

    const all = await getProvidersOverview(
      { tenantId: TENANT, space: SPACE },
      { registry, enabled: new Set([Y]) },
    );
    const y = all.find((p) => p.platform === Y)!;
    expect(y).toMatchObject({
      enabled: true,
      mode: "API",
      legacyQueue: false,
      configured: true,
      pending: 2,
      escalated: 1,
      outcomeUnknown: 1,
      maxAttempts: 4,
      boundClients: 1,
    });
    expect(y.lastAction).toMatchObject({
      kind: "REACTIVATE",
      execution: "API",
    });

    const x = all.find((p) => p.platform === FIXTURE_PLATFORM.X_MANUAL)!;
    expect(x).toMatchObject({
      enabled: false,
      configured: null,
      pending: 0,
      lastAction: null,
    });
  });

  it("Bolten aparece como legado, sem ProviderOperation e nunca 'ligado' pela trava", async () => {
    const c = await client();
    await prisma.boltenProjectAction.create({
      data: {
        tenantId: TENANT,
        space: SPACE,
        clientId: c.id,
        dealId: "d1",
        integrationId: "i1",
        externalProjectId: "p1",
        action: "DEACTIVATE_PROJECT",
        status: "PENDING",
        sequence: 1,
        requestedAt: NOW,
        reason: "SUSPENDED",
        dedupKey: `${c.id}:1`,
      },
    });
    const all = await getProvidersOverview(
      { tenantId: TENANT, space: SPACE },
      { registry, enabled: new Set(["BOLTEN", Y]) },
    );
    const bolten = all.find((p) => p.platform === "BOLTEN")!;
    expect(bolten).toMatchObject({
      legacyQueue: true,
      enabled: false,
      pending: 1,
      escalated: 0,
      outcomeUnknown: 0,
    });
    expect(bolten.legacyHint).toContain("Ações Bolten");
  });

  it("não devolve segredo, id de conta nem e-mail", async () => {
    const c = await client();
    await op(c.id, { externalRef: "acct-segredo-999" });
    const json = JSON.stringify(
      await getProvidersOverview(
        { tenantId: TENANT, space: SPACE },
        { registry, enabled: new Set([Y]) },
      ),
    );
    expect(json).not.toContain("acct-segredo-999");
    expect(json).not.toContain("@");
    expect(json.toLowerCase()).not.toContain("key");
  });

  it("a rota exige admin", async () => {
    vi.mocked(requireAdmin).mockRejectedValue(new ForbiddenError());
    expect((await overviewRoute()).status).toBe(403);
    vi.mocked(requireAdmin).mockResolvedValue({} as never);
    const ok = await overviewRoute();
    expect(ok.status).toBe(200);
    expect(await ok.json()).toHaveProperty("providers");
  });
});
