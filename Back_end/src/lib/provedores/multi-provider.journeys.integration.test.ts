/**
 * Validação multi-provider do Provider Framework (PR 5A.12), de PONTA A PONTA
 * sobre o checkout self-service REAL do 4E:
 *
 *   landing (lead) → checkout tokenizado → Deal → Invoice → Payment (webhook)
 *   → ACTIVE → entitlement SITE_PACKAGE → ProviderOperation → aplicação
 *   (executor por API / operador no manual).
 *
 * Providers são só FIXTURES de teste — Software X (100% manual), Y (100% API),
 * Z (híbrido) e um provider sem HTTP (Postiz-like). Nenhuma rota, nenhum `if`
 * e nenhuma regra desses softwares existe no checkout, no Financeiro ou no
 * ciclo de vida: o plano apenas inclui add-ons e o registry decide o resto.
 * O "Mercado Pago" é o `PaymentResult` entregue direto à baixa (o mesmo caminho
 * do webhook); nenhuma chamada externa real.
 *
 * Matriz A–O do plano (onde cada letra é provada):
 *  A manual → J1 · B API → J1 · C híbrido → J1 · D provision duplicado → J2 ·
 *  E suspend duplicado → J5 · F ACTIVE → J1 · G SUSPENDED → J5 · H CANCELLED →
 *  J6 · I falha do provider → J3 · J retry → J3 · K isolamento → J7 ·
 *  L multi-provider → J1/J3 · M webhook duplicado → J2 · N vínculo existente →
 *  J4 · O sem capability → J8.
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
vi.mock("@backend/lib/email/sender", async (importOriginal) => {
  const real =
    await importOriginal<typeof import("@backend/lib/email/sender")>();
  return { ...real, sendEmail: vi.fn().mockResolvedValue({ success: true }) };
});

import { prisma } from "@backend/lib/prisma";
import { requireTestDatabaseUrl } from "../../../../test/guard-database";
import { submitSitePackageLead } from "@backend/lib/sitePackages/leads";
import { setSelfServiceCheckoutEnabledForTest } from "@backend/lib/checkout/flag";
import { ensureCheckoutInvoice } from "@backend/lib/checkout/invoice";
import { signCheckoutSession } from "@backend/lib/checkout/session-token";
import { settleInvoiceFromApprovedPayment } from "@backend/lib/cobranca/repository";
import { mercadoPagoExternalReference } from "@backend/lib/pagamentos/mercadopago";
import {
  operationTimeZone,
  reconcileDealLifecycle,
  resolveLifecyclePipeline,
} from "@backend/lib/ciclo-vida/repository";
import { ProviderError } from "./errors";
import { runProviderExecutor } from "./executor";
import { setEnabledProviderPlatformsForTest } from "./flag";
import { confirmProviderOperation } from "./operacao";
import { setProviderRegistryForTest } from "./registry";
import { syncProviderOperationsForClient } from "./sync";
import { FIXTURE_PLATFORM, makeFixtureProviders } from "./testing/fakes";

vi.setConfig({ testTimeout: 60_000, hookTimeout: 30_000 });

const TENANT = "leadforge";
const SPACE = "marketing";
const DAY = 86_400_000;

const f = makeFixtureProviders();
const X = FIXTURE_PLATFORM.X_MANUAL as IntegrationPlatform;
const Y = FIXTURE_PLATFORM.Y_API as IntegrationPlatform;
const Z = FIXTURE_PLATFORM.Z_HYBRID as IntegrationPlatform;
const P = FIXTURE_PLATFORM.POSTIZ_LIKE as IntegrationPlatform;
const ALL = [X, Y, Z, P];

const made = {
  clients: new Set<string>(),
  pkgs: [] as string[],
  combos: [] as string[],
  addons: [] as string[],
};

beforeAll(() => {
  requireTestDatabaseUrl();
  process.env.AUTH_SECRET = process.env.AUTH_SECRET || "segredo-integracao";
});

beforeEach(() => {
  setProviderRegistryForTest(f.registry);
  setEnabledProviderPlatformsForTest(ALL);
  setSelfServiceCheckoutEnabledForTest(true);
  for (const h of [f.y_handle, f.z_handle, f.postizLike_handle]) {
    h.calls.length = 0;
    h.remote.clear();
    h.setConfigured(true);
    for (const m of [
      "provision",
      "suspend",
      "reactivate",
      "cancel",
      "readStatus",
    ] as const) {
      h.failAlways(m, null);
    }
  }
});

afterEach(async () => {
  setProviderRegistryForTest(undefined);
  setEnabledProviderPlatformsForTest(undefined);
  setSelfServiceCheckoutEnabledForTest(undefined);
  const clientIds = [...made.clients];
  made.clients.clear();
  if (clientIds.length) {
    const deals = await prisma.deal.findMany({
      where: { clientId: { in: clientIds } },
      select: { id: true },
    });
    const dealIds = deals.map((d) => d.id);
    await prisma.providerOperation.deleteMany({
      where: { clientId: { in: clientIds } },
    });
    await prisma.clientIntegrationLinkEvent.deleteMany({
      where: { clientId: { in: clientIds } },
    });
    await prisma.clientIntegration.deleteMany({
      where: { clientId: { in: clientIds } },
    });
    await prisma.clientFeatureEntitlement.deleteMany({
      where: { clientId: { in: clientIds } },
    });
    await prisma.payment.deleteMany({
      where: { externalId: { startsWith: "T5A12-" } },
    });
    await prisma.contractedService.deleteMany({
      where: { clientId: { in: clientIds } },
    });
    await prisma.commercialFlowEvent.deleteMany({
      where: { dealId: { in: dealIds } },
    });
    await prisma.emailDeliveryQueue.deleteMany({
      where: { clientId: { in: clientIds } },
    });
    await prisma.invoice.deleteMany({ where: { clientId: { in: clientIds } } });
    await prisma.deal.deleteMany({ where: { id: { in: dealIds } } });
    await prisma.client.deleteMany({ where: { id: { in: clientIds } } });
  }
  await prisma.sitePackage.deleteMany({ where: { id: { in: made.pkgs } } });
  await prisma.combo.deleteMany({ where: { id: { in: made.combos } } });
  await prisma.externalAddon.deleteMany({ where: { id: { in: made.addons } } });
  made.pkgs = [];
  made.combos = [];
  made.addons = [];
});

/** Plano que INCLUI os recursos de vários providers (combo → add-ons incluídos). */
async function plan(
  ctaType: "TRIAL" | "MERCADO_PAGO",
  providers: IntegrationPlatform[],
  price = 150,
) {
  const combo = await prisma.combo.create({
    data: {
      tenantId: TENANT,
      space: SPACE,
      name: `Combo 5A12 ${randomUUID()}`,
      status: "ACTIVE",
    },
  });
  made.combos.push(combo.id);
  for (const provider of providers) {
    const u = randomUUID().slice(0, 8);
    const addon = await prisma.externalAddon.create({
      data: {
        tenantId: TENANT,
        space: SPACE,
        internalName: `Recurso ${u}`,
        commercialName: `Recurso ${u}`,
        slug: `rec-${u}`,
        provider,
        featureKey: `neutro.recurso_${u}`,
        costAmount: 10,
        costBillingMode: "PER_CLIENT_MONTHLY",
        targetMarginPercent: 30,
        suggestedPrice: 15,
      },
    });
    made.addons.push(addon.id);
    await prisma.comboExternalAddon.create({
      data: {
        tenantId: TENANT,
        space: SPACE,
        comboId: combo.id,
        externalAddonId: addon.id,
        saleMode: "INCLUDED",
        quantity: 1,
      },
    });
  }
  const pkg = await prisma.sitePackage.create({
    data: {
      tenantId: TENANT,
      space: SPACE,
      category: "PACOTES_DIGITAIS",
      name: `Plano 5A12 ${randomUUID()}`,
      slug: `plano-5a12-${randomUUID()}`,
      ctaLabel: "Contratar",
      ctaType,
      trialDays: 7,
      priceOverride: price,
      useComboPrice: false,
      pricePeriod: "MONTHLY",
      active: true,
      comboId: combo.id,
    },
  });
  made.pkgs.push(pkg.id);
  return pkg;
}

async function landing(
  sitePackageId: string,
  email = `j-${randomUUID()}@example.test`,
) {
  const result = await submitSitePackageLead({
    sitePackageId,
    nome: `Cliente 5A12 ${randomUUID().slice(0, 8)}`,
    whatsapp: `5199${Math.floor(1000000 + Math.random() * 8999999)}`,
    email,
    personType: "PF" as const,
    cpfCnpj: "",
    utmSource: "facebook",
    utmMedium: "cpc",
    marketingConsent: false,
  });
  made.clients.add(result.clientId);
  expect(result.dealId).not.toBeNull();
  return { clientId: result.clientId, dealId: result.dealId as string };
}

async function approvedPayment(invoiceId: string, amount: number) {
  const externalId = `T5A12-${randomUUID()}`;
  const row = await prisma.payment.create({
    data: {
      tenantId: TENANT,
      space: SPACE,
      provider: "mercadopago",
      externalId,
      status: "approved",
      amount,
      currency: "BRL",
      method: "pix",
      reference: `invoice:${invoiceId}`,
    },
  });
  return {
    view: {
      id: row.id,
      tenantId: TENANT,
      space: SPACE,
      provider: "mercadopago",
      externalId,
      reference: `invoice:${invoiceId}`,
      status: "approved" as const,
      amount,
      currency: "BRL",
      method: "pix",
    },
    providerResult: {
      externalId,
      status: "approved" as const,
      method: "pix",
      amount,
      paidAmount: amount,
      currency: "BRL",
      reference: mercadoPagoExternalReference(`invoice:${invoiceId}`) ?? "",
    },
  };
}

/** Compra direta completa até o pagamento aprovado. */
async function buyDirect(providers: IntegrationPlatform[], price = 150) {
  const p = await plan("MERCADO_PAGO", providers, price);
  const { clientId, dealId } = await landing(p.id);
  const { invoiceId } = await ensureCheckoutInvoice(
    signCheckoutSession({ dealId, sitePackageId: p.id })!,
  );
  const pay = await approvedPayment(invoiceId, price);
  return { p, clientId, dealId, invoiceId, pay };
}

const settle = (pay: Awaited<ReturnType<typeof approvedPayment>>) =>
  settleInvoiceFromApprovedPayment(pay.view, pay.providerResult);

const slugOf = async (dealId: string) =>
  (
    await prisma.deal.findUniqueOrThrow({
      where: { id: dealId },
      include: { pipelineStage: true },
    })
  ).pipelineStage?.slug;

const ops = (clientId: string) =>
  prisma.providerOperation.findMany({
    where: { clientId },
    orderBy: [{ platform: "asc" }, { sequence: "asc" }],
  });
const byPlatform = async (clientId: string) =>
  Object.fromEntries((await ops(clientId)).map((o) => [o.platform, o]));
const bindings = (clientId: string) =>
  prisma.clientIntegration.findMany({ where: { clientId, deletedAt: null } });

/** Executor no instante `at` (o mesmo relógio injetado no ciclo de vida). */
const exec = (at?: Date) =>
  runProviderExecutor({
    space: SPACE,
    registry: f.registry,
    enabled: new Set(ALL),
    ...(at ? { clock: () => at } : {}),
  });
const planner = (clientId: string, now = new Date()) =>
  syncProviderOperationsForClient({
    tenantId: TENANT,
    space: SPACE,
    clientId,
    now,
    registry: f.registry,
    enabled: new Set(ALL),
  });

const confirm = (operationId: string, externalRef?: string) =>
  confirmProviderOperation({
    tenantId: TENANT,
    space: SPACE,
    operationId,
    userId: "admin-1",
    note: null,
    externalRef,
  });

/** Leva o negócio ao ciclo no futuro (relógio injetado, como o cron). */
async function reconcileAt(dealId: string, now: Date) {
  const pipeline = await resolveLifecyclePipeline(SPACE);
  return reconcileDealLifecycle(dealId, {
    tenantId: TENANT,
    space: SPACE,
    now,
    timeZone: await operationTimeZone(),
    pipeline: pipeline!,
  });
}

describe("J1) compra direta com 3 providers (manual + API + híbrido) → ACTIVE → aplicação", () => {
  it("o pagamento ativa; cada provider recebe a operação no SEU modo e as falhas de um não afetam os outros", async () => {
    const { clientId, dealId, invoiceId, pay } = await buyDirect([X, Y, Z]);

    // Antes do pagamento: nada no provider (compra não paga não cria conta).
    expect(await slugOf(dealId)).toBe("aguardando_pagamento");
    expect(await ops(clientId)).toHaveLength(0);

    expect(await settle(pay)).toBe(true);
    expect(await slugOf(dealId)).toBe("ativo");
    expect(
      (await prisma.invoice.findUniqueOrThrow({ where: { id: invoiceId } }))
        .status,
    ).toBe("PAID");
    const entitlements = await prisma.clientFeatureEntitlement.findMany({
      where: { clientId },
    });
    expect(entitlements).toHaveLength(3);
    expect(
      entitlements.every(
        (e) =>
          e.sourceType === "SITE_PACKAGE" && e.contractId === null && e.active,
      ),
    ).toBe(true);

    // Uma operação PROVISION por provider, cada uma no modo do registry.
    const created = await byPlatform(clientId);
    expect(created[X]).toMatchObject({
      kind: "PROVISION",
      executionMode: "MANUAL",
      status: "PENDING",
    });
    expect(created[Y]).toMatchObject({
      kind: "PROVISION",
      executionMode: "API",
      status: "PENDING",
    });
    expect(created[Z]).toMatchObject({
      kind: "PROVISION",
      executionMode: "API",
      status: "PENDING",
    });

    // Executor: as duas por API são aplicadas sozinhas; a manual espera o operador.
    const r = await exec();
    expect(r.applied).toBe(2);
    expect(f.y_handle.calls.map((c) => c.method)).toEqual(["provision"]);
    expect(f.z_handle.calls.map((c) => c.method)).toEqual(["provision"]);
    let now = await byPlatform(clientId);
    expect(now[Y]).toMatchObject({ status: "APPLIED", confirmedById: null });
    expect(now[Z]).toMatchObject({ status: "APPLIED", confirmedById: null });
    expect(now[X]).toMatchObject({ status: "PENDING" });
    expect((await bindings(clientId)).map((b) => b.platform).sort()).toEqual(
      [Y, Z].sort(),
    );

    // Operador (Software X sem API): cria a conta lá e informa o id.
    await confirm(now[X].id, "conta-x-0001");
    now = await byPlatform(clientId);
    expect(now[X]).toMatchObject({
      status: "APPLIED",
      externalRef: "conta-x-0001",
      confirmedById: "admin-1",
    });
    expect((await bindings(clientId)).map((b) => b.platform).sort()).toEqual(
      [X, Y, Z].sort(),
    );

    // Nada pendente; Invoice/ciclo/entitlements intactos.
    expect(
      (await ops(clientId)).filter((o) => o.status === "PENDING"),
    ).toHaveLength(0);
    expect(await slugOf(dealId)).toBe("ativo");
    expect(
      await prisma.clientFeatureEntitlement.count({
        where: { clientId, active: true },
      }),
    ).toBe(3);
  });

  it("o plano não carrega nome de provider: nenhuma rota/regra por fornecedor no checkout", async () => {
    const { p } = await buyDirect([X, Y]);
    const row = await prisma.sitePackage.findUniqueOrThrow({
      where: { id: p.id },
    });
    expect(JSON.stringify(row).toLowerCase()).not.toContain("google");
    expect(JSON.stringify(row).toLowerCase()).not.toContain("provider");
  });
});

describe("J2/M) pagamento duplicado e planner repetido (D, M)", () => {
  it("dois webhooks simultâneos + planner extra criam UMA operação por provider", async () => {
    const { clientId, pay } = await buyDirect([X, Y]);
    const results = await Promise.all([settle(pay), settle(pay)]);
    expect(results.every(Boolean)).toBe(true);
    await planner(clientId);
    await planner(clientId);
    expect(await ops(clientId)).toHaveLength(2);
    expect(
      (await ops(clientId)).every(
        (o) => o.kind === "PROVISION" && o.sequence === 1,
      ),
    ).toBe(true);
  });
});

describe("J3) provider B falha (I, J) enquanto A e C seguem (L)", () => {
  it("falha repetível do Y reagenda; o Z é aplicado; pagamento e ciclo não mudam", async () => {
    const { clientId, dealId, invoiceId, pay } = await buyDirect([Y, Z]);
    f.y_handle.failNext(
      "provision",
      new ProviderError({
        code: "RATE_LIMIT",
        retryable: true,
        retryAfterSeconds: 45,
      }),
    );
    expect(await settle(pay)).toBe(true);

    const r = await exec();
    expect(r.retried).toBe(1);
    expect(r.applied).toBe(1);
    const state = await byPlatform(clientId);
    expect(state[Z].status).toBe("APPLIED");
    expect(state[Y]).toMatchObject({
      status: "PENDING",
      attempts: 1,
      lastErrorCode: "RATE_LIMIT",
    });
    expect(await slugOf(dealId)).toBe("ativo");
    expect(
      (await prisma.invoice.findUniqueOrThrow({ where: { id: invoiceId } }))
        .status,
    ).toBe("PAID");

    // Retry no horário do provider (Retry-After): aplica.
    await prisma.providerOperation.update({
      where: { id: state[Y].id },
      data: { nextAttemptAt: new Date(Date.now() - 1000) },
    });
    await exec();
    expect((await byPlatform(clientId))[Y].status).toBe("APPLIED");
    expect((await bindings(clientId)).map((b) => b.platform).sort()).toEqual(
      [Y, Z].sort(),
    );
  });
});

describe("J4) vínculo existente (N)", () => {
  it("cliente que já tem a conta no provider não ganha PROVISION", async () => {
    const { clientId, pay } = await buyDirect([Y]);
    await prisma.clientIntegration.create({
      data: {
        tenantId: TENANT,
        space: SPACE,
        clientId,
        platform: Y,
        externalId: "conta-existente",
        status: "CONNECTED",
      },
    });
    expect(await settle(pay)).toBe(true);
    expect(await ops(clientId)).toHaveLength(0);
    expect(f.y_handle.calls).toHaveLength(0);
  });
});

describe("J5) teste grátis → pagamento (F) e suspensão com operação duplicada (E, G)", () => {
  it("o teste já cria a conta (add-on da compra); o pagamento ativa sem nova operação; a suspensão gera 1 SUSPEND", async () => {
    const p = await plan("TRIAL", [Y, Z], 150);
    const { clientId, dealId } = await landing(p.id);
    expect(await slugOf(dealId)).toBe("teste_7_dias");

    await planner(clientId);
    await exec();
    const trial = await byPlatform(clientId);
    expect(trial[Y]).toMatchObject({ kind: "PROVISION", status: "APPLIED" });
    expect(trial[Z]).toMatchObject({ kind: "PROVISION", status: "APPLIED" });
    expect(
      await prisma.clientFeatureEntitlement.count({ where: { clientId } }),
    ).toBe(0); // teste não gera direito

    // Fim do teste → 1ª cobrança → pagamento → ACTIVE.
    const later = new Date(Date.now() + 8 * DAY);
    await prisma.deal.update({
      where: { id: dealId },
      data: { trialEndsAt: new Date(later.getTime() - 3_600_000) },
    });
    await reconcileAt(dealId, later);
    const invoice = await prisma.invoice.findFirstOrThrow({
      where: { clientId, type: "RECEIVABLE", status: "PENDING" },
    });
    expect(await settle(await approvedPayment(invoice.id, 150))).toBe(true);
    expect(await slugOf(dealId)).toBe("ativo");
    expect(
      await prisma.clientFeatureEntitlement.count({
        where: { clientId, active: true },
      }),
    ).toBe(2);
    expect(
      (await ops(clientId)).filter((o) => o.status === "PENDING"),
    ).toHaveLength(0);

    // Mensalidade vencida e não paga → SUSPENDED (o Z é híbrido: SUSPEND manual).
    await prisma.invoice.create({
      data: {
        tenantId: TENANT,
        space: SPACE,
        clientId,
        type: "RECEIVABLE",
        description: "Mensalidade",
        amount: 150,
        dueDate: new Date(Date.now() - 10 * DAY),
        status: "PENDING",
      },
    });
    const suspendedAt = new Date(Date.now() + 1000);
    await reconcileAt(dealId, suspendedAt);
    await reconcileAt(dealId, suspendedAt);
    await reconcileAt(dealId, suspendedAt);
    const pending = (await ops(clientId)).filter((o) => o.status === "PENDING");
    expect(
      pending.map((o) => [o.platform, o.kind, o.executionMode]).sort(),
    ).toEqual(
      [
        [Y, "SUSPEND", "API"],
        [Z, "SUSPEND", "MANUAL"],
      ].sort(),
    );
    await exec(suspendedAt);
    expect(f.y_handle.calls.filter((c) => c.method === "suspend")).toHaveLength(
      1,
    );
    expect(f.z_handle.calls.filter((c) => c.method === "suspend")).toHaveLength(
      0,
    );
    await confirm(pending.find((o) => o.platform === Z)!.id);
    expect(
      (await ops(clientId)).filter((o) => o.status === "PENDING"),
    ).toHaveLength(0);
  });
});

describe("J6) cancelamento (H)", () => {
  it("cada provider recebe a SUA operação: Y cancela por API, X cancela à mão, Z cai no fallback SUSPEND", async () => {
    const { clientId, dealId, pay } = await buyDirect([X, Y, Z]);
    await settle(pay);
    await exec();
    const first = await byPlatform(clientId);
    await confirm(first[X].id, "conta-x-0002");

    await prisma.client.update({
      where: { id: clientId },
      data: { status: "CANCELLED" },
    });
    const cancelledAt = new Date(Date.now() + 1000);
    await reconcileAt(dealId, cancelledAt);
    const pending = (await ops(clientId)).filter((o) => o.status === "PENDING");
    expect(
      pending.map((o) => [o.platform, o.kind, o.executionMode]).sort(),
    ).toEqual(
      [
        [X, "CANCEL", "MANUAL"],
        [Y, "CANCEL", "API"],
        [Z, "SUSPEND", "MANUAL"],
      ].sort(),
    );
    // A falha externa nunca reabre o ciclo: o CANCELLED fica CANCELLED.
    f.y_handle.failAlways("cancel", new ProviderError({ code: "AUTH_ERROR" }));
    await exec(cancelledAt);
    expect(await slugOf(dealId)).toBe("cancelado");
    expect((await byPlatform(clientId))[Y].escalatedAt).not.toBeNull();
    expect(
      await prisma.clientFeatureEntitlement.count({
        where: { clientId, active: true },
      }),
    ).toBe(0);
  });
});

describe("J7) isolamento de tenant e espaço (K)", () => {
  it("o planner e o executor só enxergam o tenant/espaço do cliente", async () => {
    const { clientId, pay } = await buyDirect([Y]);
    await settle(pay);
    const stranger = `t-5a12-${randomUUID()}`;
    const other = await prisma.client.create({
      data: { tenantId: stranger, space: SPACE, companyName: "Estranho" },
    });
    try {
      const out = await syncProviderOperationsForClient({
        tenantId: stranger,
        space: SPACE,
        clientId,
        now: new Date(),
        registry: f.registry,
        enabled: new Set(ALL),
      });
      expect(out.skipped).toBe("out_of_scope");
      const row = (await ops(clientId))[0];
      expect(row.tenantId).toBe(TENANT);
      expect(
        await prisma.providerOperation.count({ where: { clientId: other.id } }),
      ).toBe(0);
      // Operação de outro tenant nunca é confirmada pela sessão errada.
      await expect(
        confirmProviderOperation({
          tenantId: stranger,
          space: SPACE,
          operationId: row.id,
          userId: "u",
          note: null,
        }),
      ).rejects.toMatchObject({ status: 404 });
    } finally {
      await prisma.client.delete({ where: { id: other.id } });
    }
  });
});

describe("J8) provider sem a capability (O) e provider sem HTTP", () => {
  it("sem REACTIVATE o framework não inventa operação e não quebra o ciclo", async () => {
    const { clientId, dealId, pay } = await buyDirect([P]);
    await settle(pay);
    // Provider sem HTTP (Postiz-like): PROVISION é manual…
    const created = await byPlatform(clientId);
    expect(created[P]).toMatchObject({
      kind: "PROVISION",
      executionMode: "MANUAL",
    });
    await confirm(created[P].id, "grupo-9");

    // …e SUSPEND/REACTIVATE são "API" internos (sem rede): o executor chama o adapter fake.
    await prisma.invoice.create({
      data: {
        tenantId: TENANT,
        space: SPACE,
        clientId,
        type: "RECEIVABLE",
        description: "Mensalidade",
        amount: 150,
        dueDate: new Date(Date.now() - 10 * DAY),
        status: "PENDING",
      },
    });
    const overdueAt = new Date(Date.now() + 1000);
    await reconcileAt(dealId, overdueAt);
    await exec(overdueAt);
    expect(f.postizLike_handle.calls.map((c) => c.method)).toEqual(["suspend"]);

    // Capability ausente: CANCELLED não tem CANCEL automático aqui (é manual) e nada quebra.
    await prisma.client.update({
      where: { id: clientId },
      data: { status: "CANCELLED" },
    });
    await reconcileAt(dealId, new Date(Date.now() + 2000));
    const cancel = (await ops(clientId)).filter((o) => o.status === "PENDING");
    expect(cancel.map((o) => [o.kind, o.executionMode])).toEqual([
      ["CANCEL", "MANUAL"],
    ]);
    expect(await slugOf(dealId)).toBe("cancelado");
  });
});
