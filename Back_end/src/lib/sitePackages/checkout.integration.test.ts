/**
 * Portão e view públicos do checkout de pacote (PR 4E.1) contra o Postgres de
 * teste. O módulo é single-tenant (`leadforge`), então os registros usam nomes
 * únicos e são removidos no fim de cada teste.
 */

import { randomUUID } from "crypto";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("@/auth", () => ({ auth: vi.fn() }));

import { prisma } from "@backend/lib/prisma";
import { requireTestDatabaseUrl } from "../../../../test/guard-database";
import {
  buildSitePackageCheckoutReference,
  checkSitePackageCheckoutGate,
  getSitePackagePurchaseView,
} from "./checkout";

vi.setConfig({ testTimeout: 30_000, hookTimeout: 30_000 });

const TENANT = "leadforge";
const created: { clients: string[]; packages: string[] } = {
  clients: [],
  packages: [],
};

beforeAll(() => requireTestDatabaseUrl());

afterEach(async () => {
  await prisma.payment.deleteMany({
    where: {
      tenantId: TENANT,
      reference: { startsWith: "sitepkgcheckout:" },
      externalId: { startsWith: "T4E1-" },
    },
  });
  await prisma.sitePackage.deleteMany({
    where: { id: { in: created.packages } },
  });
  await prisma.client.deleteMany({ where: { id: { in: created.clients } } });
  created.clients = [];
  created.packages = [];
});

async function setup() {
  const client = await prisma.client.create({
    data: {
      tenantId: TENANT,
      space: "marketing",
      companyName: `Cliente ${randomUUID()}`,
      contactName: "Contato Teste",
      email: "pagador@example.test",
      whatsapp: "11999990000",
      personType: "PJ",
      cpfCnpj: "11222333000181",
    },
  });
  const pkg = await prisma.sitePackage.create({
    data: {
      tenantId: TENANT,
      space: "marketing",
      category: "WHATSAPP_IA",
      name: `Pacote ${randomUUID()}`,
      slug: `pkg-${randomUUID()}`,
      ctaLabel: "Contratar",
      ctaType: "MERCADO_PAGO",
      priceOverride: 199.9,
      useComboPrice: false,
      active: true,
    },
  });
  created.clients.push(client.id);
  created.packages.push(pkg.id);
  return { client, pkg };
}

describe("checkSitePackageCheckoutGate", () => {
  it("devolve valor e ESCOPO autoritativos do banco", async () => {
    const { client, pkg } = await setup();
    const gate = await checkSitePackageCheckoutGate(
      buildSitePackageCheckoutReference(client.id, pkg.id),
    );
    expect(gate).toMatchObject({
      allowed: true,
      amount: 199.9,
      tenantId: TENANT,
      space: "marketing",
    });
  });

  it("recusa quando já existe pagamento APROVADO para a referência", async () => {
    const { client, pkg } = await setup();
    const reference = buildSitePackageCheckoutReference(client.id, pkg.id);
    await prisma.payment.create({
      data: {
        tenantId: TENANT,
        space: "marketing",
        provider: "mercadopago",
        externalId: `T4E1-${randomUUID()}`,
        status: "approved",
        amount: 199.9,
        reference,
      },
    });
    const gate = await checkSitePackageCheckoutGate(reference);
    expect(gate.allowed).toBe(false);
    expect(gate.tenantId).toBeNull();
  });

  it("pagamento pendente não bloqueia nova tentativa", async () => {
    const { client, pkg } = await setup();
    const reference = buildSitePackageCheckoutReference(client.id, pkg.id);
    await prisma.payment.create({
      data: {
        tenantId: TENANT,
        space: "marketing",
        provider: "mercadopago",
        externalId: `T4E1-${randomUUID()}`,
        status: "pending",
        amount: 199.9,
        reference,
      },
    });
    expect((await checkSitePackageCheckoutGate(reference)).allowed).toBe(true);
  });
});

describe("getSitePackagePurchaseView", () => {
  it("não devolve documento nem telefone do pagador", async () => {
    const { client, pkg } = await setup();
    const view = await getSitePackagePurchaseView(pkg.id, client.id);
    expect(view).not.toBeNull();
    const serialized = JSON.stringify(view);
    expect(serialized).not.toContain("11222333000181");
    expect(serialized).not.toContain("11999990000");
    expect(view).not.toHaveProperty("payerDocNumber");
    expect(view).not.toHaveProperty("payerPhone");
  });
});
