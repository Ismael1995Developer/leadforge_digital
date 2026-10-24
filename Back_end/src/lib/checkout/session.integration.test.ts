/**
 * Leitura da sessão de checkout (PR 4E.4) contra o Postgres de teste. Módulo
 * single-tenant (`leadforge`): registros com nomes únicos, removidos ao fim.
 */

import { randomUUID } from "crypto";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("@/auth", () => ({ auth: vi.fn() }));

import { prisma } from "@backend/lib/prisma";
import { requireTestDatabaseUrl } from "../../../../test/guard-database";
import { signCheckoutSession } from "./session-token";
import { loadCheckoutSession } from "./session";

vi.setConfig({ testTimeout: 30_000, hookTimeout: 30_000 });

const TENANT = "leadforge";
const SPACE = "marketing";
const made = {
  deals: [] as string[],
  clients: [] as string[],
  pkgs: [] as string[],
};

beforeAll(() => {
  requireTestDatabaseUrl();
  process.env.AUTH_SECRET = process.env.AUTH_SECRET || "segredo-integracao";
});

afterEach(async () => {
  await prisma.deal.deleteMany({ where: { id: { in: made.deals } } });
  await prisma.client.deleteMany({ where: { id: { in: made.clients } } });
  await prisma.sitePackage.deleteMany({ where: { id: { in: made.pkgs } } });
  made.deals = [];
  made.clients = [];
  made.pkgs = [];
});

async function setup(
  over: { stage?: "NEGOTIATION" | "WON" | "LOST"; price?: number | null } = {},
) {
  const client = await prisma.client.create({
    data: {
      tenantId: TENANT,
      space: SPACE,
      companyName: `Cliente ${randomUUID()}`,
      contactName: "Contato",
    },
  });
  const pkg = await prisma.sitePackage.create({
    data: {
      tenantId: TENANT,
      space: SPACE,
      category: "PACOTES_DIGITAIS",
      name: `Plano ${randomUUID()}`,
      slug: `plano-${randomUUID()}`,
      ctaLabel: "Contratar",
      ctaType: "MERCADO_PAGO",
      priceOverride: 99,
    },
  });
  const deal = await prisma.deal.create({
    data: {
      tenantId: TENANT,
      space: SPACE,
      title: "Checkout",
      clientId: client.id,
      sitePackageId: pkg.id,
      stage: over.stage ?? "NEGOTIATION",
      metadata: {
        purchase: {
          price: over.price === undefined ? 99 : over.price,
          pricePeriod: "MONTHLY",
        },
      },
    },
  });
  made.clients.push(client.id);
  made.pkgs.push(pkg.id);
  made.deals.push(deal.id);
  return { client, pkg, deal };
}

describe("loadCheckoutSession", () => {
  it("devolve a venda congelada para um token válido", async () => {
    const { deal, pkg } = await setup();
    const token = signCheckoutSession({
      dealId: deal.id,
      sitePackageId: pkg.id,
    })!;
    const view = await loadCheckoutSession(token);
    expect(view).toMatchObject({
      dealId: deal.id,
      sitePackageId: pkg.id,
      amount: 99,
      pricePeriod: "MONTHLY",
      alreadyActive: false,
    });
  });

  it("o valor é o congelado, não o preço atual do pacote", async () => {
    const { deal, pkg } = await setup();
    await prisma.sitePackage.update({
      where: { id: pkg.id },
      data: { priceOverride: 5000 },
    });
    const token = signCheckoutSession({
      dealId: deal.id,
      sitePackageId: pkg.id,
    })!;
    expect((await loadCheckoutSession(token))?.amount).toBe(99);
  });

  it("token de outro pacote, token forjado, perdido e sem preço: null", async () => {
    const { deal, pkg } = await setup();
    const other = await setup({ stage: "LOST" });
    const noPrice = await setup({ price: null });

    expect(
      await loadCheckoutSession(
        signCheckoutSession({ dealId: deal.id, sitePackageId: "outro" }),
      ),
    ).toBeNull();
    expect(await loadCheckoutSession(`${deal.id}.${pkg.id}`)).toBeNull();
    expect(
      await loadCheckoutSession(
        signCheckoutSession({
          dealId: other.deal.id,
          sitePackageId: other.pkg.id,
        }),
      ),
    ).toBeNull();
    expect(
      await loadCheckoutSession(
        signCheckoutSession({
          dealId: noPrice.deal.id,
          sitePackageId: noPrice.pkg.id,
        }),
      ),
    ).toBeNull();
  });

  it("negócio ganho: já ativo", async () => {
    const { deal, pkg } = await setup({ stage: "WON" });
    const view = await loadCheckoutSession(
      signCheckoutSession({ dealId: deal.id, sitePackageId: pkg.id }),
    );
    expect(view?.alreadyActive).toBe(true);
  });
});
