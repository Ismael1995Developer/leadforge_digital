/**
 * Invoice do checkout self-service (PR 4E.5) contra o Postgres de teste:
 * idempotência, pagamento pelo caminho de Invoice e ciclo de vida até ACTIVE.
 * Módulo single-tenant (`leadforge`/`marketing`): nomes únicos, limpeza no fim.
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
vi.mock("@backend/lib/email/sender", async (importOriginal) => {
  const real =
    await importOriginal<typeof import("@backend/lib/email/sender")>();
  return { ...real, sendEmail: vi.fn().mockResolvedValue({ success: true }) };
});

import { prisma } from "@backend/lib/prisma";
import { ConflictError, NotFoundError } from "@backend/lib/api";
import { requireTestDatabaseUrl } from "../../../../test/guard-database";
import { startAcquisition } from "@backend/lib/crm/start-acquisition";
import { buildAcquisitionAttribution } from "@backend/lib/crm/acquisition-attribution";
import { settleInvoiceFromApprovedPayment } from "@backend/lib/cobranca/repository";
import { mercadoPagoExternalReference } from "@backend/lib/pagamentos/mercadopago";
import { ensureSelfServiceActivation } from "@backend/lib/ciclo-vida/activation";
import { ensureCheckoutInvoice } from "./invoice";
import { signCheckoutSession } from "./session-token";

vi.setConfig({ testTimeout: 60_000, hookTimeout: 30_000 });

const TENANT = "leadforge";
const SPACE = "marketing";
const made = { clients: [] as string[], pkgs: [] as string[] };

beforeAll(() => {
  requireTestDatabaseUrl();
  process.env.AUTH_SECRET = process.env.AUTH_SECRET || "segredo-integracao";
});

afterEach(async () => {
  const clientIds = made.clients.splice(0);
  if (clientIds.length) {
    const deals = await prisma.deal.findMany({
      where: { clientId: { in: clientIds } },
      select: { id: true },
    });
    const dealIds = deals.map((d) => d.id);
    await prisma.payment.deleteMany({
      where: { externalId: { startsWith: "T4E5-" } },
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
  made.pkgs = [];
});

async function directDeal(price = 149.9) {
  const client = await prisma.client.create({
    data: {
      tenantId: TENANT,
      space: SPACE,
      companyName: `Cliente 4E5 ${randomUUID()}`,
      email: `c-${randomUUID()}@example.test`,
    },
  });
  const pkg = await prisma.sitePackage.create({
    data: {
      tenantId: TENANT,
      space: SPACE,
      category: "PACOTES_DIGITAIS",
      name: `Plano 4E5 ${randomUUID()}`,
      slug: `plano-4e5-${randomUUID()}`,
      ctaLabel: "Contratar",
      ctaType: "MERCADO_PAGO",
      priceOverride: price,
      useComboPrice: false,
      pricePeriod: "MONTHLY",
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
  made.clients.push(client.id);
  made.pkgs.push(pkg.id);
  const acquisition = await startAcquisition({
    tenantId: TENANT,
    space: SPACE,
    client: { id: client.id, name: "Cliente", whatsapp: null },
    pkg,
    mode: "DIRECT",
    attribution: buildAcquisitionAttribution({}),
    sourceLabel: "Site (Pacotes digitais)",
    consent: { marketingConsent: false },
  });
  const token = signCheckoutSession({
    dealId: acquisition.dealId,
    sitePackageId: pkg.id,
  })!;
  return { client, pkg, dealId: acquisition.dealId, token };
}

const stageSlug = async (dealId: string) =>
  (
    await prisma.deal.findUniqueOrThrow({
      where: { id: dealId },
      include: { pipelineStage: true },
    })
  ).pipelineStage?.slug;

describe("ensureCheckoutInvoice", () => {
  it("cria UMA Invoice com o valor congelado e move o card para Aguardando pagamento", async () => {
    const { dealId, token, client } = await directDeal(149.9);
    expect(await stageSlug(dealId)).toBe("checkout_iniciado");
    expect(await prisma.invoice.count({ where: { clientId: client.id } })).toBe(
      0,
    ); // nada cobrado antes do passo de pagamento

    const result = await ensureCheckoutInvoice(token);
    expect(result.reused).toBe(false);
    expect(result.chargeUrl).toMatch(/^\/cobranca\/[0-9a-f-]{36}$/);

    const invoice = await prisma.invoice.findUniqueOrThrow({
      where: { id: result.invoiceId },
    });
    expect(Number(invoice.amount)).toBe(149.9);
    expect(invoice.status).toBe("PENDING");
    expect(invoice.type).toBe("RECEIVABLE");
    expect(invoice.clientId).toBe(client.id);
    expect(invoice.space).toBe(SPACE);
    expect(await stageSlug(dealId)).toBe("aguardando_pagamento");
  });

  it("clique duplo, reload e chamadas paralelas reaproveitam a mesma Invoice", async () => {
    const { token, client, dealId } = await directDeal();
    const first = await ensureCheckoutInvoice(token);
    const [a, b] = await Promise.all([
      ensureCheckoutInvoice(token),
      ensureCheckoutInvoice(token),
    ]);
    expect(a.invoiceId).toBe(first.invoiceId);
    expect(b.invoiceId).toBe(first.invoiceId);
    expect(a.chargeUrl).toBe(first.chargeUrl);
    expect(await prisma.invoice.count({ where: { clientId: client.id } })).toBe(
      1,
    );
    expect(
      await prisma.commercialFlowEvent.count({
        where: { dealId, type: "checkout.invoice_created" },
      }),
    ).toBe(1);
  });

  it("duas primeiras chamadas simultâneas geram uma única Invoice", async () => {
    const { token, client } = await directDeal();
    const [a, b] = await Promise.all([
      ensureCheckoutInvoice(token),
      ensureCheckoutInvoice(token),
    ]);
    expect(a.invoiceId).toBe(b.invoiceId);
    expect(await prisma.invoice.count({ where: { clientId: client.id } })).toBe(
      1,
    );
  });

  it("o preço do pacote mudar depois não repreça a compra", async () => {
    const { token, pkg } = await directDeal(100);
    await prisma.sitePackage.update({
      where: { id: pkg.id },
      data: { priceOverride: 9999 },
    });
    const result = await ensureCheckoutInvoice(token);
    const invoice = await prisma.invoice.findUniqueOrThrow({
      where: { id: result.invoiceId },
    });
    expect(Number(invoice.amount)).toBe(100);
  });

  it("Invoice cancelada → nova; paga → 409; token inválido → 404", async () => {
    const { token, client } = await directDeal();
    const first = await ensureCheckoutInvoice(token);
    await prisma.invoice.update({
      where: { id: first.invoiceId },
      data: { status: "CANCELLED", cancelledAt: new Date() },
    });
    const second = await ensureCheckoutInvoice(token);
    expect(second.invoiceId).not.toBe(first.invoiceId);

    await prisma.invoice.update({
      where: { id: second.invoiceId },
      data: { status: "PAID", paidAt: new Date() },
    });
    await expect(ensureCheckoutInvoice(token)).rejects.toBeInstanceOf(
      ConflictError,
    );
    await expect(ensureCheckoutInvoice("lixo.lixo")).rejects.toBeInstanceOf(
      NotFoundError,
    );
    expect(await prisma.invoice.count({ where: { clientId: client.id } })).toBe(
      2,
    );
  });
});

describe("pagamento pelo caminho de Invoice → ACTIVE", () => {
  it("pagamento aprovado liquida a Invoice, ativa o ciclo e é idempotente no replay", async () => {
    const { token, dealId, client } = await directDeal(120);
    const { invoiceId } = await ensureCheckoutInvoice(token);

    const externalId = `T4E5-${randomUUID()}`;
    const payment = await prisma.payment.create({
      data: {
        tenantId: TENANT,
        space: SPACE,
        provider: "mercadopago",
        externalId,
        status: "approved",
        amount: 120,
        currency: "BRL",
        method: "pix",
        reference: `invoice:${invoiceId}`,
      },
    });
    const view = {
      id: payment.id,
      tenantId: TENANT,
      space: SPACE,
      provider: "mercadopago",
      externalId,
      reference: `invoice:${invoiceId}`,
      status: "approved",
      amount: 120,
      currency: "BRL",
      method: "pix",
    };
    const providerResult = {
      externalId,
      status: "approved" as const,
      method: "pix",
      amount: 120,
      paidAmount: 120,
      currency: "BRL",
      reference: mercadoPagoExternalReference(`invoice:${invoiceId}`) ?? "",
    };

    expect(await settleInvoiceFromApprovedPayment(view, providerResult)).toBe(
      true,
    );
    expect(await settleInvoiceFromApprovedPayment(view, providerResult)).toBe(
      true,
    ); // webhook duplicado

    const invoice = await prisma.invoice.findUniqueOrThrow({
      where: { id: invoiceId },
    });
    expect(invoice.status).toBe("PAID");
    expect(invoice.paymentId).toBe(payment.id);
    expect(await stageSlug(dealId)).toBe("ativo");
    const deal = await prisma.deal.findUniqueOrThrow({ where: { id: dealId } });
    expect(deal.stage).toBe("WON");
    expect(await prisma.invoice.count({ where: { clientId: client.id } })).toBe(
      1,
    );

    // Ativação comercial (4E.6): serviço contratado, cliente ativo, 1 evento.
    const services = await prisma.contractedService.findMany({
      where: { clientId: client.id, deletedAt: null },
    });
    expect(services).toHaveLength(1);
    expect(services[0].paymentReference).toBe(payment.id);
    expect(Number(services[0].price)).toBe(120);
    expect(
      (await prisma.client.findUniqueOrThrow({ where: { id: client.id } }))
        .status,
    ).toBe("ACTIVE");
    const activations = () =>
      prisma.commercialFlowEvent.count({
        where: { dealId, type: "deal.client_activated" },
      });
    expect(await activations()).toBe(1);

    // Reexecutar (cron/replay) não duplica nada.
    const scope = { tenantId: TENANT, space: SPACE, dealId };
    await ensureSelfServiceActivation(scope);
    await ensureSelfServiceActivation(scope);
    expect(
      await prisma.contractedService.count({
        where: { clientId: client.id, deletedAt: null },
      }),
    ).toBe(1);
    expect(await activations()).toBe(1);
  });

  it("negócio sem a venda congelada (legado) não é ativado por este caminho", async () => {
    const { dealId } = await directDeal(80);
    await prisma.deal.update({ where: { id: dealId }, data: { metadata: {} } });
    expect(
      await ensureSelfServiceActivation({
        tenantId: TENANT,
        space: SPACE,
        dealId,
      }),
    ).toBe("skipped");
  });
});
