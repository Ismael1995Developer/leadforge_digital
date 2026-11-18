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
  catalogModules: [],
  catalogMetrics: [],
  addons: {},
  services: {},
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
    addons: {},
    services: {},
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
      addons: {},
      services: {},
    };
    expect(buildOfferPatch(paid, w).pricing).toEqual({ free: null });
  });
});

describe("recursos extras (029)", () => {
  const extra = {
    stack: "add" as const,
    moduleKey: "flow.crm",
    metric: "messages",
    amount: 5,
    packages: ["plus" as const],
    monthlyCents: 1900,
    yearlyCents: null,
  };

  it("extra novo vai inteiro; sem valor mensal não publica", () => {
    const w = working();
    w.addons = { usuario_extra: extra };
    expect(buildOfferPatch(original, w).addons).toEqual({
      usuario_extra: {
        stack: "add",
        moduleKey: "flow.crm",
        metric: "messages",
        amount: 5,
        packages: ["plus"],
        monthlyCents: 1900,
        yearlyCents: null,
      },
    });
    w.addons = { usuario_extra: { ...extra, monthlyCents: null } };
    expect(hasChanges(buildOfferPatch(original, w))).toBe(false);
  });

  it("extra que existia e sumiu vai como null; igual ao original não gera patch", () => {
    const withExtra: OfferDraftView = {
      ...original,
      addons: { usuario_extra: extra },
    };
    const same: WorkingState = {
      packages: withExtra.packages,
      pricing: pricingOf(withExtra),
      basicPaid: false,
      addons: structuredClone({ usuario_extra: extra }),
      services: {},
    };
    expect(hasChanges(buildOfferPatch(withExtra, same))).toBe(false);
    expect(buildOfferPatch(withExtra, { ...same, addons: {} }).addons).toEqual({
      usuario_extra: null,
    });
  });
});

describe("serviços de cobrança única (029.4)", () => {
  it("serviço novo com valor vai inteiro; sem valor não publica; removido vai null", () => {
    const w = working();
    w.services = {
      implantacao: {
        label: "Implantação",
        amountCents: 14900,
        packages: ["plus"],
      },
    };
    expect(buildOfferPatch(original, w).services).toEqual({
      implantacao: {
        label: "Implantação",
        amountCents: 14900,
        packages: ["plus"],
      },
    });
    w.services.implantacao!.amountCents = null;
    expect(hasChanges(buildOfferPatch(original, w))).toBe(false);

    const withService: OfferDraftView = {
      ...original,
      services: {
        implantacao: {
          label: "Implantação",
          amountCents: 14900,
          packages: ["plus"],
        },
      },
    };
    const gone: WorkingState = {
      packages: withService.packages,
      pricing: pricingOf(withService),
      basicPaid: false,
      addons: {},
      services: {},
    };
    expect(buildOfferPatch(withService, gone).services).toEqual({
      implantacao: null,
    });
  });
});
