/**
 * Gancho do Provider Framework no ciclo de vida (PR 5A.5) com o
 * `reconcileDealLifecycle` REAL: pagamento → ACTIVE → ativação do 4E
 * (entitlement) → planner. O provider é efeito colateral: nenhuma falha dele
 * pode alterar Invoice, estado do ciclo, e-mail nem entitlement. Sem rede;
 * SMTP sempre mockado.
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
vi.mock("@backend/lib/provedores/repository", async (importOriginal) => {
  const real =
    await importOriginal<typeof import("@backend/lib/provedores/repository")>();
  return { ...real, syncProviderOperation: vi.fn(real.syncProviderOperation) };
});
vi.mock("@backend/lib/email/sender", async (importOriginal) => {
  const real =
    await importOriginal<typeof import("@backend/lib/email/sender")>();
  return {
    ...real,
    sendEmail: vi.fn().mockResolvedValue({ success: true, messageId: "m" }),
  };
});

import { prisma } from "@backend/lib/prisma";
import { requireTestDatabaseUrl } from "../../../../test/guard-database";
import { setBoltenProjectActionsEnabledForTest } from "@backend/lib/bolten-acoes/flag";
import { findUniqueActiveStageBySlug } from "@backend/lib/crm/pipelines/repository";
import {
  reconcileDealLifecycle,
  resolveLifecyclePipeline,
  runCustomerLifecycleCycle,
  type LifecycleContext,
} from "@backend/lib/ciclo-vida/repository";
import { LIFECYCLE_PIPELINE_STAGES } from "@backend/lib/ciclo-vida/types";
import { setEnabledProviderPlatformsForTest } from "./flag";
import { setProviderRegistryForTest } from "./registry";
import { syncProviderOperation } from "./repository";
import { FIXTURE_PLATFORM, makeFixtureProviders } from "./testing/fakes";

vi.setConfig({ testTimeout: 30_000, hookTimeout: 30_000 });

const TENANT = "leadforge";
const SPACE = "marketing" as const;
const TZ = "America/Sao_Paulo";
const DAY = 86_400_000;
const TRIAL_END = new Date("2026-10-20T16:00:00Z");
const noon = (day: string) => new Date(`${day}T15:00:00Z`);
const IN_TRIAL = noon("2026-10-18");
/** Logo depois do fim do teste: nasce a 1ª cobrança, que vence em 23/10. */
const T0 = new Date("2026-10-20T17:00:00Z");
const PAID_AT = noon("2026-10-22");
const SUSPENDED_AT = noon("2026-10-26");

const fixtures = makeFixtureProviders();
const Y = FIXTURE_PLATFORM.Y_API as IntegrationPlatform;
const X = FIXTURE_PLATFORM.X_MANUAL as IntegrationPlatform;

const created = {
  clientIds: [] as string[],
  dealIds: [] as string[],
  addonIds: [] as string[],
  packageIds: [] as string[],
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

beforeEach(() => {
  setProviderRegistryForTest(fixtures.registry);
  setEnabledProviderPlatformsForTest([Y, X]);
});

afterEach(async () => {
  setProviderRegistryForTest(undefined);
  setEnabledProviderPlatformsForTest(undefined);
  setBoltenProjectActionsEnabledForTest(undefined);
  const real = vi.mocked(syncProviderOperation).getMockImplementation();
  vi.mocked(syncProviderOperation).mockReset();
  if (real) vi.mocked(syncProviderOperation).mockImplementation(real);
  const { clientIds, dealIds, addonIds, packageIds } = created;
  const invoiceIds = (
    await prisma.invoice.findMany({
      where: { clientId: { in: clientIds } },
      select: { id: true },
    })
  ).map((inv) => inv.id);
  await prisma.providerOperation.deleteMany({
    where: { clientId: { in: clientIds } },
  });
  await prisma.boltenProjectAction.deleteMany({
    where: { clientId: { in: clientIds } },
  });
  await prisma.emailDeliveryQueue.deleteMany({
    where: { clientId: { in: clientIds } },
  });
  await prisma.commercialFlowEvent.deleteMany({
    where: {
      OR: [{ dealId: { in: dealIds } }, { invoiceId: { in: invoiceIds } }],
    },
  });
  await prisma.clientFeatureEntitlement.deleteMany({
    where: { clientId: { in: clientIds } },
  });
  await prisma.contractedService.deleteMany({
    where: { clientId: { in: clientIds } },
  });
  await prisma.clientIntegration.deleteMany({
    where: { clientId: { in: clientIds } },
  });
  await prisma.invoice.deleteMany({ where: { id: { in: invoiceIds } } });
  await prisma.deal.deleteMany({ where: { id: { in: dealIds } } });
  await prisma.sitePackage.deleteMany({ where: { id: { in: packageIds } } });
  await prisma.client.deleteMany({ where: { id: { in: clientIds } } });
  await prisma.externalAddon.deleteMany({ where: { id: { in: addonIds } } });
  for (const list of Object.values(created)) list.length = 0;
});

async function context(now: Date): Promise<LifecycleContext> {
  const pipeline = await resolveLifecyclePipeline(SPACE);
  if (!pipeline) throw new Error("pipeline do ciclo ausente no banco de teste");
  return { tenantId: TENANT, space: SPACE, now, timeZone: TZ, pipeline };
}
const reconcile = async (dealId: string, now: Date) =>
  reconcileDealLifecycle(dealId, await context(now));

/** Cliente + negócio em "Teste 7 dias" com o add-on do provider na compra. */
async function fixture(provider: IntegrationPlatform | null = Y) {
  const pipeline = await resolveLifecyclePipeline(SPACE);
  const suffix = randomUUID();
  const u = suffix.slice(0, 8);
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
  const sitePackage = await prisma.sitePackage.create({
    data: {
      tenantId: TENANT,
      space: SPACE,
      category: "WHATSAPP_IA",
      name: `Pacote ${u}`,
      slug: `pacote-${u}`,
      ctaLabel: "Testar",
      ctaType: "TRIAL",
    },
  });
  created.packageIds.push(sitePackage.id);
  const client = await prisma.client.create({
    data: {
      tenantId: TENANT,
      space: SPACE,
      companyName: `Cliente Provider ${suffix}`,
      email: `prov-${suffix}@example.com`,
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
      sitePackageId: sitePackage.id,
      pipelineId: pipeline!.pipelineId,
      stageId: pipeline!.stageBySlug.get("teste_7_dias")!.id,
      stage: "NEGOTIATION",
      estimatedValue: 197,
      trialStartedAt: new Date(TRIAL_END.getTime() - 7 * DAY),
      trialEndsAt: TRIAL_END,
      metadata: {
        purchase: {
          version: 1,
          sitePackageId: sitePackage.id,
          packageName: sitePackage.name,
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
  return { client, deal, addon };
}

const ops = (clientId: string) =>
  prisma.providerOperation.findMany({
    where: { clientId },
    orderBy: { sequence: "asc" },
  });
const pendings = async (clientId: string) =>
  (await ops(clientId)).filter((o) => o.status === "PENDING");

/** O que a execução (API) ou a confirmação (manual) gravará: PENDING → APPLIED. */
async function apply(clientId: string, externalRef: string, appliedAt: Date) {
  const [op] = await pendings(clientId);
  expect(op).toBeTruthy();
  await prisma.providerOperation.update({
    where: { id: op.id },
    data: { status: "APPLIED", appliedAt, confirmedAt: appliedAt, externalRef },
  });
  if (op.kind === "PROVISION") {
    await prisma.clientIntegration.create({
      data: {
        tenantId: TENANT,
        space: SPACE,
        clientId,
        platform: op.platform,
        externalId: externalRef,
        status: "CONNECTED",
      },
    });
  }
}

const pay = async (clientId: string, dealId: string, now: Date) => {
  await prisma.invoice.updateMany({
    where: { clientId, status: "PENDING" },
    data: { status: "PAID", paidAt: now },
  });
  return reconcile(dealId, now);
};

describe("jornada: teste → pagamento → ACTIVE → suspensão → reativação → cancelamento", () => {
  it("cada estado do ciclo leva à operação certa no provider", async () => {
    const { client, deal } = await fixture(Y);

    // Teste grátis: o add-on da compra autoriza criar a conta.
    await reconcile(deal.id, IN_TRIAL);
    expect(
      (await pendings(client.id)).map((o) => [o.kind, o.executionMode]),
    ).toEqual([["PROVISION", "API"]]);
    await apply(client.id, "acct-1", IN_TRIAL);

    // Fim do teste: nasce a 1ª cobrança → AGUARDANDO PAGAMENTO. A conta segue ligada.
    const t0 = await reconcile(deal.id, T0);
    expect(t0.to).toBe("AWAITING_PAYMENT");
    expect(await pendings(client.id)).toHaveLength(0);

    // Pagamento → ACTIVE: nada a fazer no provider.
    const active = await pay(client.id, deal.id, PAID_AT);
    expect(active.to).toBe("ACTIVE");
    expect(await pendings(client.id)).toHaveLength(0);

    // Nova mensalidade vencida e não paga → SUSPENDED → SUSPEND.
    await prisma.invoice.create({
      data: {
        tenantId: TENANT,
        space: SPACE,
        clientId: client.id,
        type: "RECEIVABLE",
        description: "Mensalidade",
        amount: 197,
        dueDate: new Date("2026-10-23T00:00:00Z"),
        status: "PENDING",
      },
    });
    const suspended = await reconcile(deal.id, noon("2026-11-10"));
    expect(suspended.to).toBe("SUSPENDED");
    expect((await pendings(client.id)).map((o) => o.kind)).toEqual(["SUSPEND"]);
    await apply(client.id, "acct-1", noon("2026-11-10"));

    // Cliente regulariza → ACTIVE de novo → REACTIVATE.
    const back = await pay(client.id, deal.id, noon("2026-11-11"));
    expect(back.to).toBe("ACTIVE");
    expect((await pendings(client.id)).map((o) => o.kind)).toEqual([
      "REACTIVATE",
    ]);
    await apply(client.id, "acct-1", noon("2026-11-11"));

    // Cancelamento → CANCEL (o provider Y tem a capability).
    await prisma.client.update({
      where: { id: client.id },
      data: { status: "CANCELLED" },
    });
    const cancelled = await reconcile(deal.id, noon("2026-11-12"));
    expect(cancelled.to).toBe("CANCELLED");
    expect((await pendings(client.id)).map((o) => o.kind)).toEqual(["CANCEL"]);
  });
});

describe("ordem: ativação do 4E (entitlement) antes do planner", () => {
  it("ACTIVE paga cria o entitlement SITE_PACKAGE e a operação, sem tocar a fatura", async () => {
    const { client, deal } = await fixture(X);
    // Sem passar pelo teste: o direito vem do pagamento.
    await prisma.deal.update({
      where: { id: deal.id },
      data: {
        trialStartedAt: null,
        trialEndsAt: new Date(PAID_AT.getTime() - DAY),
      },
    });
    const paid = await prisma.invoice.create({
      data: {
        tenantId: TENANT,
        space: SPACE,
        clientId: client.id,
        type: "RECEIVABLE",
        description: "1ª mensalidade",
        amount: 197,
        dueDate: new Date("2026-10-23T00:00:00Z"),
        status: "PAID",
        paidAt: PAID_AT,
      },
    });
    const pipeline = await resolveLifecyclePipeline(SPACE);
    await prisma.deal.update({
      where: { id: deal.id },
      data: { stageId: pipeline!.stageBySlug.get("aguardando_pagamento")!.id },
    });

    const result = await reconcile(deal.id, PAID_AT);
    expect(result.to).toBe("ACTIVE");
    const ent = await prisma.clientFeatureEntitlement.findMany({
      where: { clientId: client.id },
    });
    expect(ent).toHaveLength(1);
    expect(ent[0]).toMatchObject({ sourceType: "SITE_PACKAGE", active: true });
    expect(
      (await pendings(client.id)).map((o) => [
        o.platform,
        o.kind,
        o.executionMode,
      ]),
    ).toEqual([[X, "PROVISION", "MANUAL"]]);
    const invoice = await prisma.invoice.findUnique({ where: { id: paid.id } });
    expect(invoice?.status).toBe("PAID");
  });
});

describe("falha do planner nunca afeta pagamento nem ciclo", () => {
  it("planner lança: ciclo conclui, fatura intacta, log técnico gravado, próxima rodada recupera", async () => {
    const { client, deal } = await fixture(Y);
    await reconcile(deal.id, IN_TRIAL);
    await apply(client.id, "acct-1", IN_TRIAL);
    await reconcile(deal.id, T0);

    const real = vi.mocked(syncProviderOperation).getMockImplementation()!;
    vi.mocked(syncProviderOperation).mockImplementation(async () => {
      throw new Error("planner indisponível");
    });
    const before = new Date();
    const paid = await pay(client.id, deal.id, PAID_AT);
    expect(paid.to).toBe("ACTIVE");
    expect(paid.transitioned).toBe(true);

    const invoices = await prisma.invoice.findMany({
      where: { clientId: client.id },
    });
    expect(invoices.every((i) => i.status === "PAID")).toBe(true);
    const stage = await prisma.deal.findUnique({
      where: { id: deal.id },
      select: { pipelineStage: { select: { slug: true } } },
    });
    expect(stage?.pipelineStage?.slug).toBe("ativo");
    const logs = await prisma.technicalLogEvent.findMany({
      where: { scope: "provedores", createdAt: { gte: before } },
    });
    expect(logs.length).toBeGreaterThanOrEqual(1);
    expect(JSON.stringify(logs)).not.toContain("example.com");

    // Recupera: o planner volta e converge a partir dos fatos.
    vi.mocked(syncProviderOperation).mockImplementation(real);
    await prisma.client.update({
      where: { id: client.id },
      data: { status: "CANCELLED" },
    });
    await reconcile(deal.id, noon("2026-11-12"));
    expect((await pendings(client.id)).map((o) => o.kind)).toEqual(["CANCEL"]);
  });
});

describe("duplicidade e concorrência", () => {
  it("webhook duplicado (mesmo pagamento reprocessado) não duplica a operação", async () => {
    const { client, deal } = await fixture(Y);
    await reconcile(deal.id, IN_TRIAL);
    await apply(client.id, "acct-1", IN_TRIAL);
    await reconcile(deal.id, T0);
    await pay(client.id, deal.id, PAID_AT);
    await prisma.invoice.create({
      data: {
        tenantId: TENANT,
        space: SPACE,
        clientId: client.id,
        type: "RECEIVABLE",
        description: "Mensalidade",
        amount: 197,
        dueDate: new Date("2026-10-23T00:00:00Z"),
        status: "PENDING",
      },
    });
    await reconcile(deal.id, noon("2026-11-10"));
    await reconcile(deal.id, noon("2026-11-10"));
    await reconcile(deal.id, noon("2026-11-10"));
    expect((await pendings(client.id)).map((o) => o.kind)).toEqual(["SUSPEND"]);
    expect(await ops(client.id)).toHaveLength(2);
  });

  it("duas reconciliações simultâneas (webhook + cron) gravam uma só operação", async () => {
    const { client, deal } = await fixture(Y);
    await Promise.all([
      reconcile(deal.id, IN_TRIAL),
      reconcile(deal.id, IN_TRIAL),
    ]);
    expect(await pendings(client.id)).toHaveLength(1);
    expect(await ops(client.id)).toHaveLength(1);
  });

  it("rodada do cron duas vezes seguidas é idempotente", async () => {
    const { client } = await fixture(Y);
    const now = IN_TRIAL;
    await runCustomerLifecycleCycle(SPACE, { now });
    await runCustomerLifecycleCycle(SPACE, { now });
    expect(await ops(client.id)).toHaveLength(1);
  });
});

describe("trava vazia e Bolten", () => {
  it("trava vazia: o ciclo roda igual e nada é gravado", async () => {
    setEnabledProviderPlatformsForTest([]);
    const { client, deal } = await fixture(Y);
    const r = await reconcile(deal.id, IN_TRIAL);
    expect(r.to).toBe("TRIAL");
    expect(await ops(client.id)).toHaveLength(0);
  });

  it("Bolten segue na fila legada: BoltenProjectAction nasce, ProviderOperation nunca", async () => {
    setBoltenProjectActionsEnabledForTest(true);
    setEnabledProviderPlatformsForTest(["BOLTEN", Y]);
    const { client, deal } = await fixture(null);
    await prisma.clientIntegration.create({
      data: {
        tenantId: TENANT,
        space: SPACE,
        clientId: client.id,
        platform: "BOLTEN",
        externalId: `proj-${randomUUID()}`,
        status: "CONNECTED",
      },
    });
    await reconcile(deal.id, T0);
    const r = await reconcile(deal.id, SUSPENDED_AT);
    expect(r.to).toBe("SUSPENDED");
    const bolten = await prisma.boltenProjectAction.findMany({
      where: { clientId: client.id },
    });
    expect(bolten.map((a) => [a.action, a.status])).toEqual([
      ["DEACTIVATE_PROJECT", "PENDING"],
    ]);
    expect(await ops(client.id)).toHaveLength(0);
  });
});
