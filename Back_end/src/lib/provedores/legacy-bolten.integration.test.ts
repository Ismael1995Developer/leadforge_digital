/**
 * Bolten como provider LEGADO (PR 5A.9): registrado, visível, mas nunca
 * governado pelo framework — a fila dele continua sendo `BoltenProjectAction`.
 * Os testes do módulo `bolten-acoes`, do 4D e da jornada de ciclo de vida
 * rodam sem alteração (cobrem o comportamento); aqui só se prova a fronteira.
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
import { requireTestDatabaseUrl } from "../../../../test/guard-database";
import { activeProviderDefinitions } from "./client-providers";
import { confirmProviderOperation } from "./operacao";
import { runProviderExecutor } from "./executor";
import {
  BOLTEN_PROVIDER_DEFINITION,
  createProviderRegistry,
  deriveProviderMode,
  getProviderDefinition,
  providerRegistry,
} from "./registry";
import { syncProviderOperation } from "./repository";
import { setEnabledProviderPlatformsForTest } from "./flag";

const TENANT = "leadforge";
const SPACE = "marketing";
const NOW = new Date("2026-10-26T15:00:00Z");
const created: string[] = [];

beforeAll(() => requireTestDatabaseUrl());

afterEach(async () => {
  setEnabledProviderPlatformsForTest(undefined);
  await prisma.providerOperation.deleteMany({
    where: { clientId: { in: created } },
  });
  await prisma.client.deleteMany({ where: { id: { in: created } } });
  created.length = 0;
});

describe("Bolten legado", () => {
  it("está no registry de produção como provider de fila própria, só manual", () => {
    const def = getProviderDefinition("bolten");
    expect(def).toBe(BOLTEN_PROVIDER_DEFINITION);
    expect(def?.legacyQueue?.env).toBe("BOLTEN_QUEUE");
    expect(deriveProviderMode(def!)).toBe("MANUAL");
    expect(providerRegistry.list().map((d) => d.key)).toContain("BOLTEN");
  });

  it("nenhuma trava o torna governado pelo framework", () => {
    for (const enabled of [["BOLTEN"], ["BOLTEN", "GOOGLE_ADS"]]) {
      const active = activeProviderDefinitions({
        registry: providerRegistry,
        enabled: new Set(enabled),
      });
      expect(active.map((d) => d.key)).not.toContain("BOLTEN");
    }
  });

  it("o repositório recusa gravar na fila genérica para o Bolten", async () => {
    const client = await prisma.client.create({
      data: {
        tenantId: TENANT,
        space: SPACE,
        companyName: `Bolten ${randomUUID()}`,
      },
    });
    created.push(client.id);
    await expect(
      prisma.$transaction((tx) =>
        syncProviderOperation(tx, {
          tenantId: TENANT,
          space: SPACE,
          clientId: client.id,
          platform: "BOLTEN",
          def: BOLTEN_PROVIDER_DEFINITION,
          dealId: null,
          lifecycleState: "SUSPENDED",
          wanted: true,
          now: NOW,
        }),
      ),
    ).rejects.toThrow(/fila própria/);
    expect(
      await prisma.providerOperation.count({ where: { platform: "BOLTEN" } }),
    ).toBe(0);
  });

  it("uma linha BOLTEN que aparecesse na fila genérica não é confirmada nem executada", async () => {
    const client = await prisma.client.create({
      data: {
        tenantId: TENANT,
        space: SPACE,
        companyName: `Bolten ${randomUUID()}`,
      },
    });
    created.push(client.id);
    const row = await prisma.providerOperation.create({
      data: {
        tenantId: TENANT,
        space: SPACE,
        clientId: client.id,
        platform: "BOLTEN",
        kind: "SUSPEND",
        executionMode: "MANUAL",
        sequence: 1,
        requestedAt: NOW,
        reason: "SUSPENDED",
        dedupKey: `k-${randomUUID()}`,
        externalRef: "proj-1",
      },
    });
    setEnabledProviderPlatformsForTest(["BOLTEN"]);
    await expect(
      confirmProviderOperation({
        tenantId: TENANT,
        space: SPACE,
        operationId: row.id,
        userId: "u1",
        note: null,
        now: NOW,
      }),
    ).rejects.toMatchObject({ status: 409 });

    const out = await runProviderExecutor({
      space: SPACE,
      clock: () => NOW,
      registry: createProviderRegistry([BOLTEN_PROVIDER_DEFINITION]),
      enabled: new Set(["BOLTEN"]),
    });
    expect(out.skipped).toBe("disabled");
    expect(
      (
        await prisma.providerOperation.findUniqueOrThrow({
          where: { id: row.id },
        })
      ).status,
    ).toBe("PENDING");
  });
});
