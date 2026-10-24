/**
 * `startAcquisition` (PR 4E.3) contra o Postgres de teste. O módulo é
 * single-tenant (`leadforge`/`marketing`); cada teste cria e remove os seus
 * pacotes/clientes/negócios (nunca Pipeline/PipelineStage, compartilhados).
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
// O TRIAL enfileira boas-vindas: nunca alcança o SMTP real.
vi.mock("@backend/lib/email/sender", async (importOriginal) => {
  const real =
    await importOriginal<typeof import("@backend/lib/email/sender")>();
  return { ...real, sendEmail: vi.fn().mockResolvedValue({ success: true }) };
});

import { prisma } from "@backend/lib/prisma";
import { getDefaultPipeline } from "@backend/lib/crm/pipelines/repository";
import { submitSitePackageLead } from "@backend/lib/sitePackages/leads";
import { setSelfServiceCheckoutEnabledForTest } from "@backend/lib/checkout/flag";
import { startAcquisition } from "./start-acquisition";
import { buildAcquisitionAttribution } from "./acquisition-attribution";

vi.setConfig({ testTimeout: 30_000, hookTimeout: 30_000 });

const TENANT = "leadforge";
const SPACE = "marketing";
const packages: string[] = [];
const clients: string[] = [];

beforeAll(async () => {
  const hasTrial = await prisma.pipelineStage.findFirst({
    where: {
      slug: "teste_7_dias",
      pipeline: { tenantId: TENANT, space: SPACE, active: true },
    },
  });
  const hasCheckout = await prisma.pipelineStage.findFirst({
    where: {
      slug: "checkout_iniciado",
      pipeline: { tenantId: TENANT, space: SPACE, active: true },
    },
  });
  if (hasTrial && hasCheckout) return;

  const existing = await prisma.pipeline.findFirst({
    where: { tenantId: TENANT, space: SPACE, name: "Aquisição Digital" },
  });
  const pipeline =
    existing ??
    (await prisma.pipeline.create({
      data: {
        tenantId: TENANT,
        space: SPACE,
        name: "Aquisição Digital",
        isDefault: false,
        order: (await getDefaultPipeline(TENANT, SPACE)).order + 1,
      },
    }));
  if (!hasCheckout) {
    await prisma.pipelineStage.create({
      data: {
        pipelineId: pipeline.id,
        name: "Checkout iniciado",
        slug: "checkout_iniciado",
        color: "#a78bfa",
        category: "NEGOTIATION",
        order: 0,
        isInitial: false,
      },
    });
  }
  if (!hasTrial) {
    await prisma.pipelineStage.create({
      data: {
        pipelineId: pipeline.id,
        name: "Teste 7 dias",
        slug: "teste_7_dias",
        color: "#22d3ee",
        category: "NEGOTIATION",
        order: 1,
        isInitial: false,
      },
    });
  }
});

afterEach(async () => {
  setSelfServiceCheckoutEnabledForTest(undefined);
  const clientIds = clients.splice(0);
  if (clientIds.length) {
    const deals = await prisma.deal.findMany({
      where: { clientId: { in: clientIds } },
      select: { id: true },
    });
    const dealIds = deals.map((d) => d.id);
    await prisma.commercialFlowEvent.deleteMany({
      where: { dealId: { in: dealIds } },
    });
    await prisma.emailDeliveryQueue.deleteMany({
      where: { clientId: { in: clientIds } },
    });
    await prisma.deal.deleteMany({ where: { id: { in: dealIds } } });
    await prisma.client.deleteMany({ where: { id: { in: clientIds } } });
  }
  const pkgIds = packages.splice(0);
  if (pkgIds.length) {
    await prisma.sitePackage.deleteMany({ where: { id: { in: pkgIds } } });
  }
});

async function pkg(
  ctaType: "TRIAL" | "MERCADO_PAGO" | "PROPOSAL" = "TRIAL",
  priceOverride = 149.9,
) {
  const created = await prisma.sitePackage.create({
    data: {
      tenantId: TENANT,
      space: SPACE,
      category: "PACOTES_DIGITAIS",
      name: `Pacote 4E ${randomUUID()}`,
      slug: `pkg-4e-${randomUUID()}`,
      ctaLabel: "Contratar",
      ctaType,
      trialDays: 7,
      priceOverride,
      useComboPrice: false,
      pricePeriod: "MONTHLY",
      active: true,
    },
    include: {
      combo: {
        select: {
          id: true,
          name: true,
          idealPrice: true,
          status: true,
          deletedAt: true,
        },
      },
    },
  });
  packages.push(created.id);
  return created;
}

async function client() {
  const created = await prisma.client.create({
    data: {
      tenantId: TENANT,
      space: SPACE,
      companyName: `Cliente 4E ${randomUUID()}`,
      email: `c-${randomUUID()}@example.test`,
    },
  });
  clients.push(created.id);
  return created;
}

function input(
  c: { id: string },
  p: Awaited<ReturnType<typeof pkg>>,
  mode: "TRIAL" | "DIRECT" | "LEAD",
) {
  return {
    tenantId: TENANT,
    space: SPACE,
    client: { id: c.id, name: "Cliente 4E", whatsapp: "51999990000" },
    pkg: p,
    mode,
    attribution: buildAcquisitionAttribution({
      utmSource: "google",
      utmMedium: "cpc",
    }),
    sourceLabel: "Site (Pacotes digitais)",
    consent: { marketingConsent: false },
  };
}

describe("startAcquisition", () => {
  it("TRIAL: chamadas concorrentes geram UM Deal e UM marco de teste", async () => {
    const c = await client();
    const p = await pkg("TRIAL");
    const results = await Promise.all(
      Array.from({ length: 8 }, () => startAcquisition(input(c, p, "TRIAL"))),
    );
    const ids = new Set(results.map((r) => r.dealId));
    expect(ids.size).toBe(1);
    expect(results.filter((r) => r.created)).toHaveLength(1);

    const deals = await prisma.deal.findMany({
      where: { clientId: c.id, sitePackageId: p.id },
    });
    expect(deals).toHaveLength(1);
    const deal = deals[0];
    expect(deal.trialStartedAt).not.toBeNull();
    expect(deal.utmSource).toBe("google");
    const marks = await prisma.commercialFlowEvent.count({
      where: { dealId: deal.id, type: "lifecycle.trial_started" },
    });
    expect(marks).toBe(1);
  });

  it("congela a venda em metadata.purchase e não a repreça depois", async () => {
    const c = await client();
    const p = await pkg("TRIAL", 199.9);
    const first = await startAcquisition(input(c, p, "TRIAL"));
    await prisma.sitePackage.update({
      where: { id: p.id },
      data: { priceOverride: 999 },
    });
    const refreshed = await prisma.sitePackage.findUniqueOrThrow({
      where: { id: p.id },
      include: { combo: true },
    });
    const second = await startAcquisition(input(c, refreshed, "TRIAL"));
    expect(second.dealId).toBe(first.dealId);

    const deal = await prisma.deal.findUniqueOrThrow({
      where: { id: first.dealId },
    });
    const metadata = deal.metadata as {
      purchase: { price: number; pricePeriod: string; sitePackageId: string };
      attribution: { origin: string };
    };
    expect(metadata.purchase).toMatchObject({
      price: 199.9,
      pricePeriod: "MONTHLY",
      sitePackageId: p.id,
    });
    expect(metadata.attribution.origin).toBe("GOOGLE_ADS");
    expect(Number(deal.estimatedValue)).toBe(199.9);
  });

  it("DIRECT: nasce em 'Checkout iniciado' com um único evento", async () => {
    const c = await client();
    const p = await pkg("MERCADO_PAGO");
    await Promise.all([
      startAcquisition(input(c, p, "DIRECT")),
      startAcquisition(input(c, p, "DIRECT")),
    ]);
    const deals = await prisma.deal.findMany({
      where: { clientId: c.id },
      include: { pipelineStage: true },
    });
    expect(deals).toHaveLength(1);
    expect(deals[0].pipelineStage?.slug).toBe("checkout_iniciado");
    expect(deals[0].trialStartedAt).toBeNull();
    const events = await prisma.commercialFlowEvent.count({
      where: { dealId: deals[0].id, type: "checkout.started" },
    });
    expect(events).toBe(1);
  });

  it("Deal ganho não é reaproveitado; outro cliente tem o seu", async () => {
    const c = await client();
    const other = await client();
    const p = await pkg("TRIAL");
    const first = await startAcquisition(input(c, p, "TRIAL"));
    await prisma.deal.update({
      where: { id: first.dealId },
      data: { stage: "WON", wonAt: new Date() },
    });
    const again = await startAcquisition(input(c, p, "TRIAL"));
    expect(again.dealId).not.toBe(first.dealId);
    const otherDeal = await startAcquisition(input(other, p, "TRIAL"));
    expect(otherDeal.dealId).not.toBe(again.dealId);
  });
});

describe("submitSitePackageLead + trava do checkout", () => {
  const lead = (sitePackageId: string) => ({
    sitePackageId,
    nome: `Lead ${randomUUID()}`,
    whatsapp: "51988887777",
    email: `lead-${randomUUID()}@example.test`,
    personType: "PF" as const,
    cpfCnpj: "",
    utmSource: "<img src=x onerror=alert(1)>",
    marketingConsent: false,
  });

  it("MERCADO_PAGO com a trava desligada: sem Deal (legado)", async () => {
    setSelfServiceCheckoutEnabledForTest(false);
    const p = await pkg("MERCADO_PAGO");
    const result = await submitSitePackageLead(lead(p.id));
    clients.push(result.clientId);
    expect(result.dealId).toBeNull();
  });

  it("MERCADO_PAGO com a trava ligada: Deal em Checkout iniciado, UTM sanitizado", async () => {
    setSelfServiceCheckoutEnabledForTest(true);
    const p = await pkg("MERCADO_PAGO");
    const result = await submitSitePackageLead(lead(p.id));
    clients.push(result.clientId);
    expect(result.dealId).not.toBeNull();
    const deal = await prisma.deal.findUniqueOrThrow({
      where: { id: result.dealId as string },
      include: { pipelineStage: true },
    });
    expect(deal.pipelineStage?.slug).toBe("checkout_iniciado");
    expect(deal.utmSource).not.toContain("<");
  });
});
