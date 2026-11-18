/**
 * Feature-043: SIJ incluído no Plus e no Premium; no Basic, extra. O Master
 * liga e desliga pela aba Planos, inclusive em versão publicada antes do SIJ
 * existir no catálogo.
 */
import { describe, expect, it } from "vitest";

import {
  catalogModuleKeys,
  catalogModuleTemplate,
  ERP_OFFER_DRAFT_V1,
} from "./draft-catalog";
import { applyOfferPatch } from "./offer-patch";
import { SaasCatalogError, parseOfferSnapshot } from "./publication";
import {
  legacySijApplies,
  legisproModulesFromRights,
  offerKnowsModule,
} from "@backend/lib/saas-legispro-bridge/modules";

const mod = (key: string) => ({
  key,
  features: ["x"],
  write: true,
  limits: {},
});

/** Versão do Legispro publicada ANTES da Feature-043 (sem jur.sij). */
function versaoAntiga(basicPrice = false) {
  return parseOfferSnapshot({
    packages: {
      free: [mod("jur.essencial")],
      plus: [mod("jur.essencial"), mod("jur.processos")],
      premium: [mod("jur.essencial"), mod("jur.processos")],
    },
    promotion: null,
    pricing: {
      stage: "internal_test",
      currency: "BRL",
      packages: {
        ...(basicPrice ? { free: { monthlyCents: 2900 } } : {}),
        plus: { monthlyCents: 9900 },
        premium: { monthlyCents: 19900 },
      },
    },
  });
}

const sijExtra = (packages: ("free" | "plus" | "premium")[]) => ({
  stack: "grant" as const,
  moduleKey: "jur.sij",
  label: "SIJ",
  packages,
  monthlyCents: 4900,
});

describe("catálogo do Legispro com o SIJ", () => {
  it("o rascunho traz o SIJ só no Plus, no Premium e na promoção", () => {
    const has = (list: readonly { key: string }[]) =>
      list.some((m) => m.key === "jur.sij");
    expect(has(ERP_OFFER_DRAFT_V1.packages.free)).toBe(false);
    expect(has(ERP_OFFER_DRAFT_V1.packages.plus)).toBe(true);
    expect(has(ERP_OFFER_DRAFT_V1.packages.premium)).toBe(true);
    expect(has(ERP_OFFER_DRAFT_V1.promotion!.modules)).toBe(true);
    expect(catalogModuleKeys("erp_juridico")).toContain("jur.sij");
    expect(catalogModuleTemplate("erp_juridico", "jur.sij")?.key).toBe(
      "jur.sij",
    );
    expect(
      catalogModuleTemplate("erp_juridico", "jur.inventado"),
    ).toBeUndefined();
  });

  it("Master inclui o SIJ no Plus de versão antiga pelo modelo do catálogo", () => {
    const out = applyOfferPatch(
      versaoAntiga(),
      {
        modules: { plus: { add: ["jur.sij"] }, premium: { add: ["jur.sij"] } },
      },
      { productKey: "erp_juridico" },
    );
    expect(out.packages.plus.map((m) => m.key)).toContain("jur.sij");
    expect(out.packages.free.map((m) => m.key)).not.toContain("jur.sij");
  });

  it("sem o produto (chamada antiga) segue recusando módulo que não existe", () => {
    expect(() =>
      applyOfferPatch(versaoAntiga(), {
        modules: { plus: { add: ["jur.sij"] } },
      }),
    ).toThrow(SaasCatalogError);
  });

  it("extra SIJ no Basic só com o Basic pago", () => {
    expect(() =>
      applyOfferPatch(
        versaoAntiga(false),
        { addons: { sij: sijExtra(["free"]) } },
        { productKey: "erp_juridico" },
      ),
    ).toThrow(/Basic só com preço/);
    const out = applyOfferPatch(
      versaoAntiga(true),
      { addons: { sij: sijExtra(["free"]) } },
      { productKey: "erp_juridico" },
    );
    expect(out.pricing?.addons?.sij).toMatchObject({
      stack: "grant",
      moduleKey: "jur.sij",
      packages: ["free"],
    });
    expect(out.pricing?.addons?.sij?.module?.key).toBe("jur.sij");
  });
});

describe("ponte: SIJ para o LegisPro", () => {
  const resolved = (moduleKey: string) =>
    ({ moduleKey, access: "operate", killedByFlag: false }) as never;

  it("jur.sij vira o módulo sij do LegisPro", () => {
    expect(
      legisproModulesFromRights({ modules: [resolved("jur.sij")] }),
    ).toEqual(["essencial", "sij"]);
  });

  it("a versão conhece o SIJ por pacote ou por extra", () => {
    expect(offerKnowsModule(versaoAntiga(), "jur.sij")).toBe(false);
    const comExtra = applyOfferPatch(
      versaoAntiga(true),
      { addons: { sij: sijExtra(["free"]) } },
      { productKey: "erp_juridico" },
    );
    expect(offerKnowsModule(comExtra, "jur.sij")).toBe(true);
  });

  it("versão antiga: Plus/Premium pago e promoção mantêm o SIJ; Basic perde", () => {
    const rights = (
      packageCode: "free" | "plus" | "premium",
      paidPackageApplies: boolean,
      promotionApplies = false,
    ) => ({ packageCode, paidPackageApplies, promotionApplies });
    const antiga = (r: ReturnType<typeof rights>) =>
      legacySijApplies({ versionKnowsSij: false, rights: r });
    expect(antiga(rights("plus", true))).toBe(true);
    expect(antiga(rights("premium", true))).toBe(true);
    expect(antiga(rights("free", false, true))).toBe(true);
    expect(antiga(rights("free", false))).toBe(false);
    expect(antiga(rights("free", true))).toBe(false);
    // Versão nova decide só pelos módulos do plano/extra.
    expect(
      legacySijApplies({
        versionKnowsSij: true,
        rights: rights("plus", true),
      }),
    ).toBe(false);
  });

  it("com a regra antiga o sij entra mesmo sem jur.sij nos direitos", () => {
    expect(
      legisproModulesFromRights(
        { modules: [resolved("jur.processos")] },
        { legacySij: true },
      ),
    ).toEqual(["essencial", "processos", "sij"]);
  });
});
