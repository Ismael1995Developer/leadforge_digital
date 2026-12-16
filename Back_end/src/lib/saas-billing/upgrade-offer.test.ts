import { describe, expect, it } from "vitest";
import type { PublicOffer } from "@backend/lib/saas-catalog/public-offer";
import { packageHighlights, pickUpgrade } from "./upgrade-offer";

const mod = (
  label: string,
  limits: { label: string; amount: number; unit?: string | null }[] = [],
  write = true,
) => ({
  label,
  write,
  planned: false,
  limits: limits.map((l) => ({ unit: null, ...l })),
});

const OFFER: PublicOffer = {
  productKey: "erp_juridico",
  versionNumber: 3,
  currency: "BRL",
  addons: [],
  services: [],
  promotionDays: null,
  trialDays: 0,
  trialStatus: "off",
  trialSource: "default",
  packages: [
    {
      code: "free",
      oabMonitoring: false,
      label: "Basic",
      monthlyCents: 5990,
      yearlyCents: 59900,
      modules: [mod("Processos", [{ label: "Usuários", amount: 2 }])],
    },
    {
      code: "plus",
      oabMonitoring: false,
      label: "Plus",
      monthlyCents: 11990,
      yearlyCents: 119900,
      modules: [
        mod("Processos", [{ label: "Usuários", amount: 5 }]),
        mod("Financeiro"),
        { ...mod("Relatórios"), planned: true },
      ],
    },
    {
      code: "premium",
      oabMonitoring: false,
      label: "Premium",
      monthlyCents: 19990,
      yearlyCents: 199900,
      modules: [
        mod("Processos", [{ label: "Usuários", amount: 15 }]),
        mod("Financeiro"),
        mod("IA jurídica"),
      ],
    },
  ],
};

describe("pickUpgrade (Feature-037)", () => {
  it("Basic mensal → Plus mensal, com o que muda e o link já marcado", () => {
    const up = pickUpgrade({
      offer: OFFER,
      packageCode: "free",
      cycle: "monthly",
    });
    expect(up).toMatchObject({
      kind: "package",
      targetLabel: "Plus",
      targetCode: "plus",
      cycle: "monthly",
      priceCents: 11990,
      savingsCents: null,
      path: "/conta/plano?produto=erp_juridico&plano=plus&ciclo=monthly",
    });
    expect(up?.highlights).toEqual(["Usuários: até 5", "Módulo Financeiro"]);
  });

  it("Plus anual → Premium anual (mesmo ciclo)", () => {
    const up = pickUpgrade({
      offer: OFFER,
      packageCode: "plus",
      cycle: "yearly",
    });
    expect(up).toMatchObject({
      targetCode: "premium",
      cycle: "yearly",
      priceCents: 199900,
      path: "/conta/plano?produto=erp_juridico&plano=premium&ciclo=yearly",
    });
    expect(up?.highlights).toEqual(["Usuários: até 15", "Módulo IA jurídica"]);
  });

  it("Premium mensal → anual, com a economia da própria oferta", () => {
    const up = pickUpgrade({
      offer: OFFER,
      packageCode: "premium",
      cycle: "monthly",
    });
    expect(up).toMatchObject({
      kind: "yearly",
      cycle: "yearly",
      priceCents: 199900,
      savingsCents: 19990 * 12 - 199900,
    });
  });

  it("Premium anual não recebe oferta", () => {
    expect(
      pickUpgrade({ offer: OFFER, packageCode: "premium", cycle: "yearly" }),
    ).toBeNull();
  });

  it("sem oferta publicada ou sem preço do destino, sem bloco", () => {
    expect(
      pickUpgrade({ offer: null, packageCode: "free", cycle: "monthly" }),
    ).toBeNull();
    const semAnual: PublicOffer = {
      ...OFFER,
      packages: OFFER.packages.map((p) =>
        p.code === "plus" ? { ...p, yearlyCents: null } : p,
      ),
    };
    expect(
      pickUpgrade({ offer: semAnual, packageCode: "free", cycle: "yearly" }),
    ).toBeNull();
  });

  it("anual que não compensa não vira oferta", () => {
    const caro: PublicOffer = {
      ...OFFER,
      packages: OFFER.packages.map((p) =>
        p.code === "premium" ? { ...p, yearlyCents: 19990 * 12 } : p,
      ),
    };
    expect(
      pickUpgrade({ offer: caro, packageCode: "premium", cycle: "monthly" }),
    ).toBeNull();
  });
});

describe("packageHighlights", () => {
  it("edição liberada e no máximo 4 itens", () => {
    const current = {
      ...OFFER.packages[0],
      modules: [mod("Processos", [], false)],
    };
    const target = {
      ...OFFER.packages[1],
      modules: [mod("Processos"), mod("A"), mod("B"), mod("C"), mod("D")],
    };
    const out = packageHighlights(current, target);
    expect(out[0]).toBe("Processos com edição completa");
    expect(out).toHaveLength(4);
  });
});
