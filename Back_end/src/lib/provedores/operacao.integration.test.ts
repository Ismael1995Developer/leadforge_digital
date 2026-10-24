/**
 * Operação manual do Provider Framework (PR 5A.6) contra o Postgres de teste:
 * listar, confirmar e resolver resultado incerto — com o planner e o ciclo de
 * vida reais por baixo. Sem rede; o provider nunca é chamado.
 */

import { randomUUID } from "crypto";
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import type { IntegrationPlatform } from "@prisma/client";
import { NextRequest } from "next/server";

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

import { prisma } from "@backend/lib/prisma";
import { ForbiddenError } from "@backend/lib/api";
import { requireAdmin } from "@backend/lib/auth-guard";
import { requireTestDatabaseUrl } from "../../../../test/guard-database";
import { GET as listRoute } from "@/app/api/painel/provedores/operacoes/route";
import { POST as confirmRoute } from "@/app/api/painel/provedores/operacoes/[id]/confirmar/route";
import { POST as resolveRoute } from "@/app/api/painel/provedores/operacoes/[id]/resolver/route";
import { findUniqueActiveStageBySlug } from "@backend/lib/crm/pipelines/repository";
import { resolveLifecyclePipeline } from "@backend/lib/ciclo-vida/repository";
import { LIFECYCLE_PIPELINE_STAGES } from "@backend/lib/ciclo-vida/types";
import { setEnabledProviderPlatformsForTest } from "./flag";
import {
  confirmProviderOperation,
  listProviderOperations,
  resolveProviderOperation,
} from "./operacao";
import { setProviderRegistryForTest } from "./registry";
import { syncProviderOperationsForClient } from "./sync";
import { FIXTURE_PLATFORM, makeFixtureProviders } from "./testing/fakes";
import {
  confirmProviderOperationSchema,
  resolveProviderOperationSchema,
} from "./validation";

vi.setConfig({ testTimeout: 30_000, hookTimeout: 30_000 });

const TENANT = "leadforge";
const SPACE = "marketing" as const;
const DAY = 86_400_000;
const TRIAL_END = new Date("2026-10-20T16:00:00Z");
const AT = {
  trial: new Date("2026-10-18T15:00:00Z"),
  active: new Date("2026-10-24T15:00:00Z"),
  suspended: new Date("2026-10-26T15:00:00Z"),
};

const f = makeFixtureProviders();
const X = FIXTURE_PLATFORM.X_MANUAL as IntegrationPlatform;
const Y = FIXTURE_PLATFORM.Y_API as IntegrationPlatform;

const created = {
  clientIds: [] as string[],
  dealIds: [] as string[],
  addonIds: [] as string[],
};
const USER = { id: "user-admin-1", name: "Admin Teste" };

beforeAll(async () => {
  requireTestDatabaseUrl();
  const trial = await findUniqueActiveStageBySlug(
    TENANT,
    SPACE,
    "teste_7_dias",
  );
  const pipelineId =
    trial?.pipelineId ??
    (
      await prisma.pipeline.create({
        data: {
          tenantId: TENANT,
          space: SPACE,
          name: "Aquisição Digital",
          isDefault: false,
          order: 99,
        },
      })
    ).id;
  for (const stage of LIFECYCLE_PIPELINE_STAGES) {
    const exists = await prisma.pipelineStage.findFirst({
      where: { pipelineId, slug: stage.slug },
    });
    if (!exists) {
      await prisma.pipelineStage.create({
        data: {
          pipelineId,
          name: stage.name,
          slug: stage.slug,
          category: stage.category,
          order: stage.order,
        },
      });
    }
  }
});

beforeEach(() => {
  setProviderRegistryForTest(f.registry);
  setEnabledProviderPlatformsForTest([X, Y]);
  vi.mocked(requireAdmin).mockResolvedValue(USER as never);
});

afterEach(async () => {
  vi.useRealTimers();
  setProviderRegistryForTest(undefined);
  setEnabledProviderPlatformsForTest(undefined);
  vi.mocked(requireAdmin).mockReset();
  const { clientIds, dealIds, addonIds } = created;
  const invoiceIds = (
    await prisma.invoice.findMany({
      where: { clientId: { in: clientIds } },
      select: { id: true },
    })
  ).map((inv) => inv.id);
  const opIds = (
    await prisma.providerOperation.findMany({
      where: { clientId: { in: clientIds } },
      select: { id: true },
    })
  ).map((o) => o.id);
  await prisma.userActivityEvent.deleteMany({
    where: { entity: "ProviderOperation", entityId: { in: opIds } },
  });
  await prisma.providerOperation.deleteMany({
    where: { clientId: { in: clientIds } },
  });
  await prisma.commercialFlowEvent.deleteMany({
    where: {
      OR: [{ dealId: { in: dealIds } }, { invoiceId: { in: invoiceIds } }],
    },
  });
  await prisma.clientIntegrationLinkEvent.deleteMany({
    where: { clientId: { in: clientIds } },
  });
  await prisma.clientFeatureEntitlement.deleteMany({
    where: { clientId: { in: clientIds } },
  });
  await prisma.clientIntegration.deleteMany({
    where: { clientId: { in: clientIds } },
  });
  await prisma.invoice.deleteMany({ where: { id: { in: invoiceIds } } });
  await prisma.deal.deleteMany({ where: { id: { in: dealIds } } });
  await prisma.client.deleteMany({ where: { id: { in: clientIds } } });
  await prisma.externalAddon.deleteMany({ where: { id: { in: addonIds } } });
  for (const list of Object.values(created)) list.length = 0;
});

async function fixture(provider: IntegrationPlatform | null = X) {
  const pipeline = await resolveLifecyclePipeline(SPACE);
  const u = randomUUID().slice(0, 8);
  const addon = provider
    ? await prisma.externalAddon.create({
        data: {
          tenantId: TENANT,
          space: SPACE,
          internalName: `Add-on ${u}`,
          commercialName: `Recurso ${u}`,
          slug: `addon-${u}`,
          provider,
          featureKey: `crm.teste_${u}`,
          costAmount: 10,
          costBillingMode: "PER_CLIENT_MONTHLY",
          targetMarginPercent: 30,
          suggestedPrice: 15,
        },
      })
    : null;
  if (addon) created.addonIds.push(addon.id);
  const suffix = randomUUID();
  const client = await prisma.client.create({
    data: {
      tenantId: TENANT,
      space: SPACE,
      companyName: `Cliente Op ${suffix}`,
      email: `op-${suffix}@example.com`,
      status: "LEAD",
    },
  });
  created.clientIds.push(client.id);
  const deal = await prisma.deal.create({
    data: {
      tenantId: TENANT,
      space: SPACE,
      title: `Teste ${suffix}`,
      clientId: client.id,
      pipelineId: pipeline!.pipelineId,
      stageId: pipeline!.stageBySlug.get("teste_7_dias")!.id,
      stage: "NEGOTIATION",
      estimatedValue: 197,
      trialStartedAt: new Date(TRIAL_END.getTime() - 7 * DAY),
      trialEndsAt: TRIAL_END,
      metadata: {
        purchase: {
          version: 1,
          price: 197,
          pricePeriod: "MONTHLY",
          addons: addon
            ? [
                {
                  externalAddonId: addon.id,
                  commercialName: "Recurso",
                  featureKey: addon.featureKey,
                  sourceType: "COMBO",
                  sourceId: "combo-1",
                  saleMode: "INCLUDED",
                  quantity: 1,
                  saleBillingPeriod: "MONTHLY",
                },
              ]
            : [],
        },
      },
    },
  });
  created.dealIds.push(deal.id);
  return { client, deal };
}

const invoice = (
  clientId: string,
  status: "PENDING" | "PAID",
  dueDay = "2026-10-23",
) =>
  prisma.invoice.create({
    data: {
      tenantId: TENANT,
      space: SPACE,
      clientId,
      type: "RECEIVABLE",
      description: "Mensalidade",
      amount: 197,
      dueDate: new Date(`${dueDay}T00:00:00Z`),
      status,
      ...(status === "PAID" ? { paidAt: AT.active } : {}),
    },
  });

const bind = (clientId: string, platform: IntegrationPlatform, ref: string) =>
  prisma.clientIntegration.create({
    data: {
      tenantId: TENANT,
      space: SPACE,
      clientId,
      platform,
      externalId: ref,
      status: "CONNECTED",
    },
  });

const planner = (clientId: string, now: Date) =>
  syncProviderOperationsForClient({
    tenantId: TENANT,
    space: SPACE,
    clientId,
    now,
    registry: f.registry,
    enabled: new Set([X, Y]),
  });

const ops = (clientId: string) =>
  prisma.providerOperation.findMany({
    where: { clientId },
    orderBy: { sequence: "asc" },
  });

const confirm = (
  operationId: string,
  over: Record<string, unknown> = {},
  now = AT.suspended,
) =>
  confirmProviderOperation({
    tenantId: TENANT,
    space: SPACE,
    operationId,
    userId: USER.id,
    actorName: USER.name,
    note: null,
    now,
    ...over,
  });

/** Cliente com conta X ligada, suspenso pelos fatos, com SUSPEND pendente. */
async function suspendedWithPending() {
  const { client, deal } = await fixture(X);
  await bind(client.id, X, "acct-1");
  await invoice(client.id, "PENDING");
  await planner(client.id, AT.suspended);
  const [op] = await ops(client.id);
  expect(op).toMatchObject({
    kind: "SUSPEND",
    status: "PENDING",
    executionMode: "MANUAL",
  });
  return { client, deal, op };
}

const events = (dealId: string, type: string) =>
  prisma.commercialFlowEvent.findMany({ where: { dealId, type } });
const links = (clientId: string) =>
  prisma.clientIntegrationLinkEvent.findMany({
    where: { clientId },
    orderBy: { occurredAt: "asc" },
  });

describe("confirmar operação manual", () => {
  it("SUSPEND: APPLIED com quem e quando, evento na trilha e auditoria SEM a observação", async () => {
    const { client, deal, op } = await suspendedWithPending();
    const appliedAt = new Date("2026-10-26T14:00:00Z");
    const res = await confirm(op.id, {
      appliedAt,
      note: "feito no painel segredo-da-nota",
    });
    expect(res.alreadyApplied).toBe(false);
    expect(res.operation).toMatchObject({
      status: "APPLIED",
      confirmedByName: null,
    });

    const [row] = await ops(client.id);
    expect(row).toMatchObject({
      status: "APPLIED",
      confirmedById: USER.id,
      note: "feito no painel segredo-da-nota",
    });
    expect(row.appliedAt).toEqual(appliedAt);
    expect(await events(deal.id, "provider.operation_applied")).toHaveLength(1);

    const audit = await prisma.userActivityEvent.findMany({
      where: { type: "PROVIDER_OPERATION_CONFIRMED", entityId: op.id },
    });
    expect(audit).toHaveLength(1);
    expect(JSON.stringify(audit[0])).not.toContain("segredo-da-nota");
    expect(JSON.stringify(audit[0])).not.toContain("acct-1");
  });

  it("confirmar duas vezes é idempotente: sem novo evento nem nova auditoria", async () => {
    const { deal, op } = await suspendedWithPending();
    await confirm(op.id);
    const again = await confirm(op.id);
    expect(again.alreadyApplied).toBe(true);
    expect(await events(deal.id, "provider.operation_applied")).toHaveLength(1);
    expect(
      await prisma.userActivityEvent.count({
        where: { type: "PROVIDER_OPERATION_CONFIRMED", entityId: op.id },
      }),
    ).toBe(1);
  });

  it("duas confirmações simultâneas aplicam uma só vez", async () => {
    const { deal, op } = await suspendedWithPending();
    const [a, b] = await Promise.all([confirm(op.id), confirm(op.id)]);
    expect([a.alreadyApplied, b.alreadyApplied].sort()).toEqual([false, true]);
    expect(await events(deal.id, "provider.operation_applied")).toHaveLength(1);
  });

  it("operação VELHA (cliente pagou): 409 e a sync a cancela — nunca vira APPLIED", async () => {
    const { client, op } = await suspendedWithPending();
    await prisma.invoice.updateMany({
      where: { clientId: client.id },
      data: { status: "PAID", paidAt: AT.suspended },
    });
    await expect(confirm(op.id)).rejects.toMatchObject({ status: 409 });
    const [row] = await ops(client.id);
    expect(row).toMatchObject({
      status: "CANCELLED",
      cancelReason: "SYSTEM_STALE",
    });
  });

  it("data futura, anterior a 2020 ou anterior à última operação da conta: 400", async () => {
    const { client, op } = await suspendedWithPending();
    await expect(
      confirm(op.id, {
        appliedAt: new Date(AT.suspended.getTime() + 3_600_000),
      }),
    ).rejects.toMatchObject({ status: 400 });
    await expect(
      confirm(op.id, { appliedAt: new Date("2019-12-31T00:00:00Z") }),
    ).rejects.toMatchObject({ status: 400 });
    await prisma.providerOperation.create({
      data: {
        tenantId: TENANT,
        space: SPACE,
        clientId: client.id,
        platform: X,
        externalRef: "acct-1",
        kind: "REACTIVATE",
        executionMode: "MANUAL",
        status: "APPLIED",
        sequence: 0,
        requestedAt: AT.trial,
        reason: "ACTIVE",
        dedupKey: `${X}:${client.id}:0`,
        appliedAt: new Date("2026-10-26T13:00:00Z"),
        confirmedAt: AT.suspended,
      },
    });
    await expect(
      confirm(op.id, { appliedAt: new Date("2026-10-26T12:00:00Z") }),
    ).rejects.toMatchObject({ status: 400 });
    expect((await ops(client.id)).find((o) => o.id === op.id)?.status).toBe(
      "PENDING",
    );
  });

  it("trava desligada: 409 (modo de prévia), nada gravado", async () => {
    const { client, op } = await suspendedWithPending();
    setEnabledProviderPlatformsForTest([]);
    await expect(confirm(op.id)).rejects.toMatchObject({ status: 409 });
    expect((await ops(client.id))[0].status).toBe("PENDING");
  });

  it("operação API não escalada não é confirmável à mão; escalada é", async () => {
    const { client } = await fixture(Y);
    await planner(client.id, AT.trial);
    const [op] = await ops(client.id);
    expect(op).toMatchObject({ kind: "PROVISION", executionMode: "API" });
    await expect(
      confirm(op.id, { externalRef: "acct-y1" }, AT.trial),
    ).rejects.toMatchObject({ status: 409 });
    await prisma.providerOperation.update({
      where: { id: op.id },
      data: { escalatedAt: AT.trial },
    });
    await confirm(op.id, { externalRef: "acct-y1" }, AT.trial);
    expect((await ops(client.id))[0]).toMatchObject({
      status: "APPLIED",
      externalRef: "acct-y1",
    });
  });

  it("não confirma operação em execução (lease) nem com resultado incerto", async () => {
    const { client, op } = await suspendedWithPending();
    await prisma.providerOperation.update({
      where: { id: op.id },
      data: { leaseUntil: new Date(AT.suspended.getTime() + 60_000) },
    });
    await expect(confirm(op.id)).rejects.toMatchObject({ status: 409 });
    await prisma.providerOperation.update({
      where: { id: op.id },
      data: { leaseUntil: null, outcomeUnknown: true },
    });
    await expect(confirm(op.id)).rejects.toMatchObject({ status: 409 });
    expect((await ops(client.id))[0].status).toBe("PENDING");
  });
});

describe("PROVISION manual: conta + vínculo + histórico na mesma transação", () => {
  async function provisionPending(provider = X) {
    const { client, deal } = await fixture(provider);
    await planner(client.id, AT.trial);
    const [op] = await ops(client.id);
    expect(op).toMatchObject({
      kind: "PROVISION",
      status: "PENDING",
      externalRef: null,
    });
    return { client, deal, op };
  }

  it("cria o ClientIntegration e o LINKED; reconfirmar não duplica nada", async () => {
    const { client, deal, op } = await provisionPending();
    await confirm(op.id, { externalRef: "conta-x-001" }, AT.trial);
    const integration = await prisma.clientIntegration.findFirstOrThrow({
      where: { clientId: client.id, platform: X },
    });
    expect(integration).toMatchObject({
      externalId: "conta-x-001",
      status: "CONNECTED",
      deletedAt: null,
      tenantId: TENANT,
      space: SPACE,
    });
    expect((await links(client.id)).map((l) => [l.kind, l.externalId])).toEqual(
      [["LINKED", "conta-x-001"]],
    );
    expect((await ops(client.id))[0]).toMatchObject({
      status: "APPLIED",
      externalRef: "conta-x-001",
      integrationId: integration.id,
    });

    await confirm(op.id, { externalRef: "conta-x-001" }, AT.trial);
    expect(await links(client.id)).toHaveLength(1);
    expect(
      await prisma.clientIntegration.count({
        where: { clientId: client.id, platform: X },
      }),
    ).toBe(1);
    expect(await events(deal.id, "provider.operation_applied")).toHaveLength(1);
  });

  it("sem id, com formato inválido ou fora do pattern do registry: 400 e nada é vinculado", async () => {
    const { client, op } = await provisionPending();
    for (const externalRef of [
      undefined,
      "a",
      "tem espaço",
      "../etc",
      "x@y.com",
      "a/b",
      "ok?x=1",
    ]) {
      await expect(
        confirm(op.id, { externalRef }, AT.trial),
      ).rejects.toMatchObject({ status: 400 });
    }
    expect(
      await prisma.clientIntegration.count({ where: { clientId: client.id } }),
    ).toBe(0);
    expect(await links(client.id)).toHaveLength(0);
    expect((await ops(client.id))[0].status).toBe("PENDING");
  });

  it("id já vinculado a OUTRO cliente: 409 (unicidade)", async () => {
    const other = await fixture(null);
    await bind(other.client.id, X, "conta-dup");
    const { client, op } = await provisionPending();
    await expect(
      confirm(op.id, { externalRef: "conta-dup" }, AT.trial),
    ).rejects.toMatchObject({ status: 409 });
    expect(
      await prisma.clientIntegration.count({ where: { clientId: client.id } }),
    ).toBe(0);
  });

  it("duas confirmações simultâneas da MESMA conta para clientes diferentes: só uma vence", async () => {
    const a = await provisionPending();
    const b = await provisionPending();
    const results = await Promise.allSettled([
      confirm(a.op.id, { externalRef: "conta-corrida" }, AT.trial),
      confirm(b.op.id, { externalRef: "conta-corrida" }, AT.trial),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(
      await prisma.clientIntegration.count({
        where: { platform: X, externalId: "conta-corrida", deletedAt: null },
      }),
    ).toBe(1);
  });

  it("revive o vínculo removido em vez de duplicar", async () => {
    const { client, op } = await provisionPending();
    await prisma.clientIntegration.create({
      data: {
        tenantId: TENANT,
        space: SPACE,
        clientId: client.id,
        platform: X,
        externalId: "antiga",
        status: "DISABLED",
        deletedAt: new Date("2026-09-01T00:00:00Z"),
      },
    });
    await confirm(op.id, { externalRef: "conta-nova" }, AT.trial);
    const rows = await prisma.clientIntegration.findMany({
      where: { clientId: client.id, platform: X },
    });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      externalId: "conta-nova",
      status: "CONNECTED",
      deletedAt: null,
    });
  });

  it("reprovisionar depois de CANCEL com conta diferente fecha a antiga (UNLINKED) e abre a nova", async () => {
    const { client } = await fixture(X);
    await bind(client.id, X, "conta-velha");
    await prisma.providerOperation.create({
      data: {
        tenantId: TENANT,
        space: SPACE,
        clientId: client.id,
        platform: X,
        externalRef: "conta-velha",
        kind: "CANCEL",
        executionMode: "MANUAL",
        status: "APPLIED",
        sequence: 1,
        requestedAt: AT.trial,
        reason: "CANCELLED",
        dedupKey: `${X}:${client.id}:1`,
        appliedAt: AT.trial,
        confirmedAt: AT.trial,
      },
    });
    await planner(client.id, AT.trial);
    const pending = (await ops(client.id)).find((o) => o.status === "PENDING")!;
    expect(pending).toMatchObject({ kind: "PROVISION", externalRef: null });
    await confirm(pending.id, { externalRef: "conta-nova" }, AT.trial);
    expect((await links(client.id)).map((l) => [l.kind, l.externalId])).toEqual(
      [
        ["UNLINKED", "conta-velha"],
        ["LINKED", "conta-nova"],
      ],
    );
    expect(
      (
        await prisma.clientIntegration.findFirstOrThrow({
          where: { clientId: client.id, platform: X },
        })
      ).externalId,
    ).toBe("conta-nova");
    // E a sync seguinte NÃO cria nem cancela nada (sem vai-e-volta).
    const again = await planner(client.id, AT.trial);
    expect(again.providers[0]?.outcome).toMatchObject({
      created: null,
      cancelled: null,
    });
  });

  it("externalRef fora de PROVISION é recusado", async () => {
    const { op } = await suspendedWithPending();
    await expect(
      confirm(op.id, { externalRef: "conta-qualquer" }),
    ).rejects.toMatchObject({ status: 400 });
  });
});

describe("resolver resultado incerto", () => {
  const resolve = (
    operationId: string,
    over: Record<string, unknown> = {},
    now = AT.suspended,
  ) =>
    resolveProviderOperation({
      tenantId: TENANT,
      space: SPACE,
      operationId,
      userId: USER.id,
      actorName: USER.name,
      note: null,
      resolution: "APPLIED",
      now,
      ...over,
    });

  it("só vale para operação com resultado incerto", async () => {
    const { op } = await suspendedWithPending();
    await expect(resolve(op.id)).rejects.toMatchObject({ status: 409 });
  });

  it("NOT_APPLIED: limpa a incerteza e devolve a operação ao executor", async () => {
    const { client } = await fixture(Y);
    await bind(client.id, Y, "acct-y");
    await invoice(client.id, "PENDING");
    await planner(client.id, AT.suspended);
    const [op] = await ops(client.id);
    await prisma.providerOperation.update({
      where: { id: op.id },
      data: {
        outcomeUnknown: true,
        leaseUntil: new Date(AT.suspended.getTime() - 1000),
        lastErrorCode: "OUTCOME_UNKNOWN",
      },
    });
    const res = await resolve(op.id, { resolution: "NOT_APPLIED" });
    expect(res.operation).toMatchObject({
      status: "PENDING",
      outcomeUnknown: false,
    });
    const [row] = await ops(client.id);
    expect(row).toMatchObject({
      outcomeUnknown: false,
      leaseUntil: null,
      lastErrorCode: null,
    });
    expect(row.nextAttemptAt).toEqual(AT.suspended);
    expect(
      await prisma.userActivityEvent.count({
        where: { type: "PROVIDER_OPERATION_RESOLVED", entityId: op.id },
      }),
    ).toBe(1);
  });

  it("APPLIED: registra o fato e converge a fila (abre a operação que o ciclo exige agora)", async () => {
    const { client } = await fixture(Y);
    await bind(client.id, Y, "acct-y");
    await invoice(client.id, "PENDING");
    await planner(client.id, AT.suspended);
    const [op] = await ops(client.id);
    expect(op.kind).toBe("SUSPEND");
    await prisma.providerOperation.update({
      where: { id: op.id },
      data: { outcomeUnknown: true, lastErrorCode: "OUTCOME_UNKNOWN" },
    });
    // Enquanto a dúvida existia, o cliente pagou: o fato (SUSPEND aplicado) vale e o ciclo pede REACTIVATE.
    await prisma.invoice.updateMany({
      where: { clientId: client.id },
      data: { status: "PAID", paidAt: AT.suspended },
    });
    await resolve(op.id, { resolution: "APPLIED" });
    expect((await ops(client.id)).map((o) => [o.kind, o.status])).toEqual([
      ["SUSPEND", "APPLIED"],
      ["REACTIVATE", "PENDING"],
    ]);
  });

  it("APPLIED num PROVISION incerto exige o id da conta e cria o vínculo", async () => {
    const { client } = await fixture(Y);
    await planner(client.id, AT.trial);
    const [op] = await ops(client.id);
    await prisma.providerOperation.update({
      where: { id: op.id },
      data: { outcomeUnknown: true },
    });
    await expect(
      resolve(op.id, { resolution: "APPLIED" }, AT.trial),
    ).rejects.toMatchObject({ status: 400 });
    await resolve(
      op.id,
      { resolution: "APPLIED", externalRef: "acct-y-9" },
      AT.trial,
    );
    expect(
      (
        await prisma.clientIntegration.findFirstOrThrow({
          where: { clientId: client.id, platform: Y },
        })
      ).externalId,
    ).toBe("acct-y-9");
    expect(await links(client.id)).toHaveLength(1);
  });

  it("NOT_APPLIED com externalRef é recusado", async () => {
    const { client } = await fixture(Y);
    await planner(client.id, AT.trial);
    const [op] = await ops(client.id);
    await prisma.providerOperation.update({
      where: { id: op.id },
      data: { outcomeUnknown: true },
    });
    await expect(
      resolve(
        op.id,
        { resolution: "NOT_APPLIED", externalRef: "acct-z" },
        AT.trial,
      ),
    ).rejects.toMatchObject({ status: 400 });
  });
});

describe("segurança: escopo, IDOR e mass assignment", () => {
  it("operação de OUTRO tenant ou espaço é 404 — e nada muda", async () => {
    const { client, op } = await suspendedWithPending();
    await expect(
      confirm(op.id, {}, AT.suspended).then(() =>
        confirmProviderOperation({
          tenantId: "outro-tenant",
          space: SPACE,
          operationId: op.id,
          userId: USER.id,
          note: null,
          now: AT.suspended,
        }),
      ),
    ).rejects.toMatchObject({ status: 404 });
    await expect(
      confirmProviderOperation({
        tenantId: TENANT,
        space: "solar",
        operationId: op.id,
        userId: USER.id,
        note: null,
        now: AT.suspended,
      }),
    ).rejects.toMatchObject({ status: 404 });
    await expect(
      resolveProviderOperation({
        tenantId: TENANT,
        space: "solar",
        operationId: op.id,
        userId: USER.id,
        note: null,
        resolution: "NOT_APPLIED",
        now: AT.suspended,
      }),
    ).rejects.toMatchObject({ status: 404 });
    expect((await ops(client.id))[0].status).toBe("APPLIED"); // só a 1ª confirmação (mesmo escopo) aplicou
  });

  it("a lista só mostra o escopo da sessão", async () => {
    const { op } = await suspendedWithPending();
    const mine = await listProviderOperations(
      { tenantId: TENANT, space: SPACE },
      { view: "pending", page: 1 },
    );
    expect(mine.items.some((i) => i.id === op.id)).toBe(true);
    const otherSpace = await listProviderOperations(
      { tenantId: TENANT, space: "solar" },
      { view: "pending", page: 1 },
    );
    expect(otherSpace.items.some((i) => i.id === op.id)).toBe(false);
    const otherTenant = await listProviderOperations(
      { tenantId: "outro-tenant", space: SPACE },
      { view: "pending", page: 1 },
    );
    expect(otherTenant.items.some((i) => i.id === op.id)).toBe(false);
  });

  it("o corpo é strict: status, tenant, space, kind, provider, clientId e campo extra são recusados", () => {
    for (const extra of [
      { status: "APPLIED" },
      { tenantId: "x" },
      { space: "solar" },
      { kind: "CANCEL" },
      { platform: "BOLTEN" },
      { clientId: "c" },
      { executionMode: "API" },
      { qualquer: 1 },
    ]) {
      expect(confirmProviderOperationSchema.safeParse(extra).success).toBe(
        false,
      );
      expect(
        resolveProviderOperationSchema.safeParse({
          resolution: "APPLIED",
          ...extra,
        }).success,
      ).toBe(false);
    }
    expect(
      resolveProviderOperationSchema.safeParse({ resolution: "CANCELLED" })
        .success,
    ).toBe(false);
    expect(
      resolveProviderOperationSchema.safeParse({ resolution: "PENDING" })
        .success,
    ).toBe(false);
  });

  const post = (body: unknown) =>
    new NextRequest("http://localhost/api", {
      method: "POST",
      body: JSON.stringify(body),
      headers: { "content-type": "application/json" },
    });

  it("rotas: não admin → 403; campo extra/status no corpo → 400; operação inexistente → 404", async () => {
    const { op } = await suspendedWithPending();
    const ctx = (id: string) => ({ params: Promise.resolve({ id }) });

    vi.mocked(requireAdmin).mockRejectedValue(new ForbiddenError());
    expect((await confirmRoute(post({}), ctx(op.id))).status).toBe(403);
    expect(
      (await resolveRoute(post({ resolution: "NOT_APPLIED" }), ctx(op.id)))
        .status,
    ).toBe(403);
    expect(
      (await listRoute(new NextRequest("http://localhost/api"))).status,
    ).toBe(403);

    vi.mocked(requireAdmin).mockResolvedValue(USER as never);
    expect(
      (await confirmRoute(post({ status: "APPLIED" }), ctx(op.id))).status,
    ).toBe(400);
    expect(
      (await confirmRoute(post({ tenantId: "outro" }), ctx(op.id))).status,
    ).toBe(400);
    expect(
      (
        await resolveRoute(
          post({ resolution: "APPLIED", status: "x" }),
          ctx(op.id),
        )
      ).status,
    ).toBe(400);
    expect((await confirmRoute(post({}), ctx("nao-existe"))).status).toBe(404);
    expect(
      (await listRoute(new NextRequest("http://localhost/api?view=xxx")))
        .status,
    ).toBe(400);
    expect(
      (
        await listRoute(
          new NextRequest("http://localhost/api?platform=NAO_EXISTE"),
        )
      ).status,
    ).toBe(400);
    expect(
      (
        await ops(
          (
            await prisma.providerOperation.findFirstOrThrow({
              where: { id: op.id },
            })
          ).clientId,
        )
      )[0].status,
    ).toBe("PENDING");
  });

  it("a observação é sanitizada na borda (tags e controles saem)", () => {
    const parsed = confirmProviderOperationSchema.parse({
      note: "  <b>feito</b> ok ",
    });
    expect(parsed.note).toBe("feito ok");
  });

  it("rota feliz: confirma e lista o histórico", async () => {
    const { op } = await suspendedWithPending();
    // A rota usa o relógio real; o cenário (suspenso) é de 26/10.
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(AT.suspended);
    const res = await confirmRoute(post({ note: "ok" }), {
      params: Promise.resolve({ id: op.id }),
    });
    expect(res.status).toBe(200);
    expect((await res.json()).operation.status).toBe("APPLIED");
    const hist = await listRoute(
      new NextRequest("http://localhost/api?view=history"),
    );
    expect(hist.status).toBe(200);
    expect(
      (await hist.json()).items.some((i: { id: string }) => i.id === op.id),
    ).toBe(true);
  });
});
