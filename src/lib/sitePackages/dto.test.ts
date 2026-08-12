import { describe, it, expect } from "vitest";
import { Prisma } from "@prisma/client";
import { resolveSitePackagePrice } from "./dto";
import type { SitePackage, Combo } from "@prisma/client";

type Row = SitePackage & {
  combo: Pick<
    Combo,
    "id" | "name" | "idealPrice" | "status" | "deletedAt"
  > | null;
};

function pkg(overrides: Partial<Row> = {}): Row {
  return {
    id: "pkg1",
    tenantId: "leadforge",
    space: "marketing",
    category: "PACOTES_DIGITAIS",
    placements: ["PACKAGES"],
    name: "Crescimento Digital",
    slug: "crescimento-digital",
    shortDescription: null,
    commercialDescription: null,
    comboId: null,
    useComboPrice: false,
    priceOverride: null,
    pricePeriod: "MONTHLY",
    pricePerUser: null,
    minUsers: null,
    priceNote: null,
    badge: null,
    highlighted: false,
    ctaLabel: "Solicitar proposta",
    ctaType: "PROPOSAL",
    destinationUrl: null,
    trialDays: null,
    benefits: [],
    tools: [],
    composition: [],
    additionalText: null,
    promoStartsAt: null,
    promoEndsAt: null,
    active: true,
    sortOrder: 0,
    createdById: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    deletedAt: null,
    combo: null,
    ...overrides,
  } as Row;
}

function combo(
  overrides: Partial<Combo> = {},
): Pick<Combo, "id" | "name" | "idealPrice" | "status" | "deletedAt"> {
  return {
    id: "combo1",
    name: "Combo Crescimento",
    idealPrice: new Prisma.Decimal(139) as unknown as Combo["idealPrice"],
    status: "ACTIVE",
    deletedAt: null,
    ...overrides,
  };
}

describe("resolveSitePackagePrice — preço público resolvido", () => {
  it("usa priceOverride quando useComboPrice é falso", () => {
    const row = pkg({
      useComboPrice: false,
      priceOverride: new Prisma.Decimal(99),
    });
    expect(resolveSitePackagePrice(row)).toBe(99);
  });

  it("usa Combo.idealPrice quando useComboPrice é verdadeiro e o Combo existe", () => {
    const row = pkg({
      useComboPrice: true,
      comboId: "combo1",
      combo: combo(),
      priceOverride: new Prisma.Decimal(200), // não deve ser usado
    });
    expect(resolveSitePackagePrice(row)).toBe(139);
  });

  it("acompanha automaticamente a mudança de preço do Combo (sem editar o pacote)", () => {
    const row = pkg({
      useComboPrice: true,
      comboId: "combo1",
      combo: combo({ idealPrice: new Prisma.Decimal(139) }),
    });
    expect(resolveSitePackagePrice(row)).toBe(139);

    const rowAfterReprecificacao = pkg({
      useComboPrice: true,
      comboId: "combo1",
      combo: combo({ idealPrice: new Prisma.Decimal(179) }),
    });
    expect(resolveSitePackagePrice(rowAfterReprecificacao)).toBe(179);
  });

  it("cai pro priceOverride se o Combo vinculado foi apagado (soft delete) — nunca vaza preço de combo morto", () => {
    const row = pkg({
      useComboPrice: true,
      comboId: "combo1",
      combo: combo({ deletedAt: new Date() }),
      priceOverride: new Prisma.Decimal(59),
    });
    expect(resolveSitePackagePrice(row)).toBe(59);
  });

  it("retorna null (sob consulta) sem Combo nem priceOverride", () => {
    expect(resolveSitePackagePrice(pkg())).toBeNull();
  });
});
