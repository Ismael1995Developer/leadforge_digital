/**
 * Fila genérica de operações em providers (PR 5A.3) contra o Postgres de
 * teste: invariantes dos índices parciais, dedupKey, locks, concorrência,
 * isolamento de tenant/espaço e a regra de que operação com lease ou
 * resultado incerto não é cancelada em silêncio. Sem chamada externa.
 */

import { randomUUID } from "crypto";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { IntegrationPlatform } from "@prisma/client";
import { prisma } from "@backend/lib/prisma";
import { requireTestDatabaseUrl } from "../../../../test/guard-database";
import {
  cancelPendingOperation,
  lockBoundAccount,
  planProviderOperation,
  syncProviderOperation,
  type ProviderScope,
} from "./repository";
import { FIXTURE_PLATFORM, makeFixtureProviders } from "./testing/fakes";
import type { CustomerLifecycleState } from "@backend/lib/ciclo-vida/types";

vi.setConfig({ testTimeout: 30_000, hookTimeout: 30_000 });

const TENANT = "leadforge";
const SPACE = "marketing";
const NOW = new Date("2026-10-20T15:00:00Z");

const fixtures = makeFixtureProviders();
const X = FIXTURE_PLATFORM.X_MANUAL as IntegrationPlatform;
const Y = FIXTURE_PLATFORM.Y_API as IntegrationPlatform;

const STARTED = new Date();
const created = { clientIds: [] as string[] };

beforeAll(() => {
  requireTestDatabaseUrl();
});

afterEach(async () => {
  const { clientIds } = created;
  await prisma.providerOperation.deleteMany({
    where: { clientId: { in: clientIds } },
  });
  await prisma.commercialFlowEvent.deleteMany({
    where: { type: { startsWith: "provider." }, createdAt: { gte: STARTED } },
  });
  await prisma.clientIntegration.deleteMany({
    where: { clientId: { in: clientIds } },
  });
  await prisma.client.deleteMany({ where: { id: { in: clientIds } } });
  created.clientIds = [];
});

async function newClient(over: { tenantId?: string; space?: string } = {}) {
  const suffix = randomUUID();
  const client = await prisma.client.create({
    data: {
      tenantId: over.tenantId ?? TENANT,
      space: over.space ?? SPACE,
      companyName: `Provider ${suffix}`,
      email: `provider-${suffix}@example.com`,
      status: "ACTIVE",
    },
  });
  created.clientIds.push(client.id);
  return client;
}

async function bind(
  clientId: string,
  platform: IntegrationPlatform,
  externalId: string,
  over: { tenantId?: string; space?: string } = {},
) {
  return prisma.clientIntegration.upsert({
    where: { clientId_platform: { clientId, platform } },
    create: {
      tenantId: over.tenantId ?? TENANT,
      space: over.space ?? SPACE,
      clientId,
      platform,
      externalId,
      status: "CONNECTED",
    },
    update: { externalId, deletedAt: null, status: "CONNECTED" },
  });
}

function sync(
  scope: ProviderScope,
  lifecycleState: CustomerLifecycleState | null,
  opts: { wanted?: boolean } = {},
) {
  const def = scope.platform === X ? fixtures.x : fixtures.y;
  return prisma.$transaction((tx) =>
    syncProviderOperation(tx, {
      ...scope,
      def,
      dealId: null,
      lifecycleState,
      wanted: opts.wanted ?? true,
      now: NOW,
    }),
  );
}

const scopeOf = (
  clientId: string,
  platform: IntegrationPlatform,
  over: { tenantId?: string; space?: string } = {},
): ProviderScope => ({
  tenantId: over.tenantId ?? TENANT,
  space: over.space ?? SPACE,
  clientId,
  platform,
});

const rows = (clientId: string) =>
  prisma.providerOperation.findMany({
    where: { clientId },
    orderBy: { sequence: "asc" },
  });

describe("syncProviderOperation — criação", () => {
  it("API sem conta e querido: PROVISION pendente, executável agora", async () => {
    const client = await newClient();
    const out = await sync(scopeOf(client.id, Y), "ACTIVE");
    expect(out).toMatchObject({
      created: "PROVISION",
      createdExecution: "API",
    });
    const [op] = await rows(client.id);
    expect(op).toMatchObject({
      kind: "PROVISION",
      executionMode: "API",
      status: "PENDING",
      sequence: 1,
      externalRef: null,
      reason: "ACTIVE",
      attempts: 0,
      outcomeUnknown: false,
      leaseUntil: null,
      dedupKey: `${Y}:${client.id}:1`,
    });
    expect(op.nextAttemptAt).toEqual(NOW);
  });

  it("MANUAL nasce sem horário de tentativa", async () => {
    const client = await newClient();
    await sync(scopeOf(client.id, X), "ACTIVE");
    const [op] = await rows(client.id);
    expect(op).toMatchObject({ kind: "PROVISION", executionMode: "MANUAL" });
    expect(op.nextAttemptAt).toBeNull();
  });

  it("não querido e sem conta: nada nasce", async () => {
    const client = await newClient();
    const out = await sync(scopeOf(client.id, Y), "ACTIVE", { wanted: false });
    expect(out.created).toBeNull();
    expect(await rows(client.id)).toHaveLength(0);
  });

  it("repetir a sync não duplica (idempotente)", async () => {
    const client = await newClient();
    await sync(scopeOf(client.id, Y), "ACTIVE");
    const second = await sync(scopeOf(client.id, Y), "ACTIVE");
    expect(second).toMatchObject({ created: null, cancelled: null });
    expect(await rows(client.id)).toHaveLength(1);
  });

  it("duas syncs simultâneas gravam uma só operação (lock do cliente)", async () => {
    const client = await newClient();
    const scope = scopeOf(client.id, Y);
    await Promise.all([sync(scope, "ACTIVE"), sync(scope, "ACTIVE")]);
    const all = await rows(client.id);
    expect(all).toHaveLength(1);
    expect(all[0].status).toBe("PENDING");
  });

  it("trilha: um evento por operação aberta, sem payload", async () => {
    const client = await newClient();
    await sync(scopeOf(client.id, X), "ACTIVE");
    const events = await prisma.commercialFlowEvent.findMany({
      where: { type: "provider.operation_requested", tenantId: TENANT },
      orderBy: { createdAt: "desc" },
      take: 1,
    });
    expect(events[0].message).toContain("Software X");
    expect(JSON.stringify(events[0].metadata)).not.toContain("email");
  });
});

describe("syncProviderOperation — convergência", () => {
  it("conta ligada e ciclo SUSPENDED: SUSPEND; depois ACTIVE cancela e não cria REACTIVATE", async () => {
    const client = await newClient();
    await bind(client.id, Y, "acct-1");
    await sync(scopeOf(client.id, Y), "SUSPENDED");
    expect((await rows(client.id))[0]).toMatchObject({
      kind: "SUSPEND",
      status: "PENDING",
      externalRef: "acct-1",
    });
    const out = await sync(scopeOf(client.id, Y), "ACTIVE");
    expect(out).toMatchObject({ cancelled: "SYSTEM_STALE", created: null });
    const all = await rows(client.id);
    expect(all).toHaveLength(1);
    expect(all[0]).toMatchObject({
      status: "CANCELLED",
      cancelReason: "SYSTEM_STALE",
    });
  });

  it("SUSPEND aplicado + ciclo ACTIVE: REACTIVATE pendente", async () => {
    const client = await newClient();
    await bind(client.id, Y, "acct-1");
    await prisma.providerOperation.create({
      data: {
        tenantId: TENANT,
        space: SPACE,
        clientId: client.id,
        platform: Y,
        externalRef: "acct-1",
        kind: "SUSPEND",
        executionMode: "API",
        status: "APPLIED",
        sequence: 1,
        requestedAt: NOW,
        reason: "SUSPENDED",
        dedupKey: `${Y}:${client.id}:1`,
        appliedAt: NOW,
        confirmedAt: NOW,
      },
    });
    const out = await sync(scopeOf(client.id, Y), "ACTIVE");
    expect(out.created).toBe("REACTIVATE");
    expect((await rows(client.id))[1]).toMatchObject({
      sequence: 2,
      kind: "REACTIVATE",
      status: "PENDING",
    });
  });

  it("vínculo removido cancela a pendência (LINK_REMOVED)", async () => {
    const client = await newClient();
    const integration = await bind(client.id, Y, "acct-1");
    await sync(scopeOf(client.id, Y), "SUSPENDED");
    await prisma.clientIntegration.update({
      where: { id: integration.id },
      data: { deletedAt: NOW },
    });
    const out = await sync(scopeOf(client.id, Y), "SUSPENDED");
    expect(out.cancelled).toBe("LINK_REMOVED");
  });

  it("conta trocada cancela a velha (BINDING_CHANGED) e abre a da nova", async () => {
    const client = await newClient();
    await bind(client.id, Y, "acct-1");
    await sync(scopeOf(client.id, Y), "SUSPENDED");
    await bind(client.id, Y, "acct-2");
    const out = await sync(scopeOf(client.id, Y), "SUSPENDED");
    expect(out).toMatchObject({
      cancelled: "BINDING_CHANGED",
      created: "SUSPEND",
    });
    const all = await rows(client.id);
    expect(all.map((r) => [r.externalRef, r.status])).toEqual([
      ["acct-1", "CANCELLED"],
      ["acct-2", "PENDING"],
    ]);
  });

  it("conta religada a OUTRO cliente: a pendência do dono antigo sai antes da nova", async () => {
    const a = await newClient();
    const b = await newClient();
    const integration = await bind(a.id, Y, "acct-shared");
    await sync(scopeOf(a.id, Y), "SUSPENDED");
    // A conta passa a ser do cliente B.
    await prisma.clientIntegration.update({
      where: { id: integration.id },
      data: { deletedAt: NOW },
    });
    await bind(b.id, Y, "acct-shared");
    const out = await sync(scopeOf(b.id, Y), "SUSPENDED");
    expect(out).toMatchObject({ foreignCancelled: 1, created: "SUSPEND" });
    expect((await rows(a.id))[0]).toMatchObject({
      status: "CANCELLED",
      cancelReason: "LINK_REMOVED",
    });
    expect((await rows(b.id))[0].status).toBe("PENDING");
  });

  it("CANCELLED sem a capability CANCEL usa o fallback SUSPEND", async () => {
    const client = await newClient();
    await bind(
      client.id,
      FIXTURE_PLATFORM.POSTIZ_LIKE as IntegrationPlatform,
      "g1",
    );
    const out = await prisma.$transaction((tx) =>
      syncProviderOperation(tx, {
        ...scopeOf(
          client.id,
          FIXTURE_PLATFORM.POSTIZ_LIKE as IntegrationPlatform,
        ),
        def: { ...fixtures.postizLike, capabilities: { SUSPEND: "API" } },
        dealId: null,
        lifecycleState: "CANCELLED",
        wanted: true,
        now: NOW,
      }),
    );
    // CANCELLED sem CANCEL cai no fallback SUSPEND, que existe.
    expect(out.created).toBe("SUSPEND");
  });
});

describe("invariantes do banco", () => {
  const base = (clientId: string, over: Record<string, unknown> = {}) => ({
    tenantId: TENANT,
    space: SPACE,
    clientId,
    platform: Y,
    kind: "SUSPEND" as const,
    executionMode: "API" as const,
    sequence: 1,
    requestedAt: NOW,
    reason: "SUSPENDED",
    dedupKey: `k-${randomUUID()}`,
    ...over,
  });

  it("no máximo uma PENDING por cliente + provider; outro provider convive", async () => {
    const client = await newClient();
    await prisma.providerOperation.create({ data: base(client.id) });
    await expect(
      prisma.providerOperation.create({
        data: base(client.id, { sequence: 2 }),
      }),
    ).rejects.toMatchObject({ code: "P2002" });
    await expect(
      prisma.providerOperation.create({
        data: base(client.id, { platform: X, sequence: 1 }),
      }),
    ).resolves.toBeTruthy();
  });

  it("depois de resolvida, a pendência libera a vaga", async () => {
    const client = await newClient();
    const first = await prisma.providerOperation.create({
      data: base(client.id),
    });
    await prisma.providerOperation.update({
      where: { id: first.id },
      data: { status: "APPLIED" },
    });
    await expect(
      prisma.providerOperation.create({
        data: base(client.id, { sequence: 2 }),
      }),
    ).resolves.toBeTruthy();
  });

  it("no máximo uma PENDING por CONTA (externalRef) no mesmo tenant+espaço+provider", async () => {
    const a = await newClient();
    const b = await newClient();
    await prisma.providerOperation.create({
      data: base(a.id, { externalRef: "acct-9" }),
    });
    await expect(
      prisma.providerOperation.create({
        data: base(b.id, { externalRef: "acct-9" }),
      }),
    ).rejects.toMatchObject({ code: "P2002" });
  });

  it("PROVISION (externalRef nulo) de clientes diferentes convivem", async () => {
    const a = await newClient();
    const b = await newClient();
    await prisma.providerOperation.create({
      data: base(a.id, { kind: "PROVISION" }),
    });
    await expect(
      prisma.providerOperation.create({
        data: base(b.id, { kind: "PROVISION" }),
      }),
    ).resolves.toBeTruthy();
  });

  it("mesma conta em outro espaço ou tenant não colide (isolamento)", async () => {
    const a = await newClient();
    const otherSpace = await newClient({ space: "solar" });
    const otherTenant = await newClient({
      tenantId: `t-${randomUUID().slice(0, 8)}`,
    });
    await prisma.providerOperation.create({
      data: base(a.id, { externalRef: "acct-iso" }),
    });
    await expect(
      prisma.providerOperation.create({
        data: base(otherSpace.id, { space: "solar", externalRef: "acct-iso" }),
      }),
    ).resolves.toBeTruthy();
    await expect(
      prisma.providerOperation.create({
        data: base(otherTenant.id, {
          tenantId: otherTenant.tenantId,
          externalRef: "acct-iso",
        }),
      }),
    ).resolves.toBeTruthy();
  });

  it("dedupKey é único por tenant", async () => {
    const a = await newClient();
    const b = await newClient();
    await prisma.providerOperation.create({
      data: base(a.id, { dedupKey: "dup", status: "CANCELLED" }),
    });
    await expect(
      prisma.providerOperation.create({
        data: base(b.id, { dedupKey: "dup", status: "CANCELLED" }),
      }),
    ).rejects.toMatchObject({ code: "P2002" });
  });
});

describe("cancelamento seguro", () => {
  async function pendingOp(extra: Record<string, unknown> = {}) {
    const client = await newClient();
    await bind(client.id, Y, `acct-${randomUUID().slice(0, 6)}`);
    const op = await prisma.providerOperation.create({
      data: {
        tenantId: TENANT,
        space: SPACE,
        clientId: client.id,
        platform: Y,
        kind: "SUSPEND",
        executionMode: "API",
        sequence: 1,
        requestedAt: NOW,
        reason: "SUSPENDED",
        dedupKey: `k-${randomUUID()}`,
        ...extra,
      },
    });
    return { client, op };
  }
  const cancel = (op: {
    id: string;
    dealId: string | null;
    kind: "SUSPEND";
    platform: IntegrationPlatform;
  }) =>
    prisma.$transaction((tx) =>
      cancelPendingOperation(tx, {
        tenantId: TENANT,
        space: SPACE,
        operation: op,
        reason: "SYSTEM_STALE",
        now: NOW,
      }),
    );

  it("pendência livre é cancelada", async () => {
    const { op } = await pendingOp();
    expect(
      await cancel({ id: op.id, dealId: null, kind: "SUSPEND", platform: Y }),
    ).toBe("cancelled");
  });

  it("com lease ativo NÃO é cancelada", async () => {
    const { op, client } = await pendingOp({
      leaseUntil: new Date(NOW.getTime() + 60_000),
    });
    expect(
      await cancel({ id: op.id, dealId: null, kind: "SUSPEND", platform: Y }),
    ).toBe("blocked");
    expect((await rows(client.id))[0].status).toBe("PENDING");
  });

  it("com resultado incerto NÃO é cancelada", async () => {
    const { op, client } = await pendingOp({ outcomeUnknown: true });
    expect(
      await cancel({ id: op.id, dealId: null, kind: "SUSPEND", platform: Y }),
    ).toBe("blocked");
    expect((await rows(client.id))[0].status).toBe("PENDING");
  });

  it("já resolvida por outra transação: 'gone', sem sobrescrever", async () => {
    const { op, client } = await pendingOp();
    await prisma.providerOperation.update({
      where: { id: op.id },
      data: { status: "APPLIED", appliedAt: NOW, confirmedAt: NOW },
    });
    expect(
      await cancel({ id: op.id, dealId: null, kind: "SUSPEND", platform: Y }),
    ).toBe("gone");
    expect((await rows(client.id))[0].status).toBe("APPLIED");
  });

  it("a sync não abre outra por cima de pendência em execução", async () => {
    const { client } = await pendingOp({
      leaseUntil: new Date(NOW.getTime() + 60_000),
    });
    const out = await sync(scopeOf(client.id, Y), "ACTIVE");
    expect(out).toMatchObject({
      blocked: true,
      created: null,
      cancelled: null,
    });
    const all = await rows(client.id);
    expect(all).toHaveLength(1);
    expect(all[0].status).toBe("PENDING");
  });
});

describe("leitura do vínculo", () => {
  it("só enxerga o vínculo do tenant e espaço do escopo", async () => {
    const client = await newClient();
    await bind(client.id, Y, "acct-1");
    expect(
      (
        await planProviderOperation(prisma, scopeOf(client.id, Y), {
          def: fixtures.y,
          lifecycleState: "ACTIVE",
          wanted: true,
        })
      ).binding?.externalRef,
    ).toBe("acct-1");
    expect(
      (
        await planProviderOperation(
          prisma,
          scopeOf(client.id, Y, { space: "solar" }),
          {
            def: fixtures.y,
            lifecycleState: "ACTIVE",
            wanted: true,
          },
        )
      ).binding,
    ).toBeNull();
    expect(
      (
        await planProviderOperation(
          prisma,
          scopeOf(client.id, Y, { tenantId: "outro" }),
          {
            def: fixtures.y,
            lifecycleState: "ACTIVE",
            wanted: true,
          },
        )
      ).binding,
    ).toBeNull();
  });

  it("lockBoundAccount devolve o vínculo relido sob o lock", async () => {
    const client = await newClient();
    await bind(client.id, Y, "acct-1");
    const binding = await prisma.$transaction((tx) =>
      lockBoundAccount(tx, scopeOf(client.id, Y)),
    );
    expect(binding?.externalRef).toBe("acct-1");
    const none = await prisma.$transaction((tx) =>
      lockBoundAccount(tx, scopeOf(client.id, X)),
    );
    expect(none).toBeNull();
  });

  it("o plano é só leitura: não grava nada", async () => {
    const client = await newClient();
    await planProviderOperation(prisma, scopeOf(client.id, Y), {
      def: fixtures.y,
      lifecycleState: "ACTIVE",
      wanted: true,
    });
    expect(await rows(client.id)).toHaveLength(0);
  });
});
