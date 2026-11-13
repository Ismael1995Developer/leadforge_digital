import { describe, expect, it } from "vitest";
import type { OfferDraftView } from "@backend/lib/saas-catalog/offer-editing";
import {
  buildOfferPatch,
  describePatch,
  hasChanges,
  pricingOf,
  sourceModule,
  type WorkingState,
} from "./patch";

const crm = (openDeals: number) => ({
  moduleKey: "flow.crm",
  write: true,
  limits: { openDeals },
});
const wa = (messages: number) => ({
  moduleKey: "flow.whatsapp",
  write: true,
  limits: { messages },
});

const original: OfferDraftView = {
  productKey: "leadforge_flow",
  baseVersionId: "ver_00000001",
  baseVersionNumber: 1,
  nextVersionNumber: 2,
  pricing: {
    stage: "internal_test",
    packages: {
      plus: { monthlyCents: 4900, yearlyCents: 49000 },
      premium: { monthlyCents: 9900, yearlyCents: null },
    },
  },
  packages: {
    free: [crm(10)],
    plus: [crm(100)],
    premium: [crm(1000), wa(5000)],
  },
};

function working(over: Partial<WorkingState> = {}): WorkingState {
  return structuredClone({
    packages: original.packages,
    pricing: pricingOf(original),
    basicPaid: false,
    ...over,
  });
}

describe("buildOfferPatch", () => {
  it("sem edição não há patch", () => {
    expect(hasChanges(buildOfferPatch(original, working()))).toBe(false);
  });

  it("preço: só os pacotes que mudaram", () => {
    const w = working();
    w.pricing.plus.monthlyCents = 5900;
    expect(buildOfferPatch(original, w)).toEqual({
      pricing: { plus: { monthlyCents: 5900, yearlyCents: 49000 } },
    });
  });

  it("limpar o valor anual vira null; mensal vazio não publica preço", () => {
    const w = working();
    w.pricing.plus.yearlyCents = null;
    w.pricing.premium.monthlyCents = null;
    expect(buildOfferPatch(original, w)).toEqual({
      pricing: { plus: { monthlyCents: 4900, yearlyCents: null } },
    });
  });

  it("cota: só a métrica alterada, no pacote certo", () => {
    const w = working();
    w.packages.plus[0].limits.openDeals = 250;
    expect(buildOfferPatch(original, w)).toEqual({
      limits: { plus: { "flow.crm": { openDeals: 250 } } },
    });
  });

  it("incluir módulo copia de outro pacote e só manda a cota se ela mudar", () => {
    const w = working();
    const src = sourceModule(original.packages, "plus", "flow.whatsapp")!;
    w.packages.plus.push(structuredClone(src));
    expect(buildOfferPatch(original, w)).toEqual({
      modules: { plus: { add: ["flow.whatsapp"] } },
    });
    w.packages.plus[1].limits.messages = 800;
    expect(buildOfferPatch(original, w)).toEqual({
      modules: { plus: { add: ["flow.whatsapp"] } },
      limits: { plus: { "flow.whatsapp": { messages: 800 } } },
    });
  });

  it("excluir módulo vira remove", () => {
    const w = working();
    w.packages.premium = w.packages.premium.filter(
      (m) => m.moduleKey !== "flow.whatsapp",
    );
    expect(buildOfferPatch(original, w)).toEqual({
      modules: { premium: { remove: ["flow.whatsapp"] } },
    });
  });
});

describe("describePatch", () => {
  it("escreve cada mudança com antes e depois e o nome Basic para o free", () => {
    const lines = describePatch(original, {
      pricing: { plus: { monthlyCents: 5900, yearlyCents: 49000 } },
      modules: { free: { add: ["flow.whatsapp"] } },
      limits: { free: { "flow.crm": { openDeals: 20 } } },
    });
    expect(lines).toEqual([
      expect.stringMatching(/^Plus: valor mensal .*49,00.* → .*59,00/),
      "Basic: passa a incluir WhatsApp",
      "Basic · CRM, equipe e arquivos: Negócios abertos 10 → 20",
    ]);
  });
});

describe("Basic pago (028.2)", () => {
  it("ligar o interruptor com valor publica o preço do Basic", () => {
    const w = working({ basicPaid: true });
    w.pricing.free = { monthlyCents: 2900, yearlyCents: null };
    expect(buildOfferPatch(original, w)).toEqual({
      pricing: { free: { monthlyCents: 2900, yearlyCents: null } },
    });
  });

  it("interruptor ligado sem valor mensal não publica nada", () => {
    expect(
      hasChanges(buildOfferPatch(original, working({ basicPaid: true }))),
    ).toBe(false);
  });

  it("desligar um Basic que já era pago manda free: null", () => {
    const paid: OfferDraftView = {
      ...original,
      pricing: {
        stage: "internal_test",
        packages: {
          ...original.pricing!.packages,
          free: { monthlyCents: 2900, yearlyCents: null },
        },
      },
    };
    const w: WorkingState = {
      packages: paid.packages,
      pricing: pricingOf(paid),
      basicPaid: false,
    };
    expect(buildOfferPatch(paid, w).pricing).toEqual({ free: null });
  });
});
