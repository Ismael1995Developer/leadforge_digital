import { describe, expect, it } from "vitest";
import {
  publishDraft,
  saveDraft,
  toPublicModule,
  type ModuleCommercialState,
} from "./versioning";

const base = (): ModuleCommercialState => ({
  availability: "draft",
  visible: false,
  versions: [],
});

describe("versão comercial do módulo", () => {
  it("não altera o preço da versão já publicada", () => {
    const published = publishDraft(
      saveDraft(base(), {
        availability: "published",
        visible: false,
        monthlyCents: 2490,
        yearlyCents: null,
        priceStage: "approved",
        limits: [{ metric: "calculations", included: 20, unlimited: false }],
      }),
    );
    const edited = saveDraft(published, {
      availability: "published",
      visible: true,
      monthlyCents: 3490,
      yearlyCents: 34900,
      priceStage: "approved",
      limits: [{ metric: "calculations", included: 0, unlimited: false }],
    });
    expect(edited.versions[0]).toMatchObject({
      versionNumber: 1,
      status: "published",
      monthlyCents: 2490,
    });
    expect(edited.versions[1]).toMatchObject({
      versionNumber: 2,
      status: "draft",
      monthlyCents: 3490,
    });
    const again = publishDraft(edited);
    expect(again.versions[0].monthlyCents).toBe(2490);
    expect(again.versions[1].status).toBe("published");
  });

  it("esconde preço de teste e trata zero como não incluído", () => {
    const state = publishDraft(
      saveDraft(base(), {
        availability: "published",
        visible: false,
        monthlyCents: 1000,
        yearlyCents: null,
        priceStage: "internal_test",
        limits: [{ metric: "pages", included: 0, unlimited: false }],
      }),
    );
    expect(
      toPublicModule({
        moduleKey: "legal.calculator",
        name: "Calculadora Jurídica",
        summary: "Rascunho publicado só internamente.",
        category: "Ferramentas jurídicas",
        state,
      }),
    ).toMatchObject({
      monthlyCents: null,
      yearlyCents: null,
      limits: ["pages: 0 (não incluído)"],
      purchasable: false,
    });
  });

  it("não mostra rascunho nem módulo em breve com preço", () => {
    const hidden = saveDraft(base(), {
      availability: "draft",
      visible: true,
      monthlyCents: 2490,
      yearlyCents: null,
      priceStage: "approved",
      limits: [],
    });
    expect(
      toPublicModule({
        moduleKey: "legal.calculator",
        name: "Calculadora Jurídica",
        summary: "Ainda não.",
        category: "Ferramentas jurídicas",
        state: hidden,
      }),
    ).toBeNull();

    const soon = publishDraft(
      saveDraft(base(), {
        availability: "coming_soon",
        visible: false,
        monthlyCents: 2490,
        yearlyCents: null,
        priceStage: "approved",
        limits: [],
      }),
    );
    expect(
      toPublicModule({
        moduleKey: "legal.calculator",
        name: "Calculadora Jurídica",
        summary: "Em breve.",
        category: "Ferramentas jurídicas",
        state: soon,
      }),
    ).toMatchObject({
      state: "em_breve",
      monthlyCents: null,
      purchasable: false,
    });
  });
});
