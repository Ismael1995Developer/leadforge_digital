import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ addonFindMany: vi.fn() }));

vi.mock("@backend/lib/prisma", () => ({
  prisma: { externalAddon: { findMany: mocks.addonFindMany } },
}));
vi.mock("@backend/lib/spaces/server", () => ({
  getActiveSpaceId: vi.fn().mockResolvedValue("marketing"),
}));

import { calculateIncludedExternalAddonCost } from "./repository";

/** Postiz Pro: US$ 49/mês, câmbio 5,50, 30 canais. */
function postiz(overrides: Record<string, unknown> = {}) {
  return {
    id: "addon-postiz",
    costAmount: 49,
    exchangeRateToBRL: 5.5,
    targetMarginPercent: 30,
    manualSalePrice: null,
    costBillingMode: "MONTHLY_FIXED_WITH_CAPACITY",
    capacityUnits: 30,
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.addonFindMany.mockResolvedValue([postiz()]);
});

describe("calculateIncludedExternalAddonCost — custo que entra no preço do serviço", () => {
  it("INCLUDED soma o custo alocado por canal, não o plano inteiro por canal", async () => {
    const cost = await calculateIncludedExternalAddonCost(
      [
        {
          externalAddonId: "addon-postiz",
          saleMode: "INCLUDED",
          quantity: 2,
        },
      ],
      "marketing",
    );

    expect(cost).toBe(17.96); // 2 × (269,50 / 30)
    expect(cost).not.toBe(539); // 2 × plano cheio — o bug que isso evita
  });

  it("OPTIONAL não entra no custo do serviço (vira linha separada na proposta)", async () => {
    const cost = await calculateIncludedExternalAddonCost(
      [
        {
          externalAddonId: "addon-postiz",
          saleMode: "OPTIONAL",
          quantity: 2,
        },
      ],
      "marketing",
    );

    // Zero aqui é o que garante que OPTIONAL não é cobrado duas vezes:
    // nem embutido no serviço, nem somado de novo como linha própria.
    expect(cost).toBe(0);
    expect(mocks.addonFindMany).not.toHaveBeenCalled();
  });

  it("recurso sem capacidade mantém o custo cheio por quantidade", async () => {
    mocks.addonFindMany.mockResolvedValue([
      postiz({ costBillingMode: "PER_CLIENT_MONTHLY", capacityUnits: null }),
    ]);

    const cost = await calculateIncludedExternalAddonCost(
      [
        {
          externalAddonId: "addon-postiz",
          saleMode: "INCLUDED",
          quantity: 2,
        },
      ],
      "marketing",
    );

    expect(cost).toBe(539);
  });

  it("sem vínculo nenhum o custo é zero e o banco não é consultado", async () => {
    await expect(
      calculateIncludedExternalAddonCost([], "marketing"),
    ).resolves.toBe(0);
    expect(mocks.addonFindMany).not.toHaveBeenCalled();
  });

  it("recurso inativo/ausente no espaço não injeta custo fantasma", async () => {
    mocks.addonFindMany.mockResolvedValue([]);

    await expect(
      calculateIncludedExternalAddonCost(
        [
          {
            externalAddonId: "addon-postiz",
            saleMode: "INCLUDED",
            quantity: 2,
          },
        ],
        "marketing",
      ),
    ).resolves.toBe(0);
  });

  it("consulta é escopada por tenant e espaço", async () => {
    await calculateIncludedExternalAddonCost(
      [
        {
          externalAddonId: "addon-postiz",
          saleMode: "INCLUDED",
          quantity: 1,
        },
      ],
      "solar",
    );

    expect(mocks.addonFindMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          tenantId: "leadforge",
          space: "solar",
          active: true,
        }),
      }),
    );
  });
});
