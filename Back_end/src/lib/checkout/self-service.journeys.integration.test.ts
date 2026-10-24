/**
 * Jornadas A–J do self-service (PR 4E.11) contra o Postgres de teste, com o
 * gateway fora de cena: o "Mercado Pago" é o `PaymentResult` que o webhook
 * já reconsulta, entregue direto a `settleInvoiceFromApprovedPayment` — o
 * MESMO caminho de produção a partir da baixa. Nenhuma chamada externa.
 *
 * Módulo single-tenant (`leadforge`/`marketing`): nomes únicos e limpeza.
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
import { NotFoundError } from "@backend/lib/api";
import { requireTestDatabaseUrl } from "../../../../test/guard-database";
import { submitSitePackageLead } from "@backend/lib/sitePackages/leads";
import { setSelfServiceCheckoutEnabledForTest } from "./flag";
import { ensureCheckoutInvoice } from "./invoice";
import { signCheckoutSession } from "./session-token";
import { settleInvoiceFromApprovedPayment } from "@backend/lib/cobranca/repository";
import { mercadoPagoExternalReference } from "@backend/lib/pagamentos/mercadopago";
import {
  operationTimeZone,
  reconcileDealLifecycle,
  resolveLifecyclePipeline,
} from "@backend/lib/ciclo-vida/repository";

vi.setConfig({ testTimeout: 60_000, hookTimeout: 30_000 });

const TENANT = "leadforge";
const SPACE = "marketing";
const made = { clients: new Set<string>(), pkgs: [] as string[] };

beforeAll(() => {
  requireTestDatabaseUrl();
  process.env.AUTH_SECRET = process.env.AUTH_SECRET || "segredo-integracao";
});

afterEach(async () => {
  setSelfServiceCheckoutEnabledForTest(undefined);
  const clientIds = [...made.clients];
  made.clients.clear();
  if (clientIds.length) {
    const deals = await prisma.deal.findMany({
      where: { clientId: { in: clientIds } },
      select: { id: true },
    });
    const dealIds = deals.map((d) => d.id);
    await prisma.payment.deleteMany({
      where: { externalId: { startsWith: "T4E11-" } },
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

async function pkg(ctaType: "TRIAL" | "MERCADO_PAGO", price = 150) {
  const created = await prisma.sitePackage.create({
    data: {
      tenantId: TENANT,
      space: SPACE,
      category: "PACOTES_DIGITAIS",
      name: `Plano 4E11 ${randomUUID()}`,
      slug: `plano-4e11-${randomUUID()}`,
      ctaLabel: "Contratar",
      ctaType,
      trialDays: 7,
      priceOverride: price,
      useComboPrice: false,
      pricePeriod: "MONTHLY",
      active: true,
    },
  });
  made.pkgs.push(created.id);
  return created;
}

const lead = (
  sitePackageId: string,
  email = `j-${randomUUID()}@example.test`,
) => ({
  sitePackageId,
  nome: `Cliente Jornada ${randomUUID().slice(0, 8)}`,
  whatsapp: `5199${Math.floor(1000000 + Math.random() * 8999999)}`,
  email,
  personType: "PF" as const,
  cpfCnpj: "",
  utmSource: "facebook",
  utmMedium: "cpc",
  marketingConsent: false,
});

async function submit(
  sitePackageId: string,
  email?: string,
): Promise<{ clientId: string; dealId: string }> {
  const result = await submitSitePackageLead(lead(sitePackageId, email));
  made.clients.add(result.clientId);
  expect(result.dealId).not.toBeNull();
  return { clientId: result.clientId, dealId: result.dealId as string };
}

const slugOf = async (dealId: string) =>
  (
    await prisma.deal.findUniqueOrThrow({
      where: { id: dealId },
      include: { pipelineStage: true },
    })
  ).pipelineStage?.slug;

async function approvedPayment(
  invoiceId: string,
  amount: number,
  method: "pix" | "boleto" | "credit_card",
  over: { status?: "approved" | "rejected"; tenantId?: string } = {},
) {
  const externalId = `T4E11-${randomUUID()}`;
  const status = over.status ?? "approved";
  const tenantId = over.tenantId ?? TENANT;
  const row = await prisma.payment.create({
    data: {
      tenantId,
      space: SPACE,
      provider: "mercadopago",
      externalId,
      status,
      amount,
      currency: "BRL",
      method,
      reference: `invoice:${invoiceId}`,
    },
  });
  return {
    view: {
      id: row.id,
      tenantId,
      space: SPACE,
      provider: "mercadopago",
      externalId,
      reference: `invoice:${invoiceId}`,
      status,
      amount,
      currency: "BRL",
      method,
    },
    providerResult: {
      externalId,
      status,
      method,
      amount,
      paidAmount: status === "approved" ? amount : 0,
      currency: "BRL",
      reference: mercadoPagoExternalReference(`invoice:${invoiceId}`) ?? "",
    },
  };
}

describe("A) plano com trial → cobrança → pagamento → ACTIVE", () => {
  it("o teste vence, o ciclo emite a 1ª fatura e o pagamento ativa", async () => {
    const p = await pkg("TRIAL", 150);
    const { clientId, dealId } = await submit(p.id);
    expect(await slugOf(dealId)).toBe("teste_7_dias");

    // O teste termina: o ciclo de vida (nunca o checkout) gera a cobrança.
    const now = new Date(Date.now() + 8 * 86_400_000);
    await prisma.deal.update({
      where: { id: dealId },
      data: { trialEndsAt: new Date(now.getTime() - 3_600_000) },
    });
    const pipeline = await resolveLifecyclePipeline(SPACE);
    expect(pipeline).not.toBeNull();
    await reconcileDealLifecycle(dealId, {
      tenantId: TENANT,
      space: SPACE,
      now,
      timeZone: await operationTimeZone(),
      pipeline: pipeline!,
    });
    expect(await slugOf(dealId)).toBe("aguardando_pagamento");

    const invoice = await prisma.invoice.findFirstOrThrow({
      where: { clientId, type: "RECEIVABLE", status: "PENDING" },
    });
    expect(Number(invoice.amount)).toBe(150);

    const pay = await approvedPayment(invoice.id, 150, "credit_card");
    expect(
      await settleInvoiceFromApprovedPayment(pay.view, pay.providerResult),
    ).toBe(true);
    expect(await slugOf(dealId)).toBe("ativo");
    expect(await prisma.contractedService.count({ where: { clientId } })).toBe(
      1,
    );
  });
});

describe("B/G/H/I) sem trial: cobrança por Pix, boleto e cartão → ACTIVE", () => {
  it.each(["pix", "boleto", "credit_card"] as const)(
    "compra direta paga por %s",
    async (method) => {
      setSelfServiceCheckoutEnabledForTest(true);
      const p = await pkg("MERCADO_PAGO", 99);
      const { clientId, dealId } = await submit(p.id);
      expect(await slugOf(dealId)).toBe("checkout_iniciado");
      expect(await prisma.invoice.count({ where: { clientId } })).toBe(0);

      const token = signCheckoutSession({
        dealId,
        sitePackageId: p.id,
      })!;
      const { invoiceId } = await ensureCheckoutInvoice(token);
      expect(await slugOf(dealId)).toBe("aguardando_pagamento");

      const pay = await approvedPayment(invoiceId, 99, method);
      expect(
        await settleInvoiceFromApprovedPayment(pay.view, pay.providerResult),
      ).toBe(true);
      expect(await slugOf(dealId)).toBe("ativo");
      const client = await prisma.client.findUniqueOrThrow({
        where: { id: clientId },
      });
      expect(client.status).toBe("ACTIVE");
    },
  );
});

describe("D) webhook duplicado e concorrente", () => {
  it("dois webhooks simultâneos liquidam uma vez só", async () => {
    setSelfServiceCheckoutEnabledForTest(true);
    const p = await pkg("MERCADO_PAGO", 80);
    const { clientId, dealId } = await submit(p.id);
    const { invoiceId } = await ensureCheckoutInvoice(
      signCheckoutSession({ dealId, sitePackageId: p.id })!,
    );
    const pay = await approvedPayment(invoiceId, 80, "pix");
    const results = await Promise.all([
      settleInvoiceFromApprovedPayment(pay.view, pay.providerResult),
      settleInvoiceFromApprovedPayment(pay.view, pay.providerResult),
    ]);
    expect(results.every(Boolean)).toBe(true);
    expect(
      await prisma.invoice.count({ where: { clientId, status: "PAID" } }),
    ).toBe(1);
    expect(await prisma.contractedService.count({ where: { clientId } })).toBe(
      1,
    );
  });
});

describe("E) cliente existente", () => {
  it("mesmo e-mail reaproveita Client e Deal (sem duplicar)", async () => {
    setSelfServiceCheckoutEnabledForTest(true);
    const p = await pkg("MERCADO_PAGO", 70);
    const email = `repeat-${randomUUID()}@example.test`;
    const first = await submit(p.id, email);
    const second = await submit(p.id, email);
    expect(second.clientId).toBe(first.clientId);
    expect(second.dealId).toBe(first.dealId);
    expect(
      await prisma.deal.count({
        where: { clientId: first.clientId, sitePackageId: p.id },
      }),
    ).toBe(1);
  });
});

describe("F) pagamento recusado", () => {
  it("a Invoice segue PENDING e a nova tentativa reaproveita a cobrança", async () => {
    setSelfServiceCheckoutEnabledForTest(true);
    const p = await pkg("MERCADO_PAGO", 60);
    const { dealId } = await submit(p.id);
    const token = signCheckoutSession({ dealId, sitePackageId: p.id })!;
    const first = await ensureCheckoutInvoice(token);

    const refused = await approvedPayment(first.invoiceId, 60, "credit_card", {
      status: "rejected",
    });
    expect(
      await settleInvoiceFromApprovedPayment(
        refused.view,
        refused.providerResult,
      ),
    ).toBe(false);
    const invoice = await prisma.invoice.findUniqueOrThrow({
      where: { id: first.invoiceId },
    });
    expect(invoice.status).toBe("PENDING");
    expect(await slugOf(dealId)).toBe("aguardando_pagamento");

    const retry = await ensureCheckoutInvoice(token);
    expect(retry.invoiceId).toBe(first.invoiceId);
    expect(retry.reused).toBe(true);
  });
});

describe("J) isolamento de tenant", () => {
  it("Payment de outro tenant não liquida e token de outro escopo é 404", async () => {
    setSelfServiceCheckoutEnabledForTest(true);
    const p = await pkg("MERCADO_PAGO", 55);
    const { dealId } = await submit(p.id);
    const { invoiceId } = await ensureCheckoutInvoice(
      signCheckoutSession({ dealId, sitePackageId: p.id })!,
    );

    const foreign = await approvedPayment(invoiceId, 55, "pix", {
      tenantId: `t-4e11-${randomUUID()}`,
    });
    expect(
      await settleInvoiceFromApprovedPayment(
        foreign.view,
        foreign.providerResult,
      ),
    ).toBe(false);
    expect(
      (await prisma.invoice.findUniqueOrThrow({ where: { id: invoiceId } }))
        .status,
    ).toBe("PENDING");

    // Negócio de outro tenant: o token assinado não o alcança.
    const stranger = `t-4e11-${randomUUID()}`;
    const otherClient = await prisma.client.create({
      data: { tenantId: stranger, space: SPACE, companyName: "Estranho" },
    });
    const otherDeal = await prisma.deal.create({
      data: {
        tenantId: stranger,
        space: SPACE,
        title: "Outro",
        clientId: otherClient.id,
        sitePackageId: p.id,
        stage: "NEGOTIATION",
        metadata: { purchase: { price: 55, pricePeriod: "MONTHLY" } },
      },
    });
    try {
      await expect(
        ensureCheckoutInvoice(
          signCheckoutSession({
            dealId: otherDeal.id,
            sitePackageId: p.id,
          })!,
        ),
      ).rejects.toBeInstanceOf(NotFoundError);
    } finally {
      await prisma.deal.delete({ where: { id: otherDeal.id } });
      await prisma.client.delete({ where: { id: otherClient.id } });
    }
  });
});
