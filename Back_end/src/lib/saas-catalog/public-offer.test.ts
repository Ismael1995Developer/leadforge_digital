import { describe, expect, it } from "vitest";
import { parseOfferSnapshot } from "./publication";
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
