import { describe, expect, it } from "vitest";
import { parseOfferSnapshot } from "./publication";
import { metricLabel } from "./labels";
import { toPublicOffer } from "./public-offer";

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
        summary: `+1 ${metricLabel("users")}`,
        packages: ["plus", "premium"],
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
