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

import type { ExternalAddon } from "@prisma/client";
import { prisma } from "@backend/lib/prisma";
import { requireTestDatabaseUrl } from "../../../../test/guard-database";
import {
  cancelContract,
  createContract,
} from "@backend/lib/contratos/repository";
import { createProposal } from "@backend/lib/propostas/repository";
import {
  BOLTEN_CATALOG,
  type BoltenFeatureKey,
  ensureBoltenExternalAddons,
} from "./bolten-catalog";
import { getExternalAddonCapacityMetrics } from "./capacity-metrics";
import {
  hasActiveFeatureEntitlement,
  syncContractFeatureEntitlements,
} from "./entitlements";
import { updateExternalAddon } from "./repository";

/**
 * Catálogo Bolten → combo → proposta → contrato assinado → entitlement →
 * custo. As chaves `bolten.*` são fixas e únicas por tenant/espaço, então este
 * arquivo é o único dono delas no banco de teste e limpa o que sobrar.
 */

const SCOPE = { tenantId: "leadforge", space: "marketing" };
const BOLTEN_KEYS = BOLTEN_CATALOG.map((entry) => entry.featureKey);
/** Linhas semeadas pela migration 20260913144500 — não podem mudar. */
const MIGRATION_ADDON_IDS = [
  "external-addon-postiz-social-publishing",
  "external-addon-umami-analytics",
];

const created = {
  clients: [] as string[],
  combos: [] as string[],
  proposals: [] as string[],
  contracts: [] as string[],
  templates: [] as string[],
  tenants: [] as string[],
};

async function purgeBoltenAddons(tenantIds: string[]): Promise<void> {
  const addons = await prisma.externalAddon.findMany({
    where: { tenantId: { in: tenantIds }, featureKey: { in: BOLTEN_KEYS } },
    select: { id: true },
  });
  const ids = addons.map((addon) => addon.id);
  if (ids.length === 0) return;
  await prisma.clientFeatureEntitlement.deleteMany({
    where: { externalAddonId: { in: ids } },
  });
  await prisma.comboExternalAddon.deleteMany({
    where: { externalAddonId: { in: ids } },
  });
  await prisma.serviceExternalAddon.deleteMany({
    where: { externalAddonId: { in: ids } },
  });
  // Feature-068.2: o recurso com histórico de custo é Restrict.
  await prisma.externalAddonCostVersion.deleteMany({
    where: { externalAddonId: { in: ids } },
  });
  await prisma.externalAddon.deleteMany({ where: { id: { in: ids } } });
}

beforeAll(async () => {
  requireTestDatabaseUrl();
  await purgeBoltenAddons([SCOPE.tenantId]);
});

afterEach(async () => {
  await prisma.clientFeatureEntitlement.deleteMany({
    where: { contractId: { in: created.contracts } },
  });
  await prisma.commercialFlowEvent.deleteMany({
    where: {
      OR: [
        { contractId: { in: created.contracts } },
        { proposalId: { in: created.proposals } },
      ],
    },
  });
  await prisma.contractVersion.deleteMany({
    where: { contractId: { in: created.contracts } },
  });
  await prisma.contract.deleteMany({
    where: { id: { in: created.contracts } },
  });
  await prisma.proposalVersion.deleteMany({
    where: { proposalId: { in: created.proposals } },
  });
  await prisma.proposal.deleteMany({
    where: { id: { in: created.proposals } },
  });
  await prisma.contractTemplate.deleteMany({
    where: { id: { in: created.templates } },
  });
  await prisma.combo.deleteMany({ where: { id: { in: created.combos } } });
  await purgeBoltenAddons([SCOPE.tenantId, ...created.tenants]);
  await prisma.client.deleteMany({ where: { id: { in: created.clients } } });
  for (const list of Object.values(created)) list.length = 0;
});

/** Seed do catálogo + ativação pelo admin (o seed cria inativo). */
async function activeBoltenAddons(): Promise<
  Map<BoltenFeatureKey, ExternalAddon>
> {
  await ensureBoltenExternalAddons(prisma, SCOPE);
  await prisma.externalAddon.updateMany({
    where: { ...SCOPE, featureKey: { in: BOLTEN_KEYS } },
    data: { active: true },
  });
  const rows = await prisma.externalAddon.findMany({
    where: { ...SCOPE, featureKey: { in: BOLTEN_KEYS } },
  });
  return new Map(rows.map((row) => [row.featureKey as BoltenFeatureKey, row]));
}

interface ComboLink {
  featureKey: BoltenFeatureKey;
  saleMode: "INCLUDED" | "OPTIONAL";
  quantity: number;
}

/** Combo com ferramentas Bolten vendido numa proposta e contrato ASSINADO. */
async function signedContractFromCombo(
  addons: Map<BoltenFeatureKey, ExternalAddon>,
  links: ComboLink[],
  lineQuantity = 1,
) {
  const suffix = randomUUID();
  const client = await prisma.client.create({
    data: {
      ...SCOPE,
      companyName: `Cliente Bolten ${suffix}`,
      contactName: "Responsável",
      personType: "PJ",
      cpfCnpj: "11222333000181",
      email: `bolten-${suffix}@example.com`,
      whatsapp: "51999999999",
    },
  });
  created.clients.push(client.id);
  const combo = await prisma.combo.create({
    data: {
      ...SCOPE,
      name: `Combo Bolten ${suffix}`,
      idealPrice: 500,
      externalAddons: {
        create: links.map((link) => ({
          ...SCOPE,
          externalAddonId: addons.get(link.featureKey)!.id,
          saleMode: link.saleMode,
          quantity: link.quantity,
        })),
      },
    },
  });
  created.combos.push(combo.id);
  const proposal = await createProposal({
    title: "Proposta Bolten",
    clientId: client.id,
    items: [{ kind: "combo", refId: combo.id, quantity: lineQuantity }],
  });
  created.proposals.push(proposal.id);
  await prisma.proposal.update({
    where: { id: proposal.id },
    data: { status: "ACCEPTED" },
  });
  const template = await prisma.contractTemplate.create({
    data: {
      tenantId: SCOPE.tenantId,
      name: `Template ${suffix}`,
      content: "Contrato de {{CONTRATANTE_NOME}} para {{OBJETO_SERVICO}}.",
    },
  });
  created.templates.push(template.id);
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
  created.contracts.push(contract.id);
  await prisma.contract.update({
    where: { id: contract.id },
    data: { status: "SIGNED" },
  });
  return { client, combo, proposal, contract };
}

describe("catálogo Bolten no banco", () => {
  it("seed idempotente: um registro por featureKey, por tenant/espaço", async () => {
    const tenantId = `tenant-bolten-${randomUUID()}`;
    created.tenants.push(tenantId);
    const scope = { tenantId, space: "marketing" };

    const first = await ensureBoltenExternalAddons(prisma, scope);
    const second = await ensureBoltenExternalAddons(prisma, scope);

    expect([...first.created].sort()).toEqual([...BOLTEN_KEYS].sort());
    expect(second.created).toEqual([]);
    expect(second.existing).toHaveLength(BOLTEN_KEYS.length);
    const rows = await prisma.externalAddon.groupBy({
      by: ["featureKey"],
      where: scope,
      _count: { _all: true },
    });
    expect(rows).toHaveLength(BOLTEN_KEYS.length);
    expect(rows.every((row) => row._count._all === 1)).toBe(true);

    // Outro tenant não "herda" o catálogo: cria o seu.
    const leadforge = await ensureBoltenExternalAddons(prisma, SCOPE);
    expect(leadforge.existing).toEqual([]);
  });

  it("seed grava custo de Repasse, inativo, e não toca Postiz/Umami", async () => {
    const before = await prisma.externalAddon.findMany({
      where: { id: { in: MIGRATION_ADDON_IDS } },
      orderBy: { id: "asc" },
    });

    await ensureBoltenExternalAddons(prisma, SCOPE);

    const after = await prisma.externalAddon.findMany({
      where: { id: { in: MIGRATION_ADDON_IDS } },
      orderBy: { id: "asc" },
    });
    expect(after).toEqual(before);

    const crm = await prisma.externalAddon.findFirstOrThrow({
      where: { ...SCOPE, featureKey: "bolten.crm" },
    });
    expect(crm).toMatchObject({
      provider: "BOLTEN",
      active: false,
      costBillingMode: "PER_UNIT_MONTHLY",
      costCurrency: "BRL",
      capacityUnit: null,
    });
    expect(Number(crm.costAmount)).toBe(20);
  });

  it("seed não sobrescreve custo ajustado pelo admin", async () => {
    await ensureBoltenExternalAddons(prisma, SCOPE);
    await prisma.externalAddon.updateMany({
      where: { ...SCOPE, featureKey: "bolten.crm" },
      data: { costAmount: 25, active: true },
    });

    await ensureBoltenExternalAddons(prisma, SCOPE);

    const crm = await prisma.externalAddon.findFirstOrThrow({
      where: { ...SCOPE, featureKey: "bolten.crm" },
    });
    expect(Number(crm.costAmount)).toBe(25);
    expect(crm.active).toBe(true);
  });

  it("edição pela tela muda custo, mas não a capability nem a forma de cobrança", async () => {
    const addons = await activeBoltenAddons();
    const crm = addons.get("bolten.crm")!;

    await expect(
      updateExternalAddon(crm.id, { featureKey: "bolten.social" }),
    ).rejects.toThrow(/nao pode ser alterada/);
    await expect(
      updateExternalAddon(crm.id, {
        featureKey: "crm.vendas",
        provider: "OUTRO",
      }),
    ).rejects.toThrow(/nao pode ser alterada/);
    await expect(
      updateExternalAddon(crm.id, { costBillingMode: "PER_CLIENT_MONTHLY" }),
    ).rejects.toThrow(/por usuário/);

    const updated = await updateExternalAddon(crm.id, { costAmount: 22 });
    expect(updated.featureKey).toBe("bolten.crm");
    expect(updated.costAmount).toBe(22);
  });
});

describe("entitlements Bolten a partir do contrato assinado", () => {
  it("gera direito por ferramenta INCLUDED com quantidade, cliente, tenant e contrato corretos", async () => {
    const addons = await activeBoltenAddons();
    const { client, combo, proposal, contract } = await signedContractFromCombo(
      addons,
      [
        { featureKey: "bolten.crm", saleMode: "INCLUDED", quantity: 3 },
        { featureKey: "bolten.ai_agent", saleMode: "INCLUDED", quantity: 1 },
        // Opcional não vem no combo: é vendido como linha própria.
        { featureKey: "bolten.social", saleMode: "OPTIONAL", quantity: 1 },
      ],
    );

    expect(contract.externalAddonsSnapshot).toHaveLength(2);
    expect(contract.externalAddonsSnapshot).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          featureKey: "bolten.crm",
          sourceType: "COMBO",
          sourceId: combo.id,
          saleMode: "INCLUDED",
          quantity: 3,
        }),
        expect.objectContaining({
          featureKey: "bolten.ai_agent",
          sourceType: "COMBO",
          sourceId: combo.id,
          quantity: 1,
        }),
      ]),
    );

    expect(
      await syncContractFeatureEntitlements(contract.id, "marketing"),
    ).toBe(2);
    expect(
      await syncContractFeatureEntitlements(contract.id, "marketing"),
    ).toBe(2);

    const rows = await prisma.clientFeatureEntitlement.findMany({
      where: { contractId: contract.id },
      orderBy: { featureKey: "asc" },
    });
    const { startDate } = await prisma.contract.findUniqueOrThrow({
      where: { id: contract.id },
      select: { startDate: true },
    });
    expect(rows).toHaveLength(2);
    expect(
      rows.map((row) => ({
        tenantId: row.tenantId,
        space: row.space,
        clientId: row.clientId,
        contractId: row.contractId,
        proposalId: row.proposalId,
        externalAddonId: row.externalAddonId,
        featureKey: row.featureKey,
        sourceType: row.sourceType,
        sourceId: row.sourceId,
        quantity: Number(row.quantity),
        active: row.active,
        endedAt: row.endedAt,
        startedAt: row.startedAt.toISOString(),
        attributedMonthlyPrice: Number(row.attributedMonthlyPrice),
      })),
    ).toEqual([
      {
        ...SCOPE,
        clientId: client.id,
        contractId: contract.id,
        proposalId: proposal.id,
        externalAddonId: addons.get("bolten.ai_agent")!.id,
        featureKey: "bolten.ai_agent",
        sourceType: "COMBO",
        sourceId: combo.id,
        quantity: 1,
        active: true,
        endedAt: null,
        startedAt: startDate.toISOString(),
        attributedMonthlyPrice: 85.71, // 60 / (1 - 0,30)
      },
      {
        ...SCOPE,
        clientId: client.id,
        contractId: contract.id,
        proposalId: proposal.id,
        externalAddonId: addons.get("bolten.crm")!.id,
        featureKey: "bolten.crm",
        sourceType: "COMBO",
        sourceId: combo.id,
        quantity: 3,
        active: true,
        endedAt: null,
        startedAt: startDate.toISOString(),
        attributedMonthlyPrice: 85.71, // 3 × 20 / (1 - 0,30)
      },
    ]);

    for (const [featureKey, expected] of [
      ["bolten.crm", true],
      ["bolten.ai_agent", true],
      ["bolten.social", false],
      ["bolten.conversions", false],
    ] as const) {
      expect(
        await hasActiveFeatureEntitlement(client.id, featureKey, "marketing"),
      ).toBe(expected);
    }
  });

  it("quantidade da linha multiplica os usuários; mudar o combo depois não altera o contratado", async () => {
    const addons = await activeBoltenAddons();
    const { combo, contract } = await signedContractFromCombo(
      addons,
      [{ featureKey: "bolten.crm", saleMode: "INCLUDED", quantity: 3 }],
      2,
    );
    await syncContractFeatureEntitlements(contract.id, "marketing");

    await prisma.comboExternalAddon.updateMany({
      where: { comboId: combo.id },
      data: { quantity: 10 },
    });
    await syncContractFeatureEntitlements(contract.id, "marketing");

    const row = await prisma.clientFeatureEntitlement.findFirstOrThrow({
      where: { contractId: contract.id },
    });
    expect(Number(row.quantity)).toBe(6);
  });

  it("espaço errado não gera entitlement", async () => {
    const addons = await activeBoltenAddons();
    const { contract } = await signedContractFromCombo(addons, [
      { featureKey: "bolten.crm", saleMode: "INCLUDED", quantity: 2 },
    ]);

    expect(
      await syncContractFeatureEntitlements(contract.id, "outro-espaco"),
    ).toBe(0);
    expect(
      await prisma.clientFeatureEntitlement.count({
        where: { contractId: contract.id },
      }),
    ).toBe(0);
  });

  it("custo só conta com projeto vinculado; cancelamento encerra sem apagar e reprocessar não reativa", async () => {
    const addons = await activeBoltenAddons();
    const crm = addons.get("bolten.crm")!;
    const { client, contract } = await signedContractFromCombo(addons, [
      { featureKey: "bolten.crm", saleMode: "INCLUDED", quantity: 3 },
    ]);
    await syncContractFeatureEntitlements(contract.id, "marketing");

    const unlinked = await getExternalAddonCapacityMetrics(crm.id, "marketing");
    expect(unlinked?.activeClientCount).toBe(0);
    expect(unlinked?.costBRL).toBe(0);

    await prisma.clientIntegration.create({
      data: {
        ...SCOPE,
        clientId: client.id,
        platform: "BOLTEN",
        externalId: randomUUID(),
        status: "CONNECTED",
      },
    });
    const linked = await getExternalAddonCapacityMetrics(crm.id, "marketing");
    expect(linked).toMatchObject({
      activeClientCount: 1,
      usedUnits: 3,
      unitCostBRL: 20,
      costBRL: 60,
      addonRevenue: 85.71,
      grossProfit: 25.71,
    });

    await cancelContract(contract.id, { spaceOverride: "marketing" });
    expect(
      await syncContractFeatureEntitlements(contract.id, "marketing"),
    ).toBe(0);

    const historical = await prisma.clientFeatureEntitlement.findMany({
      where: { contractId: contract.id },
    });
    expect(historical).toHaveLength(1);
    expect(historical[0].active).toBe(false);
    expect(historical[0].endedAt).toBeInstanceOf(Date);
    expect(Number(historical[0].quantity)).toBe(3);
    expect(
      await hasActiveFeatureEntitlement(client.id, "bolten.crm", "marketing"),
    ).toBe(false);

    const cancelled = await getExternalAddonCapacityMetrics(
      crm.id,
      "marketing",
    );
    expect(cancelled?.activeClientCount).toBe(0);
    expect(cancelled?.costBRL).toBe(0);
  });
});
