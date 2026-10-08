import { describe, expect, it, vi } from "vitest";
import {
  BOLTEN_CATALOG,
  BOLTEN_INITIAL_MARGIN_PERCENT,
  BOLTEN_PROVIDER,
  boltenCatalogEntry,
  boltenExternalAddonCreateData,
  ensureBoltenExternalAddons,
  isBoltenFeatureKey,
  isBoltenProvider,
} from "./bolten-catalog";
import { externalAddonAllocatedCost } from "./pricing";
import { createExternalAddonSchema } from "./validation";

const SCOPE = { tenantId: "leadforge", space: "marketing" };

describe("catálogo Bolten — chaves, unidade e custo de Repasse", () => {
  it("tem exatamente as quatro ferramentas, cada featureKey e slug uma única vez", () => {
    const keys = BOLTEN_CATALOG.map((entry) => entry.featureKey);
    const slugs = BOLTEN_CATALOG.map((entry) => entry.slug);

    expect([...keys].sort()).toEqual([
      "bolten.ai_agent",
      "bolten.conversions",
      "bolten.crm",
      "bolten.social",
    ]);
    expect(new Set(keys).size).toBe(keys.length);
    expect(new Set(slugs).size).toBe(slugs.length);
  });

  it.each([
    ["bolten.crm", "SEAT", "PER_UNIT_MONTHLY", 20],
    ["bolten.ai_agent", "CLIENT", "PER_CLIENT_MONTHLY", 60],
    ["bolten.conversions", "CLIENT", "PER_CLIENT_MONTHLY", 20],
    ["bolten.social", "CLIENT", "PER_CLIENT_MONTHLY", 10],
  ] as const)(
    "%s: unidade %s, cobrança %s, custo de Repasse R$ %d/mês",
    (featureKey, unit, costBillingMode, cost) => {
      const entry = boltenCatalogEntry(featureKey);

      expect(entry).toMatchObject({ unit, costBillingMode });
      expect(entry?.repasseMonthlyCostBRL).toBe(cost);
    },
  );

  it("unidade e modo de cobrança andam juntos: usuário é por unidade, projeto é por cliente", () => {
    for (const entry of BOLTEN_CATALOG) {
      expect(entry.costBillingMode).toBe(
        entry.unit === "SEAT" ? "PER_UNIT_MONTHLY" : "PER_CLIENT_MONTHLY",
      );
    }
  });

  it("chave fora do catálogo não é Bolten; provider é comparado sem caixa", () => {
    expect(isBoltenFeatureKey("bolten.crm")).toBe(true);
    expect(isBoltenFeatureKey("bolten.whatsapp")).toBe(false);
    expect(isBoltenFeatureKey("social.publishing")).toBe(false);
    expect(isBoltenProvider("BOLTEN")).toBe(true);
    expect(isBoltenProvider(" bolten ")).toBe(true);
    expect(isBoltenProvider("POSTIZ")).toBe(false);
  });
});

describe("linha inicial do add-on Bolten", () => {
  it.each(BOLTEN_CATALOG.map((entry) => [entry.featureKey, entry] as const))(
    "%s passa na mesma validação da tela e nasce inativo, em BRL, sem preço manual",
    (_key, entry) => {
      const data = boltenExternalAddonCreateData(entry, SCOPE);

      expect(createExternalAddonSchema.safeParse(data).success).toBe(true);
      expect(data).toMatchObject({
        tenantId: "leadforge",
        space: "marketing",
        provider: BOLTEN_PROVIDER,
        featureKey: entry.featureKey,
        active: false,
        costAmount: entry.repasseMonthlyCostBRL,
        costCurrency: "BRL",
        exchangeRateToBRL: 1,
        costBillingMode: entry.costBillingMode,
        manualSalePrice: null,
        capacityUnits: null,
        capacityUnit: null,
      });
    },
  );

  it("custo de Repasse não vira preço de venda: o sugerido sai da margem", () => {
    const crm = boltenExternalAddonCreateData(
      boltenCatalogEntry("bolten.crm")!,
      SCOPE,
    );

    expect(crm.targetMarginPercent).toBe(BOLTEN_INITIAL_MARGIN_PERCENT);
    expect(crm.suggestedPrice).toBe(28.57); // 20 / (1 - 0,30)
    expect(crm.suggestedPrice).not.toBe(crm.costAmount);
  });

  it("o que vai para a proposta do cliente não expõe o fornecedor nem o custo", () => {
    for (const entry of BOLTEN_CATALOG) {
      expect(entry.commercialName).not.toMatch(/bolten/i);
      expect(entry.commercialName).not.toMatch(/R\$|\d/);
      expect(entry.description).not.toMatch(/bolten/i);
      expect(entry.description).not.toMatch(/R\$|\d/);
    }
  });

  it("quantity multiplica o custo: usuários no CRM, projetos nas demais", () => {
    const crm = boltenCatalogEntry("bolten.crm")!;
    const agent = boltenCatalogEntry("bolten.ai_agent")!;

    expect(externalAddonAllocatedCost(crm.repasseMonthlyCostBRL, crm, 5)).toBe(
      100,
    );
    expect(
      externalAddonAllocatedCost(agent.repasseMonthlyCostBRL, agent, 1),
    ).toBe(60);
  });
});

describe("ensureBoltenExternalAddons — idempotência", () => {
  function fakeDb(existing: Array<{ featureKey: string; slug: string }>) {
    const rows = [...existing];
    const db = {
      externalAddon: {
        findFirst: vi.fn(
          async ({
            where,
          }: {
            where: { featureKey?: string; slug?: string };
          }) =>
            rows.find(
              (row) =>
                (where.featureKey && row.featureKey === where.featureKey) ||
                (where.slug && row.slug === where.slug),
            ) ?? null,
        ),
        create: vi.fn(
          async ({ data }: { data: { featureKey: string; slug: string } }) => {
            rows.push({ featureKey: data.featureKey, slug: data.slug });
            return data;
          },
        ),
      },
    };
    return { db, rows };
  }

  it("primeira execução cria as quatro; a segunda não cria nada", async () => {
    const { db, rows } = fakeDb([]);
    const ensure = (target: typeof db) =>
      ensureBoltenExternalAddons(
        target as unknown as Parameters<typeof ensureBoltenExternalAddons>[0],
        SCOPE,
      );

    const first = await ensure(db);
    const second = await ensure(db);

    expect(first.created).toHaveLength(4);
    expect(second.created).toEqual([]);
    expect(second.existing).toHaveLength(4);
    expect(rows).toHaveLength(4);
    expect(db.externalAddon.create).toHaveBeenCalledTimes(4);
  });

  it("não sobrescreve o que já existe e não cria por cima de slug em uso", async () => {
    const { db } = fakeDb([
      { featureKey: "bolten.crm", slug: "bolten-crm" },
      { featureKey: "outra.coisa", slug: "bolten-social" },
    ]);

    const result = await ensureBoltenExternalAddons(
      db as unknown as Parameters<typeof ensureBoltenExternalAddons>[0],
      SCOPE,
    );

    expect(result.existing).toEqual(["bolten.crm"]);
    expect(result.slugConflicts).toEqual(["bolten.social"]);
    expect([...result.created].sort()).toEqual([
      "bolten.ai_agent",
      "bolten.conversions",
    ]);
  });
});
