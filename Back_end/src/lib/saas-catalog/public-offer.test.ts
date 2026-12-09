import { describe, expect, it } from "vitest";
import { parseOfferSnapshot } from "./publication";
import { ERP_OFFER_DRAFT_V1 } from "./draft-catalog";
import { applyPublicTrial, toPublicOffer } from "./public-offer";

const crm = (limits: Record<string, number>) => ({
  key: "flow.crm",
  features: ["deal"],
  write: true,
  limits,
});

function snapshot(
  pricing: Record<string, unknown> | undefined,
  secret = false,
) {
  return parseOfferSnapshot({
    packages: {
      free: [crm({ openDeals: 10 })],
      plus: [
        crm({ openDeals: 100, users: 3, ...(secret ? { aiCents: 9 } : {}) }),
      ],
      premium: [crm({ openDeals: 1000 })],
    },
    promotion: null,
    ...(pricing ? { pricing } : {}),
  });
}

const comercial = {
  stage: "approved",
  currency: "BRL",
  packages: {
    plus: { monthlyCents: 7900, yearlyCents: 79000 },
    premium: { monthlyCents: 14900 },
  },
};

describe("toPublicOffer (022.3)", () => {
  it("só preço comercial aparece: teste ou ausente devolve null", () => {
    expect(
      toPublicOffer(
        "leadforge_flow",
        1,
        snapshot({ ...comercial, stage: "internal_test" }),
      ),
    ).toBeNull();
    expect(toPublicOffer("leadforge_flow", 1, snapshot(undefined))).toBeNull();
  });

  it("exige Plus e Premium com valor mensal", () => {
    expect(
      toPublicOffer(
        "leadforge_flow",
        1,
        snapshot({
          stage: "approved",
          currency: "BRL",
          packages: { plus: { monthlyCents: 7900 } },
        }),
      ),
    ).toBeNull();
  });

  it("mapeia preço, rótulos e só as métricas que o cliente vê", () => {
    const offer = toPublicOffer(
      "leadforge_flow",
      4,
      snapshot(comercial, true),
    )!;
    expect(offer.versionNumber).toBe(4);
    const [basic, plus, premium] = offer.packages;
    expect(basic).toMatchObject({
      label: "Basic",
      monthlyCents: null,
      yearlyCents: null,
    });
    expect(plus).toMatchObject({
      label: "Plus",
      monthlyCents: 7900,
      yearlyCents: 79000,
    });
    expect(premium).toMatchObject({ monthlyCents: 14900, yearlyCents: null });
    const labels = plus.modules[0].limits.map((l) => l.label);
    expect(labels).toEqual(["Negócios abertos", "Membros"]);
    expect(JSON.stringify(offer)).not.toContain("aiCents");
    expect(JSON.stringify(offer)).not.toContain("flow.crm");
    expect(offer.promotionDays).toBeNull();
    expect(offer.trialDays).toBe(0);
  });

  it("sem política, trialDays segue os dias da versão e a política desligada zera só o trial", () => {
    const base = snapshot(comercial);
    const withPromo = parseOfferSnapshot({
      packages: base.packages,
      promotion: { durationDays: 14, modules: [] },
      pricing: comercial,
    });
    const offer = toPublicOffer("leadforge_flow", 2, withPromo)!;
    expect(offer.promotionDays).toBe(14);
    expect(offer.trialDays).toBe(14);
    const off = applyPublicTrial(offer, {
      enabled: false,
      durationDays: null,
      source: "policy",
    });
    expect(off.promotionDays).toBe(14);
    expect(off.trialDays).toBe(0);
    expect(off.packages).toEqual(offer.packages);
    const shorter = applyPublicTrial(offer, {
      enabled: true,
      durationDays: 7,
      source: "policy",
    });
    expect(shorter.trialDays).toBe(7);
    expect(shorter.promotionDays).toBe(14);
  });
});

describe("toPublicOffer — recursos extras (029)", () => {
  const extra = {
    stack: "add",
    moduleKey: "flow.crm",
    label: "Usuário extra",
    metric: "users",
    amount: 1,
    packages: ["plus", "premium"],
    monthlyCents: 1900,
  };

  it("lista o extra com nome, resumo e preço; sem snapshot nem módulo interno", () => {
    const offer = toPublicOffer(
      "leadforge_flow",
      1,
      snapshot({ ...comercial, addons: { usuario_extra: extra } }),
    );
    expect(offer?.addons).toEqual([
      {
        key: "usuario_extra",
        label: "Usuário extra",
        summary: "+1 Membro",
        packages: ["plus", "premium"],
        maxUnits: 1,
        immediate: false,
        monthlyCents: 1900,
        yearlyCents: null,
      },
    ]);
    expect(JSON.stringify(offer)).not.toContain('flow.crm"');
  });

  it("sem extras a lista vem vazia e sem nome vale a chave", () => {
    expect(
      toPublicOffer("leadforge_flow", 1, snapshot(comercial))?.addons,
    ).toEqual([]);
    const { label, ...semNome } = extra;
    void label;
    expect(
      toPublicOffer(
        "leadforge_flow",
        1,
        snapshot({ ...comercial, addons: { usuario_extra: semNome } }),
      )?.addons[0]?.label,
    ).toBe("usuario_extra");
  });

  it("recusa nome de extra inválido na publicação", () => {
    expect(() =>
      snapshot({
        ...comercial,
        addons: { x_extra: { ...extra, label: "<b>" } },
      }),
    ).toThrow();
  });
});

describe("toPublicOffer — serviços (029.4)", () => {
  it("lista serviço com nome, valor e planos", () => {
    const offer = toPublicOffer(
      "leadforge_flow",
      1,
      snapshot({
        ...comercial,
        services: {
          treinamento: {
            label: "Treinamento individual (1 h)",
            amountCents: 19000,
            packages: ["plus", "premium"],
          },
        },
      }),
    );
    expect(offer?.services).toEqual([
      {
        key: "treinamento",
        label: "Treinamento individual (1 h)",
        amountCents: 19000,
        packages: ["plus", "premium"],
      },
    ]);
    expect(
      toPublicOffer("leadforge_flow", 1, snapshot(comercial))?.services,
    ).toEqual([]);
  });

  it("recusa serviço com campo desconhecido ou plano inválido", () => {
    const service = { label: "Treino", amountCents: 100, packages: ["plus"] };
    expect(() =>
      snapshot({
        ...comercial,
        services: { treino: { ...service, desconto: 1 } },
      }),
    ).toThrow();
    expect(() =>
      snapshot({
        ...comercial,
        services: { treino: { ...service, packages: ["gold"] } },
      }),
    ).toThrow();
  });
});

describe("toPublicOffer — Legispro (Feature-032.1)", () => {
  const erp = parseOfferSnapshot({
    packages: {
      free: ERP_OFFER_DRAFT_V1.packages.free,
      plus: ERP_OFFER_DRAFT_V1.packages.plus,
      premium: ERP_OFFER_DRAFT_V1.packages.premium,
    },
    promotion: null,
    pricing: {
      stage: "approved",
      currency: "BRL",
      packages: {
        free: { monthlyCents: 5990, yearlyCents: 65900 },
        plus: { monthlyCents: 18900, yearlyCents: 210000 },
        premium: { monthlyCents: 38900, yearlyCents: 445900 },
      },
    },
  });

  it("módulos com nome do produto e limites de usuários, processos ativos e armazenamento", () => {
    const offer = toPublicOffer("erp_juridico", 4, erp)!;
    const plus = offer.packages.find((p) => p.code === "plus")!;

    const nomes = plus.modules.map((m) => m.label);
    expect(nomes).toContain("Processos");
    expect(nomes).toContain("Documentos");
    // Nenhuma chave crua de módulo escapa.
    expect(JSON.stringify(offer)).not.toContain("jur.");

    const limites = plus.modules.flatMap((m) => m.limits);
    expect(limites.map((l) => l.label).sort()).toEqual([
      "Armazenamento",
      "Processos ativos",
      "Usuários",
    ]);
    expect(limites.find((l) => l.label === "Armazenamento")?.unit).toBe("GB");
  });

  it("preço mensal e anual saem do snapshot (nada fixo no código)", () => {
    const offer = toPublicOffer("erp_juridico", 4, erp)!;
    expect(
      offer.packages.map((p) => [p.label, p.monthlyCents, p.yearlyCents]),
    ).toEqual([
      ["Basic", 5990, 65900],
      ["Plus", 18900, 210000],
      ["Premium", 38900, 445900],
    ]);
  });

  it("o mapa do Flow continua valendo para o Flow (limite de Legispro não vaza lá)", () => {
    // `activeProcesses` não é métrica visível do Flow: continua descartada.
    const flowLike = parseOfferSnapshot({
      packages: {
        free: [
          {
            key: "flow.crm",
            features: [],
            write: true,
            limits: { activeProcesses: 3 },
          },
        ],
        plus: [{ key: "flow.crm", features: [], write: true, limits: {} }],
        premium: [{ key: "flow.crm", features: [], write: true, limits: {} }],
      },
      promotion: null,
      pricing: {
        stage: "approved",
        currency: "BRL",
        packages: { plus: { monthlyCents: 1 }, premium: { monthlyCents: 2 } },
      },
    });
    const offer = toPublicOffer("leadforge_flow", 1, flowLike)!;
    expect(offer.packages[0].modules[0].limits).toEqual([]);
  });
});
