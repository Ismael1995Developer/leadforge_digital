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

import { prisma } from "@backend/lib/prisma";
import type { Prisma } from "@prisma/client";
import { requireTestDatabaseUrl } from "../../../../test/guard-database";
import {
  cancelContract,
  createContract,
} from "@backend/lib/contratos/repository";
import { createProposal } from "@backend/lib/propostas/repository";
import {
  extractExternalAddonSnapshots,
  hasActiveFeatureEntitlement,
  syncContractFeatureEntitlements,
} from "./entitlements";

const createdContractIds: string[] = [];
const createdClientIds: string[] = [];
const createdAddonIds: string[] = [];
const createdProposalIds: string[] = [];
const createdTemplateIds: string[] = [];

beforeAll(() => requireTestDatabaseUrl());

afterEach(async () => {
  await prisma.commercialFlowEvent.deleteMany({
    where: { contractId: { in: createdContractIds } },
  });
  await prisma.clientFeatureEntitlement.deleteMany({
    where: { contractId: { in: createdContractIds } },
  });
  await prisma.contractVersion.deleteMany({
    where: { contractId: { in: createdContractIds } },
  });
  await prisma.contract.deleteMany({
    where: { id: { in: createdContractIds } },
  });
  await prisma.proposalVersion.deleteMany({
    where: { proposalId: { in: createdProposalIds } },
  });
  await prisma.commercialFlowEvent.deleteMany({
    where: { proposalId: { in: createdProposalIds } },
  });
  await prisma.proposal.deleteMany({
    where: { id: { in: createdProposalIds } },
  });
  await prisma.contractTemplate.deleteMany({
    where: { id: { in: createdTemplateIds } },
  });
  await prisma.externalAddon.deleteMany({
    where: { id: { in: createdAddonIds } },
  });
  await prisma.client.deleteMany({ where: { id: { in: createdClientIds } } });
  createdContractIds.length = 0;
  createdClientIds.length = 0;
  createdAddonIds.length = 0;
  createdProposalIds.length = 0;
  createdTemplateIds.length = 0;
});

async function fixture(tenantId = "leadforge") {
  const suffix = randomUUID();
  const client = await prisma.client.create({
    data: {
      tenantId,
      space: "marketing",
      companyName: `Entitlement ${suffix}`,
    },
  });
  const addon = await prisma.externalAddon.create({
    data: {
      tenantId,
      space: "marketing",
      internalName: "Umami",
      commercialName: "Analytics de Tráfego e Performance",
      slug: `analytics-${suffix}`,
      provider: "UMAMI",
      featureKey: `analytics.${suffix}`,
      costAmount: 10,
      costCurrency: "BRL",
      exchangeRateToBRL: 1,
      costBillingMode: "PER_CLIENT_MONTHLY",
      targetMarginPercent: 20,
      suggestedPrice: 12.5,
      saleBillingPeriod: "MONTHLY",
    },
  });
  const snapshots = extractExternalAddonSnapshots([
    {
      kind: "service",
      refId: `service-${suffix}`,
      name: "Gestão de Tráfego",
      price: 1000,
      quantity: 1,
      includedAddons: [
        {
          externalAddonId: addon.id,
          commercialName: addon.commercialName,
          featureKey: addon.featureKey,
          sourceType: "SERVICE",
          sourceId: `service-${suffix}`,
          saleMode: "INCLUDED",
          quantity: 1,
          saleBillingPeriod: "MONTHLY",
        },
      ],
    },
  ]);
  const contract = await prisma.contract.create({
    data: {
      tenantId,
      space: "marketing",
      clientId: client.id,
      title: `Contrato ${suffix}`,
      duration: "MONTHLY",
      startDate: new Date(),
      endDate: new Date(Date.now() + 30 * 86_400_000),
      content: "Contrato de teste",
      status: "SIGNED",
      externalAddonsSnapshot: snapshots as unknown as Prisma.InputJsonValue,
    },
  });
  createdClientIds.push(client.id);
  createdAddonIds.push(addon.id);
  createdContractIds.push(contract.id);
  return { client, addon, contract, snapshots };
}

describe("entitlement por contrato", () => {
  it("soma quantidades quando a mesma origem aparece em mais de uma linha", () => {
    const included = {
      externalAddonId: "addon-1",
      commercialName: "Recurso externo",
      featureKey: "feature.test",
      sourceType: "SERVICE" as const,
      sourceId: "service-1",
      saleMode: "INCLUDED" as const,
      quantity: 1,
      saleBillingPeriod: "MONTHLY" as const,
    };
    const snapshots = extractExternalAddonSnapshots([
      {
        kind: "service",
        refId: "service-1",
        name: "Servico",
        price: 100,
        quantity: 2,
        includedAddons: [included],
      },
      {
        kind: "service",
        refId: "service-1",
        name: "Servico adicional",
        price: 100,
        quantity: 3,
        includedAddons: [included],
      },
    ]);

    expect(snapshots).toEqual([{ ...included, quantity: 5 }]);
  });

  it("contrato ativo gera acesso idempotente e cancelamento encerra sem apagar", async () => {
    const { client, addon, contract, snapshots } = await fixture();
    expect(snapshots).toHaveLength(1);

    await syncContractFeatureEntitlements(contract.id, "marketing");
    await syncContractFeatureEntitlements(contract.id, "marketing");

    expect(
      await hasActiveFeatureEntitlement(
        client.id,
        addon.featureKey,
        "marketing",
      ),
    ).toBe(true);
    expect(
      await prisma.clientFeatureEntitlement.count({
        where: { contractId: contract.id },
      }),
    ).toBe(1);

    await cancelContract(contract.id, { spaceOverride: "marketing" });

    const historical = await prisma.clientFeatureEntitlement.findFirstOrThrow({
      where: { contractId: contract.id },
    });
    expect(historical.active).toBe(false);
    expect(historical.endedAt).toBeInstanceOf(Date);
    expect(
      await hasActiveFeatureEntitlement(
        client.id,
        addon.featureKey,
        "marketing",
      ),
    ).toBe(false);
  });

  it("tenant diferente não concede acesso ao tenant LeadForge", async () => {
    const { client, addon, contract } = await fixture(`tenant-${randomUUID()}`);
    await syncContractFeatureEntitlements(contract.id, "marketing");
    expect(
      await hasActiveFeatureEntitlement(
        client.id,
        addon.featureKey,
        "marketing",
      ),
    ).toBe(false);
  });

  it("criação real do contrato congela os addons da proposta", async () => {
    const suffix = randomUUID();
    const client = await prisma.client.create({
      data: {
        tenantId: "leadforge",
        space: "marketing",
        companyName: `Cliente Contrato ${suffix}`,
        contactName: "Responsável",
        personType: "PJ",
        cpfCnpj: "11222333000181",
        email: `contrato-${suffix}@example.com`,
        whatsapp: "51999999999",
      },
    });
    createdClientIds.push(client.id);
    const addon = await prisma.externalAddon.create({
      data: {
        tenantId: "leadforge",
        space: "marketing",
        internalName: "Postiz",
        commercialName: "Publicação Automatizada em Redes Sociais",
        slug: `postiz-${suffix}`,
        provider: "POSTIZ",
        featureKey: `social.${suffix}`,
        costAmount: 10,
        costCurrency: "BRL",
        exchangeRateToBRL: 1,
        costBillingMode: "PER_CLIENT_MONTHLY",
        targetMarginPercent: 20,
        suggestedPrice: 12.5,
        saleBillingPeriod: "MONTHLY",
      },
    });
    createdAddonIds.push(addon.id);
    const proposal = await createProposal({
      title: "Proposta com Postiz",
      clientId: client.id,
      items: [{ kind: "addon", refId: addon.id }],
    });
    createdProposalIds.push(proposal.id);
    await prisma.proposal.update({
      where: { id: proposal.id },
      data: { status: "ACCEPTED" },
    });
    const template = await prisma.contractTemplate.create({
      data: {
        tenantId: "leadforge",
        name: `Template ${suffix}`,
        content: "Contrato de {{CONTRATANTE_NOME}} para {{OBJETO_SERVICO}}.",
      },
    });
    createdTemplateIds.push(template.id);

    const contract = await createContract(
      {
        proposalId: proposal.id,
        templateId: template.id,
        duration: "MONTHLY",
        startDate: "2026-09-13",
        autoRenew: false,
      },
      undefined,
      "marketing",
    );
    createdContractIds.push(contract.id);

    expect(contract.externalAddonsSnapshot).toEqual([
      expect.objectContaining({
        externalAddonId: addon.id,
        featureKey: addon.featureKey,
        sourceType: "DIRECT",
      }),
    ]);
  });
});
