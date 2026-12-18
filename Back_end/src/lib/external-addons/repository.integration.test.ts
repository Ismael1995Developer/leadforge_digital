import { randomUUID } from "crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("@/auth", () => ({ auth: vi.fn() }));
vi.mock("@backend/lib/spaces/server", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@backend/lib/spaces/server")>();
  return {
    ...actual,
    getActiveSpaceId: vi.fn().mockResolvedValue("marketing"),
  };
});

import { prisma } from "@backend/lib/prisma";
import { requireTestDatabaseUrl } from "../../../../test/guard-database";
import { createProposal } from "@backend/lib/propostas/repository";
import {
  calculateIncludedExternalAddonCost,
  createExternalAddon,
  listExternalAddonOptions,
  resolveActiveExternalAddonLinks,
  updateExternalAddon,
} from "./repository";

const addonIds: string[] = [];
const clientIds: string[] = [];
const proposalIds: string[] = [];
const serviceIds: string[] = [];
const comboIds: string[] = [];

beforeAll(() => requireTestDatabaseUrl());

afterAll(async () => {
  await prisma.commercialFlowEvent.deleteMany({
    where: { proposalId: { in: proposalIds } },
  });
  await prisma.proposalVersion.deleteMany({
    where: { proposalId: { in: proposalIds } },
  });
  await prisma.proposal.deleteMany({ where: { id: { in: proposalIds } } });
  await prisma.clientFeatureEntitlement.deleteMany({
    where: { externalAddonId: { in: addonIds } },
  });
  await prisma.serviceExternalAddon.deleteMany({
    where: { externalAddonId: { in: addonIds } },
  });
  await prisma.service.deleteMany({ where: { id: { in: serviceIds } } });
  await prisma.comboExternalAddon.deleteMany({
    where: { externalAddonId: { in: addonIds } },
  });
  await prisma.combo.deleteMany({ where: { id: { in: comboIds } } });
  // Feature-068.2: o recurso com histórico de custo é Restrict.
  await prisma.externalAddonCostVersion.deleteMany({
    where: { externalAddonId: { in: addonIds } },
  });
  await prisma.externalAddon.deleteMany({ where: { id: { in: addonIds } } });
  await prisma.client.deleteMany({ where: { id: { in: clientIds } } });
});

async function createAddon(
  overrides: Partial<Parameters<typeof createExternalAddon>[0]> = {},
) {
  const suffix = randomUUID();
  const addon = await createExternalAddon({
    internalName: `Provider ${suffix}`,
    commercialName: `Recurso ${suffix}`,
    slug: `recurso-${suffix}`,
    description: "Recurso comercial de teste",
    provider: "TEST_PROVIDER",
    featureKey: `test.${suffix}`,
    active: true,
    costAmount: 100,
    costCurrency: "BRL",
    exchangeRateToBRL: 1,
    costBillingMode: "PER_CLIENT_MONTHLY",
    targetMarginPercent: 30,
    manualSalePrice: null,
    saleBillingPeriod: "MONTHLY",
    ...overrides,
  });
  addonIds.push(addon.id);
  return addon;
}

describe("catálogo de recursos externos", () => {
  it("preserva preço manual ao editar custo e recalcula somente o sugerido", async () => {
    const addon = await createAddon({ manualSalePrice: 200 });

    const updated = await updateExternalAddon(addon.id, { costAmount: 120 });

    expect(updated.suggestedPrice).toBe(171.43);
    expect(updated.manualSalePrice).toBe(200);
    expect(updated.salePrice).toBe(200);
  });

  it("converte INCLUDED em custo e mantém OPTIONAL separado", async () => {
    const addon = await createAddon();
    const included = await calculateIncludedExternalAddonCost(
      [{ externalAddonId: addon.id, saleMode: "INCLUDED", quantity: 2 }],
      "marketing",
    );
    const optional = await calculateIncludedExternalAddonCost(
      [{ externalAddonId: addon.id, saleMode: "OPTIONAL", quantity: 2 }],
      "marketing",
    );

    expect(included).toBe(200);
    expect(optional).toBe(0);
  });

  it("não aceita addon de outro tenant e não expõe custo nas opções comerciais", async () => {
    const suffix = randomUUID();
    const foreign = await prisma.externalAddon.create({
      data: {
        tenantId: `tenant-${suffix}`,
        space: "marketing",
        internalName: "Foreign",
        commercialName: "Foreign",
        slug: `foreign-${suffix}`,
        provider: "FOREIGN",
        featureKey: `foreign.${suffix}`,
        costAmount: 10,
        costCurrency: "BRL",
        exchangeRateToBRL: 1,
        costBillingMode: "PER_CLIENT_MONTHLY",
        targetMarginPercent: 10,
        suggestedPrice: 11.11,
        saleBillingPeriod: "MONTHLY",
      },
    });
    addonIds.push(foreign.id);

    await expect(
      resolveActiveExternalAddonLinks(
        [{ externalAddonId: foreign.id, saleMode: "INCLUDED" }],
        "marketing",
      ),
    ).rejects.toThrow(/não existe neste espaço|nao existe neste espaco/i);

    const own = await createAddon();
    const option = (await listExternalAddonOptions()).find(
      (item) => item.id === own.id,
    );
    expect(option).toEqual(
      expect.objectContaining({ id: own.id, featureKey: own.featureKey }),
    );
    expect(option).not.toHaveProperty("costAmount");
    expect(option).not.toHaveProperty("targetMarginPercent");
    expect(option).not.toHaveProperty("exchangeRateToBRL");
  });

  it("addon inativo não pode ser ligado a uma nova venda", async () => {
    const addon = await createAddon({ active: false });
    await expect(
      resolveActiveExternalAddonLinks(
        [{ externalAddonId: addon.id, saleMode: "OPTIONAL" }],
        "marketing",
      ),
    ).rejects.toThrow(/inativo/i);
  });

  it("proposta preserva addon opcional sem expor custo ou margem", async () => {
    const addon = await createAddon({ manualSalePrice: 250 });
    const client = await prisma.client.create({
      data: {
        tenantId: "leadforge",
        space: "marketing",
        companyName: `Cliente ${randomUUID()}`,
        contactName: "Responsável",
        personType: "PJ",
        cpfCnpj: "11222333000181",
        email: `cliente-${randomUUID()}@example.com`,
        whatsapp: "51999999999",
      },
    });
    clientIds.push(client.id);

    const proposal = await createProposal({
      title: "Proposta com recurso externo",
      clientId: client.id,
      items: [{ kind: "addon", refId: addon.id }],
    });
    proposalIds.push(proposal.id);

    expect(proposal.items).toEqual([
      expect.objectContaining({
        kind: "addon",
        refId: addon.id,
        name: addon.commercialName,
        price: 250,
        featureKey: addon.featureKey,
        sourceType: "DIRECT",
      }),
    ]);
    const serialized = JSON.stringify(proposal.items);
    expect(serialized).not.toContain("costAmount");
    expect(serialized).not.toContain("targetMarginPercent");
    expect(serialized).not.toContain("exchangeRateToBRL");
  });

  it("serviço inclui somente vínculos INCLUDED no snapshot da proposta", async () => {
    const included = await createAddon();
    const optional = await createAddon();
    const service = await prisma.service.create({
      data: {
        tenantId: "leadforge",
        space: "marketing",
        name: `Serviço ${randomUUID()}`,
        idealPrice: 1500,
        externalAddons: {
          create: [
            {
              tenantId: "leadforge",
              space: "marketing",
              externalAddonId: included.id,
              saleMode: "INCLUDED",
              quantity: 1,
            },
            {
              tenantId: "leadforge",
              space: "marketing",
              externalAddonId: optional.id,
              saleMode: "OPTIONAL",
              quantity: 1,
            },
          ],
        },
      },
    });
    serviceIds.push(service.id);
    const client = await prisma.client.create({
      data: {
        tenantId: "leadforge",
        space: "marketing",
        companyName: `Cliente ${randomUUID()}`,
        contactName: "Responsável",
        personType: "PJ",
        cpfCnpj: "11222333000181",
        email: `cliente-${randomUUID()}@example.com`,
        whatsapp: "51999999999",
      },
    });
    clientIds.push(client.id);

    const proposal = await createProposal({
      title: "Serviço com recurso incluído",
      clientId: client.id,
      items: [{ kind: "service", refId: service.id }],
    });
    proposalIds.push(proposal.id);

    expect(proposal.items[0].price).toBe(1500);
    expect(proposal.items[0].includedAddons).toEqual([
      expect.objectContaining({
        externalAddonId: included.id,
        saleMode: "INCLUDED",
        sourceType: "SERVICE",
      }),
    ]);
    expect(JSON.stringify(proposal.items)).not.toContain(optional.id);
  });

  it("combo preserva recurso externo incluído sem duplicar o catálogo", async () => {
    const addon = await createAddon();
    const combo = await prisma.combo.create({
      data: {
        tenantId: "leadforge",
        space: "marketing",
        name: `Combo ${randomUUID()}`,
        idealPrice: 2000,
        externalAddons: {
          create: {
            tenantId: "leadforge",
            space: "marketing",
            externalAddonId: addon.id,
            saleMode: "INCLUDED",
            quantity: 1,
          },
        },
      },
    });
    comboIds.push(combo.id);
    const client = await prisma.client.create({
      data: {
        tenantId: "leadforge",
        space: "marketing",
        companyName: `Cliente ${randomUUID()}`,
        contactName: "Responsável",
        personType: "PJ",
        cpfCnpj: "11222333000181",
        email: `cliente-${randomUUID()}@example.com`,
        whatsapp: "51999999999",
      },
    });
    clientIds.push(client.id);

    const proposal = await createProposal({
      title: "Combo com recurso incluído",
      clientId: client.id,
      items: [{ kind: "combo", refId: combo.id }],
    });
    proposalIds.push(proposal.id);

    expect(proposal.items[0].includedAddons).toEqual([
      expect.objectContaining({
        externalAddonId: addon.id,
        sourceType: "COMBO",
        sourceId: combo.id,
      }),
    ]);
    expect(await prisma.externalAddon.count({ where: { id: addon.id } })).toBe(
      1,
    );
  });
});
