import { describe, expect, it } from "vitest";
import {
  MARKETPLACE_CONTRACTING_ENABLED,
  MARKETPLACE_DRAFTS,
  limitLabel,
  projectAdminModules,
  summarizeModules,
  type OfferSlice,
} from "./catalog";

const emptyPackages = { free: [], plus: [], premium: [] };

function offer(overrides: Partial<OfferSlice> = {}): OfferSlice {
  return {
    pricingStage: "approved",
    packages: emptyPackages,
    addons: {},
    ...overrides,
  };
}

describe("catálogo administrativo de módulos", () => {
  it("mantém a contratação desta tela desligada", () => {
    expect(MARKETPLACE_CONTRACTING_ENABLED).toBe(false);
  });

  it("não publica preço de teste e não libera contratação", () => {
    const rows = projectAdminModules({
      productKey: "erp_juridico",
      offer: offer({
        pricingStage: "internal_test",
        addons: {
          sij: {
            moduleKey: "jur.sij",
            label: "Publicações SIJ",
            packages: ["free"],
            monthlyCents: 2490,
            yearlyCents: null,
          },
        },
      }),
    });
    const sij = rows.find((row) => row.key === "sij");
    expect(sij).toMatchObject({
      availability: "teste_interno",
      monthlyCents: null,
      publicPrice: false,
      purchasable: false,
    });
  });

  it("trata cota zero como não incluída", () => {
    expect(limitLabel({ users: 0, storageGb: 10 })).toBe(
      "users: 0 (não incluído) · storageGb: 10",
    );
  });

  it("preserva o preço aprovado do complemento sem torná-lo contratável aqui", () => {
    const rows = projectAdminModules({
      productKey: "erp_juridico",
      offer: offer({
        addons: {
          storage: {
            moduleKey: "jur.documentos",
            label: "Armazenamento extra",
            metric: "storageGb",
            amount: 10,
            packages: ["plus"],
            monthlyCents: 1990,
            yearlyCents: 19900,
          },
        },
      }),
    });
    expect(rows.find((row) => row.key === "storage")).toMatchObject({
      availability: "publicado",
      monthlyCents: 1990,
      yearlyCents: 19900,
      publicPrice: true,
      purchasable: false,
      plans: ["Plus"],
    });
  });

  it("lista o catálogo inicial como rascunho, sem preço", () => {
    const rows = projectAdminModules({
      productKey: "erp_juridico",
      offer: null,
    });
    expect(rows).toHaveLength(MARKETPLACE_DRAFTS.length);
    expect(rows.every((row) => row.availability === "rascunho")).toBe(true);
    expect(rows.every((row) => row.monthlyCents === null)).toBe(true);
    expect(rows.map((row) => row.key)).toContain("legal.calculator");
    expect(summarizeModules(rows).drafts).toBe(MARKETPLACE_DRAFTS.length);
  });

  it("não mistura o rascunho do LegisPro no produto Flow", () => {
    const rows = projectAdminModules({
      productKey: "leadforge_flow",
      offer: null,
    });
    expect(rows).toEqual([]);
  });
});
