/**
 * Planner do Provider Framework (PR 5A.4) contra o Postgres de teste, com
 * negócios REAIS no ciclo de vida e providers de fixture (X manual, Y API,
 * Z híbrido). O estado do ciclo sai dos fatos (teste e faturas), nunca da
 * etapa do CRM. Sem rede, sem e-mail: o planner só lê e grava a fila.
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
// Ponto de falha simulado (implementação real por padrão).
vi.mock("./repository", async (importOriginal) => {
  const real = await importOriginal<typeof import("./repository")>();
  return { ...real, syncProviderOperation: vi.fn(real.syncProviderOperation) };
});

import { prisma } from "@backend/lib/prisma";
import { ForbiddenError } from "@backend/lib/api";
import { requireAdmin } from "@backend/lib/auth-guard";
import { requireTestDatabaseUrl } from "../../../../test/guard-database";
import { GET as previewRoute } from "@/app/api/painel/provedores/previsao/route";
import { findUniqueActiveStageBySlug } from "@backend/lib/crm/pipelines/repository";
import { resolveLifecyclePipeline } from "@backend/lib/ciclo-vida/repository";
import { LIFECYCLE_PIPELINE_STAGES } from "@backend/lib/ciclo-vida/types";
import { providerRegistry } from "./registry";
import { syncProviderOperation } from "./repository";
import { previewProviderRollout } from "./rollout";
import {
  cancelProviderOperationsOutsideLifecycle,
  syncProviderOperationsForClient,
} from "./sync";
import { FIXTURE_PLATFORM, makeFixtureProviders } from "./testing/fakes";
import {
  parseProviderOperationsFlag,
  setEnabledProviderPlatformsForTest,
} from "./flag";

vi.setConfig({ testTimeout: 30_000, hookTimeout: 30_000 });

const TENANT = "leadforge";
const SPACE = "marketing" as const;
const DAY = 86_400_000;
const TRIAL_END = new Date("2026-10-20T16:00:00Z");
const AT = {
  trial: new Date("2026-10-18T15:00:00Z"),
  awaiting: new Date("2026-10-21T15:00:00Z"),
  active: new Date("2026-10-24T15:00:00Z"),
  suspended: new Date("2026-10-26T15:00:00Z"),
};

const f = makeFixtureProviders();
const X = FIXTURE_PLATFORM.X_MANUAL as IntegrationPlatform;
const Y = FIXTURE_PLATFORM.Y_API as IntegrationPlatform;
const Z = FIXTURE_PLATFORM.Z_HYBRID as IntegrationPlatform;
const ALL = new Set<string>([X, Y, Z]);

const created = {
  clientIds: [] as string[],
  dealIds: [] as string[],
  addonIds: [] as string[],
};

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

afterEach(async () => {
  setEnabledProviderPlatformsForTest(undefined);
  vi.mocked(syncProviderOperation).mockClear();
  vi.mocked(requireAdmin).mockReset();
  const { clientIds, dealIds, addonIds } = created;
  const invoiceIds = (
    await prisma.invoice.findMany({
      where: { clientId: { in: clientIds } },
      select: { id: true },
    })
  ).map((inv) => inv.id);
  await prisma.providerOperation.deleteMany({
    where: { clientId: { in: clientIds } },
  });
  await prisma.commercialFlowEvent.deleteMany({
    where: {
      OR: [
        { dealId: { in: dealIds } },
        { invoiceId: { in: invoiceIds } },
        { type: { startsWith: "provider." }, tenantId: TENANT, dealId: null },
      ],
    },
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
  created.clientIds.length = 0;
  created.dealIds.length = 0;
  created.addonIds.length = 0;
});

async function addon(provider: string) {
  const u = randomUUID().slice(0, 8);
  const row = await prisma.externalAddon.create({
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
  });
  created.addonIds.push(row.id);
  return row;
}

function purchaseOf(addons: { id: string; featureKey: string }[]) {
  return {
    purchase: {
      version: 1,
      price: 197,
      pricePeriod: "MONTHLY",
      addons: addons.map((a) => ({
        externalAddonId: a.id,
        commercialName: "Recurso",
        featureKey: a.featureKey,
        sourceType: "COMBO",
        sourceId: "combo-1",
        saleMode: "INCLUDED",
        quantity: 1,
        saleBillingPeriod: "MONTHLY",
      })),
    },
  };
}

/** Cliente + negócio no ciclo (teste 7 dias) com os add-ons da compra. */
async function fixture(
  over: {
    providers?: string[];
    clientStatus?: "LEAD" | "ACTIVE" | "CANCELLED";
    tenantId?: string;
  } = {},
) {
  const pipeline = await resolveLifecyclePipeline(SPACE);
  const addons = [];
  for (const p of over.providers ?? []) addons.push(await addon(p));
  const suffix = randomUUID();
  const client = await prisma.client.create({
    data: {
      tenantId: over.tenantId ?? TENANT,
      space: SPACE,
      companyName: `Cliente Provider ${suffix}`,
      email: `prov-${suffix}@example.com`,
      status: over.clientStatus ?? "LEAD",
    },
  });
  created.clientIds.push(client.id);
  const deal = await prisma.deal.create({
    data: {
      tenantId: over.tenantId ?? TENANT,
      space: SPACE,
      title: `Teste ${suffix}`,
      clientId: client.id,
      pipelineId: pipeline!.pipelineId,
      stageId: pipeline!.stageBySlug.get("teste_7_dias")!.id,
      stage: "NEGOTIATION",
      estimatedValue: 197,
      trialStartedAt: new Date(TRIAL_END.getTime() - 7 * DAY),
      trialEndsAt: TRIAL_END,
      metadata: purchaseOf(addons),
    },
  });
  created.dealIds.push(deal.id);
  return { client, deal, addons };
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
      description: "Mensalidade de teste",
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

const sync = (clientId: string, now: Date, enabled = ALL) =>
  syncProviderOperationsForClient({
    tenantId: TENANT,
    space: SPACE,
    clientId,
    now,
    registry: f.registry,
    enabled,
  });

const ops = (clientId: string) =>
  prisma.providerOperation.findMany({
    where: { clientId },
    orderBy: [{ platform: "asc" }, { sequence: "asc" }],
  });

/** Ordem estável (o enum do Postgres ordena pela declaração, não pelo nome). */
const sorted = <T extends unknown[]>(rows: T[]) =>
  [...rows].sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
const summary = async (clientId: string) =>
  sorted(
    (await ops(clientId)).map((o) => [
      o.platform,
      o.kind,
      o.executionMode,
      o.status,
    ]),
  );

describe("trava PROVIDER_OPERATIONS_ENABLED", () => {
  it("só plataformas explícitas ligam; true, * e vazio não ligam nada", () => {
    expect([...parseProviderOperationsFlag("google_ads, META_ADS;x")]).toEqual([
      "GOOGLE_ADS",
      "META_ADS",
    ]);
    for (const raw of [undefined, null, "", "true", "*", "all", "1", "  "]) {
      expect(parseProviderOperationsFlag(raw).size).toBe(0);
    }
  });

  it("vazia: zero escrita e zero leitura de fatos", async () => {
    const { client } = await fixture({ providers: [Y] });
    const before = await prisma.commercialFlowEvent.count();
    const out = await sync(client.id, AT.trial, new Set());
    expect(out).toMatchObject({
      skipped: "disabled",
      providers: [],
      errors: 0,
    });
    expect(await ops(client.id)).toHaveLength(0);
    expect(await prisma.commercialFlowEvent.count()).toBe(before);
  });

  it("BOLTEN listado não gera nada (fila legada) — nem com o registry de produção", async () => {
    const { client } = await fixture({ providers: ["BOLTEN"] });
    await bind(client.id, "BOLTEN", "proj-1");
    const out = await syncProviderOperationsForClient({
      tenantId: TENANT,
      space: SPACE,
      clientId: client.id,
      now: AT.suspended,
      registry: providerRegistry,
      enabled: new Set(["BOLTEN"]),
    });
    expect(out.skipped).toBe("disabled");
    expect(await ops(client.id)).toHaveLength(0);
    expect(
      await prisma.providerOperation.count({ where: { platform: "BOLTEN" } }),
    ).toBe(0);
  });

  it("fora do recorte do ciclo (outro tenant) não faz nada", async () => {
    const { client } = await fixture({ providers: [Y] });
    const out = await syncProviderOperationsForClient({
      tenantId: "outro-tenant",
      space: SPACE,
      clientId: client.id,
      now: AT.trial,
      registry: f.registry,
      enabled: ALL,
    });
    expect(out.skipped).toBe("out_of_scope");
    expect(await ops(client.id)).toHaveLength(0);
  });
});

describe("providers queridos: teste via purchase.addons", () => {
  it("manual, API e híbrido: PROVISION no modo de cada um", async () => {
    const { client } = await fixture({ providers: [X, Y, Z] });
    const out = await sync(client.id, AT.trial);
    expect(out.errors).toBe(0);
    expect(await summary(client.id)).toEqual(
      sorted([
        [Z, "PROVISION", "API", "PENDING"],
        [X, "PROVISION", "MANUAL", "PENDING"],
        [Y, "PROVISION", "API", "PENDING"],
      ]),
    );
  });

  it("add-on de provider fora da lista ligada não é governado", async () => {
    const { client } = await fixture({ providers: [X, Y] });
    await sync(client.id, AT.trial, new Set([Y]));
    expect(await summary(client.id)).toEqual([
      [Y, "PROVISION", "API", "PENDING"],
    ]);
  });

  it("add-on de OUTRO tenant/espaço no snapshot nunca vale (o provider vem do catálogo do escopo)", async () => {
    const { client, deal } = await fixture();
    const foreign = await prisma.externalAddon.create({
      data: {
        tenantId: TENANT,
        space: "solar",
        internalName: "Alheio",
        commercialName: "Alheio",
        slug: `alheio-${randomUUID().slice(0, 8)}`,
        provider: Y,
        featureKey: `crm.alheio_${randomUUID().slice(0, 8)}`,
        costAmount: 1,
        costBillingMode: "PER_CLIENT_MONTHLY",
        targetMarginPercent: 30,
        suggestedPrice: 2,
      },
    });
    created.addonIds.push(foreign.id);
    await prisma.deal.update({
      where: { id: deal.id },
      data: { metadata: purchaseOf([foreign]) },
    });
    await sync(client.id, AT.trial);
    expect(await ops(client.id)).toHaveLength(0);
  });
});

describe("compra ainda não paga", () => {
  it("AWAITING_PAYMENT com add-on da compra: NÃO provisiona conta nova", async () => {
    const { client } = await fixture({ providers: [Y] });
    await invoice(client.id, "PENDING");
    await sync(client.id, AT.awaiting);
    expect(await ops(client.id)).toHaveLength(0);
  });

  it("AWAITING_PAYMENT com conta já existente: continua ligada (nada a fazer)", async () => {
    const { client } = await fixture({ providers: [Y] });
    await bind(client.id, Y, "acct-1");
    await invoice(client.id, "PENDING");
    await sync(client.id, AT.awaiting);
    expect(await ops(client.id)).toHaveLength(0);
  });

  it("pago: ACTIVE provisiona; sync repetido não duplica", async () => {
    const { client } = await fixture({ providers: [Y] });
    await invoice(client.id, "PAID");
    await sync(client.id, AT.active);
    const second = await sync(client.id, AT.active);
    expect(second.providers[0].outcome).toMatchObject({ created: null });
    expect(await summary(client.id)).toEqual([
      [Y, "PROVISION", "API", "PENDING"],
    ]);
  });
});

describe("direito por entitlement SITE_PACKAGE", () => {
  it("ACTIVE com entitlement ativo (sem add-on no snapshot): PROVISION", async () => {
    const { client } = await fixture();
    const a = await addon(X);
    await invoice(client.id, "PAID");
    await prisma.clientFeatureEntitlement.create({
      data: {
        tenantId: TENANT,
        space: SPACE,
        clientId: client.id,
        externalAddonId: a.id,
        featureKey: a.featureKey,
        sourceType: "SITE_PACKAGE",
        sourceId: "pkg-1",
        contractId: null,
        active: true,
      },
    });
    await sync(client.id, AT.active);
    expect(await summary(client.id)).toEqual([
      [X, "PROVISION", "MANUAL", "PENDING"],
    ]);
  });

  it("entitlement encerrado não autoriza conta nova", async () => {
    const { client } = await fixture();
    const a = await addon(X);
    await invoice(client.id, "PAID");
    await prisma.clientFeatureEntitlement.create({
      data: {
        tenantId: TENANT,
        space: SPACE,
        clientId: client.id,
        externalAddonId: a.id,
        featureKey: a.featureKey,
        sourceType: "SITE_PACKAGE",
        sourceId: "pkg-1",
        contractId: null,
        active: false,
        endedAt: AT.active,
      },
    });
    await sync(client.id, AT.active);
    expect(await ops(client.id)).toHaveLength(0);
  });
});

describe("vínculo existente e ciclo de vida", () => {
  it("conta ligada + ACTIVE: nada; SUSPENDED: SUSPEND; volta a pagar: cancela sem REACTIVATE", async () => {
    const { client } = await fixture();
    await bind(client.id, Y, "acct-1");
    const paid = await invoice(client.id, "PAID");
    await sync(client.id, AT.active);
    expect(await ops(client.id)).toHaveLength(0);

    await prisma.invoice.delete({ where: { id: paid.id } });
    await invoice(client.id, "PENDING", "2026-10-23");
    await sync(client.id, AT.suspended);
    expect(await summary(client.id)).toEqual([
      [Y, "SUSPEND", "API", "PENDING"],
    ]);

    await prisma.invoice.updateMany({
      where: { clientId: client.id },
      data: { status: "PAID", paidAt: AT.suspended },
    });
    await sync(client.id, AT.suspended);
    const all = await ops(client.id);
    expect(all.map((o) => [o.kind, o.status, o.cancelReason])).toEqual([
      ["SUSPEND", "CANCELLED", "SYSTEM_STALE"],
    ]);
  });

  it("SUSPEND aplicado + pagamento: REACTIVATE", async () => {
    const { client } = await fixture();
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
        requestedAt: AT.trial,
        reason: "SUSPENDED",
        dedupKey: `${Y}:${client.id}:1`,
        appliedAt: AT.trial,
        confirmedAt: AT.trial,
      },
    });
    await invoice(client.id, "PAID");
    await sync(client.id, AT.active);
    expect((await ops(client.id)).map((o) => [o.kind, o.status])).toEqual([
      ["SUSPEND", "APPLIED"],
      ["REACTIVATE", "PENDING"],
    ]);
  });

  it("CANCELLED: CANCEL quando o provider tem; senão fallback SUSPEND", async () => {
    const { client } = await fixture({ clientStatus: "CANCELLED" });
    await bind(client.id, Y, "acct-y");
    await bind(client.id, Z, "acct-z");
    await sync(client.id, AT.active);
    expect(await summary(client.id)).toEqual(
      sorted([
        [Y, "CANCEL", "API", "PENDING"],
        [Z, "SUSPEND", "MANUAL", "PENDING"],
      ]),
    );
  });

  it("capability ausente: nada nasce e a sync segue (cenário O)", async () => {
    const { client } = await fixture({ clientStatus: "CANCELLED" });
    await bind(client.id, Z, "acct-z");
    const semSuspend = {
      ...f.z,
      capabilities: { PROVISION: "API" as const },
      cancelFallback: "NONE" as const,
    };
    const out = await syncProviderOperationsForClient({
      tenantId: TENANT,
      space: SPACE,
      clientId: client.id,
      now: AT.active,
      registry: { list: () => [semSuspend], get: () => semSuspend },
      enabled: new Set([Z]),
    });
    expect(out.errors).toBe(0);
    expect(await ops(client.id)).toHaveLength(0);
  });
});

describe("independência e concorrência", () => {
  it("três providers: a falha de um não desfaz nem atrasa os outros", async () => {
    const { client } = await fixture({ providers: [X, Y, Z] });
    const real = vi.mocked(syncProviderOperation).getMockImplementation()!;
    vi.mocked(syncProviderOperation).mockImplementation(async (tx, input) => {
      if (input.platform === Z) throw new Error("falha simulada do planner");
      return real(tx, input);
    });
    try {
      const out = await sync(client.id, AT.trial);
      expect(out.errors).toBe(1);
      expect(out.providers.map((p) => p.platform).sort()).toEqual(
        [X, Y].sort(),
      );
      expect(await summary(client.id)).toEqual(
        sorted([
          [X, "PROVISION", "MANUAL", "PENDING"],
          [Y, "PROVISION", "API", "PENDING"],
        ]),
      );
    } finally {
      vi.mocked(syncProviderOperation).mockImplementation(real);
    }
    // A próxima rodada refaz a partir dos fatos.
    await sync(client.id, AT.trial);
    expect(await ops(client.id)).toHaveLength(3);
  });

  it("dois planners simultâneos gravam uma só operação por provider", async () => {
    const { client } = await fixture({ providers: [X, Y] });
    await Promise.all([sync(client.id, AT.trial), sync(client.id, AT.trial)]);
    expect(await ops(client.id)).toHaveLength(2);
  });

  it("isolamento: o planner de um cliente nunca toca operação de outro", async () => {
    const a = await fixture({ providers: [Y] });
    const b = await fixture({ providers: [Y] });
    await sync(a.client.id, AT.trial);
    expect(await ops(a.client.id)).toHaveLength(1);
    expect(await ops(b.client.id)).toHaveLength(0);
  });
});

describe("varredura de clientes fora do ciclo", () => {
  it("cancela pendência velha de quem saiu do ciclo; flag vazia não toca", async () => {
    const { client } = await fixture({ providers: [Y] });
    await sync(client.id, AT.trial);
    const cycleStartedAt = new Date(AT.trial.getTime() + 60_000);
    const none = await cancelProviderOperationsOutsideLifecycle({
      tenantId: TENANT,
      space: SPACE,
      evaluatedClientIds: [],
      cycleStartedAt,
      now: cycleStartedAt,
      registry: f.registry,
      enabled: new Set(),
    });
    expect(none).toBe(0);
    const done = await cancelProviderOperationsOutsideLifecycle({
      tenantId: TENANT,
      space: SPACE,
      evaluatedClientIds: [],
      cycleStartedAt,
      now: cycleStartedAt,
      registry: f.registry,
      enabled: ALL,
    });
    expect(done).toBeGreaterThanOrEqual(1);
    expect((await ops(client.id))[0]).toMatchObject({
      status: "CANCELLED",
      cancelReason: "SYSTEM_STALE",
    });
  });

  it("não cancela pendência em execução (lease)", async () => {
    const { client } = await fixture({ providers: [Y] });
    await sync(client.id, AT.trial);
    await prisma.providerOperation.updateMany({
      where: { clientId: client.id },
      data: { leaseUntil: new Date(AT.trial.getTime() + 600_000) },
    });
    const cycleStartedAt = new Date(AT.trial.getTime() + 60_000);
    await cancelProviderOperationsOutsideLifecycle({
      tenantId: TENANT,
      space: SPACE,
      evaluatedClientIds: [],
      cycleStartedAt,
      now: cycleStartedAt,
      registry: f.registry,
      enabled: ALL,
    });
    expect((await ops(client.id))[0].status).toBe("PENDING");
  });
});

describe("prévia admin — somente leitura", () => {
  async function counts() {
    const [operations, events, integrations, deals] = await Promise.all([
      prisma.providerOperation.count(),
      prisma.commercialFlowEvent.count(),
      prisma.clientIntegration.count(),
      prisma.deal.count(),
    ]);
    return { operations, events, integrations, deals };
  }

  it("mostra o que a sync faria, mesmo com a trava vazia, sem gravar nada", async () => {
    const { client } = await fixture({ providers: [X, Y] });
    await bind(client.id, Z, "acct-z");
    const before = await counts();
    const preview = await previewProviderRollout(
      { tenantId: TENANT, space: SPACE },
      { now: AT.trial, registry: f.registry, enabled: new Set() },
    );
    expect(await counts()).toEqual(before);
    expect(preview.lifecycleClients).toBeGreaterThanOrEqual(1);
    const y = preview.providers.find((p) => p.platform === Y)!;
    expect(y).toMatchObject({ enabled: false, mode: "API" });
    expect(y.wouldCreate.PROVISION).toBeGreaterThanOrEqual(1);
    const x = preview.providers.find((p) => p.platform === X)!;
    expect(
      x.items.some(
        (i) =>
          i.clientId === client.id &&
          i.create === "PROVISION" &&
          i.execution === "MANUAL",
      ),
    ).toBe(true);
    // Nenhum id de conta nem e-mail sai na prévia.
    const raw = JSON.stringify(preview);
    expect(raw).not.toContain("acct-z");
    expect(raw).not.toContain("@example.com");
    expect(await ops(client.id)).toHaveLength(0);
  });

  it("a rota exige admin e responde com a prévia do escopo da sessão", async () => {
    vi.mocked(requireAdmin).mockRejectedValue(new ForbiddenError());
    const denied = await previewRoute();
    expect(denied.status).toBe(403);

    vi.mocked(requireAdmin).mockResolvedValue({} as never);
    const before = await counts();
    const ok = await previewRoute();
    expect(ok.status).toBe(200);
    const body = await ok.json();
    expect(body.preview).toHaveProperty("providers");
    expect(await counts()).toEqual(before);
  });
});
