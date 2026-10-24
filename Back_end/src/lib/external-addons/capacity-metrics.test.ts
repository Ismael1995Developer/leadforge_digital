import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  addonFindFirst: vi.fn(),
  addonFindMany: vi.fn(),
  entitlementFindMany: vi.fn(),
  postizUsage: vi.fn(),
  boltenLinked: vi.fn(),
}));

vi.mock("@backend/lib/prisma", () => ({
  prisma: {
    externalAddon: {
      findFirst: mocks.addonFindFirst,
      findMany: mocks.addonFindMany,
    },
    clientFeatureEntitlement: { findMany: mocks.entitlementFindMany },
  },
}));

vi.mock("@backend/lib/social-publications/postiz-usage", () => ({
  getPostizChannelUsage: mocks.postizUsage,
}));

// O consumo vem do registry (5B.2.4): o Bolten lê os vinculados da plataforma.
vi.mock("@backend/lib/integracoes/bolten-link", () => ({
  listLinkedBoltenClients: mocks.boltenLinked,
  listLinkedClients: (scope: unknown, platform: string) =>
    platform === "BOLTEN" ? mocks.boltenLinked(scope) : Promise.resolve([]),
}));

import { SIGNED_CONTRACT_OR_SITE_PACKAGE } from "./entitlement-origin";
import {
  getExternalAddonCapacityMetrics,
  listCapacityAddonMetrics,
} from "./capacity-metrics";

/** Postiz Pro: US$ 49/mês, câmbio 5,50, 30 canais. */
function addon(overrides: Record<string, unknown> = {}) {
  return {
    id: "addon-postiz",
    provider: "Postiz",
    planName: "Pro",
    commercialName: "Publicação Automatizada em Redes Sociais",
    costAmount: 49,
    costCurrency: "USD",
    exchangeRateToBRL: 5.5,
    costBillingMode: "MONTHLY_FIXED_WITH_CAPACITY",
    capacityUnits: 30,
    capacityUnit: "CHANNEL",
    targetMarginPercent: 30,
    manualSalePrice: null,
    ...overrides,
  };
}

const SPACE = "marketing";

beforeEach(() => {
  vi.clearAllMocks();
  mocks.addonFindFirst.mockResolvedValue(addon());
});

describe("getExternalAddonCapacityMetrics — custo e capacidade", () => {
  it("custo BRL, custo por canal e utilização vêm do banco, nunca fixos", async () => {
    mocks.entitlementFindMany.mockResolvedValue([
      { clientId: "c1", attributedMonthlyPrice: 700 },
      { clientId: "c2", attributedMonthlyPrice: 700 },
    ]);
    const usage = [
      { clientId: "c1", clientName: "Cliente A", channelsUsed: 2 },
      { clientId: "c2", clientName: "Cliente B", channelsUsed: 3 },
    ];

    const metrics = await getExternalAddonCapacityMetrics(
      "addon-postiz",
      SPACE,
      usage,
    );

    expect(metrics?.costBRL).toBe(269.5);
    expect(metrics?.unitCostBRL).toBe(8.98);
    expect(metrics?.usedUnits).toBe(5);
    expect(metrics?.availableUnits).toBe(25);
    expect(metrics?.utilizationPercent).toBe(16.67);
  });

  it("custo alocado por cliente é por canal, não o plano dividido por cliente", async () => {
    mocks.entitlementFindMany.mockResolvedValue([
      { clientId: "c1", attributedMonthlyPrice: 700 },
      { clientId: "c2", attributedMonthlyPrice: 700 },
    ]);

    const metrics = await getExternalAddonCapacityMetrics(
      "addon-postiz",
      SPACE,
      [
        { clientId: "c1", clientName: "Cliente A", channelsUsed: 2 },
        { clientId: "c2", clientName: "Cliente B", channelsUsed: 3 },
      ],
    );

    const a = metrics?.clients.find((c) => c.clientId === "c1");
    const b = metrics?.clients.find((c) => c.clientId === "c2");
    expect(a?.allocatedCost).toBe(17.96); // 2 × 8,98
    expect(b?.allocatedCost).toBe(26.94); // 3 × 8,98
    // Plano / 2 clientes daria 134,75 pra cada — errado de propósito.
    expect(a?.allocatedCost).not.toBe(134.75);
  });

  it("alerta a partir de 80% de utilização e acusa capacidade excedida", async () => {
    mocks.entitlementFindMany.mockResolvedValue([
      { clientId: "c1", attributedMonthlyPrice: 100 },
    ]);

    const near = await getExternalAddonCapacityMetrics("addon-postiz", SPACE, [
      { clientId: "c1", clientName: "Cliente A", channelsUsed: 26 },
    ]);
    expect(near?.utilizationPercent).toBe(86.67);
    expect(near?.nearCapacity).toBe(true);
    expect(near?.overCapacity).toBe(false);

    const over = await getExternalAddonCapacityMetrics("addon-postiz", SPACE, [
      { clientId: "c1", clientName: "Cliente A", channelsUsed: 31 },
    ]);
    expect(over?.overCapacity).toBe(true);
    expect(over?.availableUnits).toBe(0);
  });

  it("capacidade zero não divide por zero", async () => {
    mocks.addonFindFirst.mockResolvedValue(addon({ capacityUnits: 0 }));
    mocks.entitlementFindMany.mockResolvedValue([
      { clientId: "c1", attributedMonthlyPrice: 100 },
    ]);

    const metrics = await getExternalAddonCapacityMetrics(
      "addon-postiz",
      SPACE,
      [{ clientId: "c1", clientName: "Cliente A", channelsUsed: 2 }],
    );

    expect(metrics?.unitCostBRL).toBe(0);
    expect(metrics?.utilizationPercent).toBe(0);
    expect(Number.isFinite(metrics?.grossProfit ?? NaN)).toBe(true);
  });
});

describe("getExternalAddonCapacityMetrics — clientes ativos", () => {
  it("exige as DUAS pontas: entitlement ativo E vínculo operacional", async () => {
    mocks.entitlementFindMany.mockResolvedValue([
      { clientId: "com-contrato-e-vinculo", attributedMonthlyPrice: 700 },
      { clientId: "so-contrato", attributedMonthlyPrice: 700 },
    ]);

    const metrics = await getExternalAddonCapacityMetrics(
      "addon-postiz",
      SPACE,
      [
        {
          clientId: "com-contrato-e-vinculo",
          clientName: "Cliente A",
          channelsUsed: 2,
        },
        // Vinculado no Postiz mas SEM entitlement — não conta.
        { clientId: "so-vinculo", clientName: "Cliente C", channelsUsed: 4 },
      ],
    );

    expect(metrics?.activeClientCount).toBe(1);
    expect(metrics?.clients.map((c) => c.clientId)).toEqual([
      "com-contrato-e-vinculo",
    ]);
    // Canais de quem não tem direito não consomem capacidade contabilizada.
    expect(metrics?.usedUnits).toBe(2);
  });

  it("contrato cancelado/não assinado não entra — a query já filtra SIGNED", async () => {
    mocks.entitlementFindMany.mockResolvedValue([]);

    const metrics = await getExternalAddonCapacityMetrics(
      "addon-postiz",
      SPACE,
      [{ clientId: "c1", clientName: "Cliente A", channelsUsed: 2 }],
    );

    expect(metrics?.activeClientCount).toBe(0);
    expect(metrics?.addonRevenue).toBe(0);
    expect(mocks.entitlementFindMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          active: true,
          // Só contrato ASSINADO e vivo — ou a compra self-service (4E.7).
          AND: [SIGNED_CONTRACT_OR_SITE_PACKAGE],
          client: { deletedAt: null },
        }),
      }),
    );
  });

  it("soma receita de múltiplas origens do mesmo cliente sem contar o cliente duas vezes", async () => {
    mocks.entitlementFindMany.mockResolvedValue([
      { clientId: "c1", attributedMonthlyPrice: 200 },
      { clientId: "c1", attributedMonthlyPrice: 150 },
    ]);

    const metrics = await getExternalAddonCapacityMetrics(
      "addon-postiz",
      SPACE,
      [{ clientId: "c1", clientName: "Cliente A", channelsUsed: 2 }],
    );

    expect(metrics?.activeClientCount).toBe(1);
    expect(metrics?.addonRevenue).toBe(350);
  });
});

describe("getExternalAddonCapacityMetrics — receita, lucro e margem", () => {
  it("receita vem do snapshot do contrato; lucro e margem saem dela", async () => {
    mocks.entitlementFindMany.mockResolvedValue([
      { clientId: "c1", attributedMonthlyPrice: 200 },
      { clientId: "c2", attributedMonthlyPrice: 200 },
      { clientId: "c3", attributedMonthlyPrice: 200 },
      { clientId: "c4", attributedMonthlyPrice: 200 },
      { clientId: "c5", attributedMonthlyPrice: 200 },
      { clientId: "c6", attributedMonthlyPrice: 200 },
      { clientId: "c7", attributedMonthlyPrice: 200 },
    ]);
    const usage = Array.from({ length: 7 }, (_, index) => ({
      clientId: `c${index + 1}`,
      clientName: `Cliente ${index + 1}`,
      channelsUsed: 2,
    }));

    const metrics = await getExternalAddonCapacityMetrics(
      "addon-postiz",
      SPACE,
      usage,
    );

    expect(metrics?.activeClientCount).toBe(7);
    expect(metrics?.usedUnits).toBe(14);
    expect(metrics?.utilizationPercent).toBe(46.67);
    expect(metrics?.addonRevenue).toBe(1400);
    expect(metrics?.grossProfit).toBe(1130.5); // 1400 - 269,50
    expect(metrics?.effectiveMarginPercent).toBe(80.75);
  });

  it("entitlement sem receita apurada é contado, não inventado", async () => {
    mocks.entitlementFindMany.mockResolvedValue([
      { clientId: "c1", attributedMonthlyPrice: null },
      { clientId: "c2", attributedMonthlyPrice: 500 },
    ]);

    const metrics = await getExternalAddonCapacityMetrics(
      "addon-postiz",
      SPACE,
      [
        { clientId: "c1", clientName: "Cliente A", channelsUsed: 2 },
        { clientId: "c2", clientName: "Cliente B", channelsUsed: 2 },
      ],
    );

    expect(metrics?.entitlementsWithoutRevenue).toBe(1);
    expect(metrics?.addonRevenue).toBe(500);
    expect(
      metrics?.clients.find((c) => c.clientId === "c1")?.attributedRevenue,
    ).toBeNull();
  });

  it("prejuízo aparece como lucro bruto negativo, sem quebrar a margem", async () => {
    mocks.entitlementFindMany.mockResolvedValue([
      { clientId: "c1", attributedMonthlyPrice: 100 },
    ]);

    const metrics = await getExternalAddonCapacityMetrics(
      "addon-postiz",
      SPACE,
      [{ clientId: "c1", clientName: "Cliente A", channelsUsed: 2 }],
    );

    expect(metrics?.grossProfit).toBe(-169.5);
    expect(metrics?.effectiveMarginPercent).toBe(-169.5);
  });

  it("nenhum segredo de fornecedor aparece no DTO", async () => {
    mocks.entitlementFindMany.mockResolvedValue([
      { clientId: "c1", attributedMonthlyPrice: 700 },
    ]);

    const metrics = await getExternalAddonCapacityMetrics(
      "addon-postiz",
      SPACE,
      [{ clientId: "c1", clientName: "Cliente A", channelsUsed: 2 }],
    );

    expect(JSON.stringify(metrics)).not.toMatch(
      /apiKey|api_key|authorization|secret|token|POSTIZ_API_KEY/i,
    );
  });

  it("add-on inexistente no espaço devolve null", async () => {
    mocks.addonFindFirst.mockResolvedValue(null);

    await expect(
      getExternalAddonCapacityMetrics("addon-x", SPACE),
    ).resolves.toBeNull();
  });
});

describe("listCapacityAddonMetrics", () => {
  it("lista somente assinaturas com teto de capacidade", async () => {
    mocks.addonFindMany.mockResolvedValue([{ id: "addon-postiz" }]);
    mocks.entitlementFindMany.mockResolvedValue([]);
    mocks.postizUsage.mockResolvedValue([]);

    const metrics = await listCapacityAddonMetrics(SPACE);

    expect(mocks.addonFindMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          costBillingMode: "MONTHLY_FIXED_WITH_CAPACITY",
        }),
      }),
    );
    expect(metrics).toHaveLength(1);
  });

  it("resolve o consumo pelo provedor Postiz quando não há override", async () => {
    mocks.addonFindMany.mockResolvedValue([{ id: "addon-postiz" }]);
    mocks.entitlementFindMany.mockResolvedValue([
      { clientId: "c1", attributedMonthlyPrice: 700 },
    ]);
    mocks.postizUsage.mockResolvedValue([
      { clientId: "c1", clientName: "Cliente A", channelsUsed: 2 },
    ]);

    const [metrics] = await listCapacityAddonMetrics(SPACE);

    expect(mocks.postizUsage).toHaveBeenCalledWith({
      tenantId: "leadforge",
      space: SPACE,
    });
    expect(metrics.usedUnits).toBe(2);
  });
});

describe("getExternalAddonCapacityMetrics — Bolten (Repasse)", () => {
  /** CRM: R$ 20 por usuário/mês, sem plano nem teto. */
  function boltenAddon(overrides: Record<string, unknown> = {}) {
    return addon({
      id: "addon-bolten-crm",
      provider: "BOLTEN",
      planName: null,
      commercialName: "CRM (por usuário)",
      costAmount: 20,
      costCurrency: "BRL",
      exchangeRateToBRL: 1,
      costBillingMode: "PER_UNIT_MONTHLY",
      capacityUnits: null,
      capacityUnit: null,
      ...overrides,
    });
  }

  beforeEach(() => {
    mocks.addonFindFirst.mockResolvedValue(boltenAddon());
    mocks.boltenLinked.mockResolvedValue([
      { clientId: "c1", clientName: "Cliente A" },
      { clientId: "c2", clientName: "Cliente B" },
    ]);
  });

  it("consumo é a quantidade contratada; custo do mês é usuário × R$ 20", async () => {
    mocks.entitlementFindMany.mockResolvedValue([
      { clientId: "c1", quantity: 3, attributedMonthlyPrice: 85.71 },
      { clientId: "c2", quantity: 2, attributedMonthlyPrice: 57.14 },
    ]);

    const metrics = await getExternalAddonCapacityMetrics(
      "addon-bolten-crm",
      SPACE,
    );

    expect(mocks.boltenLinked).toHaveBeenCalledWith({
      tenantId: "leadforge",
      space: SPACE,
    });
    expect(mocks.postizUsage).not.toHaveBeenCalled();
    expect(metrics?.unitCostBRL).toBe(20);
    expect(metrics?.usedUnits).toBe(5);
    expect(metrics?.costBRL).toBe(100);
    expect(
      metrics?.clients.map((c) => [
        c.clientId,
        c.channelsUsed,
        c.allocatedCost,
      ]),
    ).toEqual([
      ["c1", 3, 60],
      ["c2", 2, 40],
    ]);
    expect(metrics?.addonRevenue).toBe(142.85);
    expect(metrics?.grossProfit).toBe(42.85);
    // Sem teto: nada de capacidade, alerta ou credencial de outro fornecedor.
    expect(metrics?.availableUnits).toBeNull();
    expect(metrics?.utilizationPercent).toBe(0);
    expect(metrics?.nearCapacity).toBe(false);
    expect(metrics?.overCapacity).toBe(false);
    expect(metrics?.credentialConfigured).toBeNull();
  });

  it("mais usuários contratados aumentam o custo; origens somam no mesmo cliente", async () => {
    mocks.entitlementFindMany.mockResolvedValue([
      { clientId: "c1", quantity: 3, attributedMonthlyPrice: 85.71 },
      { clientId: "c1", quantity: 7, attributedMonthlyPrice: 200 },
    ]);

    const metrics = await getExternalAddonCapacityMetrics(
      "addon-bolten-crm",
      SPACE,
    );

    expect(metrics?.activeClientCount).toBe(1);
    expect(metrics?.usedUnits).toBe(10);
    expect(metrics?.costBRL).toBe(200);
  });

  it("ferramenta por projeto custa o valor cheio por cliente vinculado", async () => {
    mocks.addonFindFirst.mockResolvedValue(
      boltenAddon({
        id: "addon-bolten-agent",
        commercialName: "Agente de IA",
        costAmount: 60,
        costBillingMode: "PER_CLIENT_MONTHLY",
      }),
    );
    mocks.entitlementFindMany.mockResolvedValue([
      { clientId: "c1", quantity: 1, attributedMonthlyPrice: 85.71 },
      { clientId: "c2", quantity: 1, attributedMonthlyPrice: 85.71 },
    ]);

    const metrics = await getExternalAddonCapacityMetrics(
      "addon-bolten-agent",
      SPACE,
    );

    expect(metrics?.usedUnits).toBe(2);
    expect(metrics?.costBRL).toBe(120);
    expect(metrics?.clients.every((c) => c.allocatedCost === 60)).toBe(true);
  });

  it("contrato sem projeto vinculado não entra em custo nem em cliente ativo", async () => {
    mocks.entitlementFindMany.mockResolvedValue([
      { clientId: "c1", quantity: 3, attributedMonthlyPrice: 85.71 },
      { clientId: "sem-vinculo", quantity: 4, attributedMonthlyPrice: 114.29 },
    ]);

    const metrics = await getExternalAddonCapacityMetrics(
      "addon-bolten-crm",
      SPACE,
    );

    expect(metrics?.clients.map((c) => c.clientId)).toEqual(["c1"]);
    expect(metrics?.usedUnits).toBe(3);
    expect(metrics?.costBRL).toBe(60);
  });

  it("projeto vinculado sem contrato ativo não consome nem custa", async () => {
    mocks.entitlementFindMany.mockResolvedValue([]);

    const metrics = await getExternalAddonCapacityMetrics(
      "addon-bolten-crm",
      SPACE,
    );

    expect(metrics?.activeClientCount).toBe(0);
    expect(metrics?.usedUnits).toBe(0);
    expect(metrics?.costBRL).toBe(0);
    expect(metrics?.grossProfit).toBe(0);
  });

  it("Postiz não consulta vínculos Bolten e mantém o custo fixo do plano", async () => {
    mocks.addonFindFirst.mockResolvedValue(addon());
    mocks.entitlementFindMany.mockResolvedValue([
      { clientId: "c1", quantity: 1, attributedMonthlyPrice: 700 },
    ]);
    mocks.postizUsage.mockResolvedValue([
      { clientId: "c1", clientName: "Cliente A", channelsUsed: 2 },
    ]);

    const metrics = await getExternalAddonCapacityMetrics(
      "addon-postiz",
      SPACE,
    );

    expect(mocks.boltenLinked).not.toHaveBeenCalled();
    expect(metrics?.costBRL).toBe(269.5);
    expect(metrics?.grossProfit).toBe(430.5);
  });

  it("fornecedor sem medição de consumo não consulta nem Postiz nem Bolten", async () => {
    mocks.addonFindFirst.mockResolvedValue(
      boltenAddon({ provider: "UMAMI", costBillingMode: "PER_CLIENT_MONTHLY" }),
    );
    mocks.entitlementFindMany.mockResolvedValue([
      { clientId: "c1", quantity: 1, attributedMonthlyPrice: 12.5 },
    ]);

    const metrics = await getExternalAddonCapacityMetrics("addon-umami", SPACE);

    expect(mocks.boltenLinked).not.toHaveBeenCalled();
    expect(mocks.postizUsage).not.toHaveBeenCalled();
    expect(metrics?.activeClientCount).toBe(0);
  });

  it("a lista do painel continua só com assinaturas de capacidade", async () => {
    mocks.addonFindMany.mockResolvedValue([]);

    await listCapacityAddonMetrics(SPACE);

    expect(mocks.addonFindMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          tenantId: "leadforge",
          space: SPACE,
          costBillingMode: "MONTHLY_FIXED_WITH_CAPACITY",
        },
      }),
    );
  });
});
