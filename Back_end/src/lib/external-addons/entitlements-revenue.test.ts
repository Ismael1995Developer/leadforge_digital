import { describe, expect, it, vi } from "vitest";
import type { ExternalAddon } from "@prisma/client";

vi.mock("@backend/lib/prisma", () => ({ prisma: {} }));
vi.mock("@backend/lib/spaces/server", () => ({ getActiveSpaceId: vi.fn() }));

import { attributedMonthlyPriceForSnapshot } from "./entitlements";

/** Postiz Pro: US$ 49/mês, câmbio 5,50, 30 canais, margem alvo 30%. */
function postiz(overrides: Partial<ExternalAddon> = {}): ExternalAddon {
  return {
    costAmount: 49,
    exchangeRateToBRL: 5.5,
    targetMarginPercent: 30,
    manualSalePrice: null,
    costBillingMode: "MONTHLY_FIXED_WITH_CAPACITY",
    capacityUnits: 30,
    ...overrides,
  } as unknown as ExternalAddon;
}

describe("attributedMonthlyPriceForSnapshot", () => {
  it("INCLUDED atribui o componente interno: custo alocado + margem", () => {
    // 2 canais = 2 × (269,50 / 30) = 17,96 de custo; /0,7 = 25,66 de receita.
    expect(
      attributedMonthlyPriceForSnapshot(postiz(), {
        saleMode: "INCLUDED",
        quantity: 2,
      }),
    ).toBe(25.66);
  });

  it("INCLUDED cresce com a quantidade de canais, não com o plano inteiro", () => {
    const dois = attributedMonthlyPriceForSnapshot(postiz(), {
      saleMode: "INCLUDED",
      quantity: 2,
    });
    const tres = attributedMonthlyPriceForSnapshot(postiz(), {
      saleMode: "INCLUDED",
      quantity: 3,
    });

    expect(tres).toBeGreaterThan(dois);
    // O plano cheio com margem seria 385; um cliente nunca carrega isso.
    expect(tres).toBeLessThan(385);
  });

  it("OPTIONAL usa o preço de venda contratado pela quantidade", () => {
    // salePrice unitário = 8,98 / 0,7 = 12,83; × 2 = 25,66.
    expect(
      attributedMonthlyPriceForSnapshot(postiz(), {
        saleMode: "OPTIONAL",
        quantity: 2,
      }),
    ).toBe(25.66);
  });

  it("OPTIONAL respeita preço manual em vez do sugerido", () => {
    expect(
      attributedMonthlyPriceForSnapshot(
        postiz({ manualSalePrice: 200 as never }),
        { saleMode: "OPTIONAL", quantity: 2 },
      ),
    ).toBe(400);
  });

  it("recurso sem capacidade mantém a conta antiga (custo cheio + margem)", () => {
    const semCapacidade = postiz({
      costBillingMode: "PER_CLIENT_MONTHLY",
      capacityUnits: null,
    });

    // 269,50 / 0,7 = 385.
    expect(
      attributedMonthlyPriceForSnapshot(semCapacidade, {
        saleMode: "INCLUDED",
        quantity: 1,
      }),
    ).toBe(385);
  });

  it("capacidade zerada não gera receita infinita nem NaN", () => {
    const quebrado = postiz({ capacityUnits: 0 });

    const price = attributedMonthlyPriceForSnapshot(quebrado, {
      saleMode: "INCLUDED",
      quantity: 2,
    });
    expect(Number.isFinite(price)).toBe(true);
    expect(price).toBe(0);
  });
});
