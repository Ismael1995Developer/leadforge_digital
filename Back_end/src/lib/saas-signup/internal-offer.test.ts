import { describe, expect, it } from "vitest";
import { internalFlowOfferSnapshot } from "./internal-offer";

function byKey(
  modules: readonly {
    key: string;
    limits: Record<string, number>;
    features: readonly string[];
  }[],
  key: string,
) {
  return modules.find((item) => item.key === key);
}

describe("matriz INTERNAL_TEST", () => {
  const offer = internalFlowOfferSnapshot();

  it("Free fica no piso, sem WhatsApp, automação nem IA", () => {
    const crm = byKey(offer.packages.free, "flow.crm");
    expect(crm?.limits.users).toBe(1);
    expect(crm?.limits.openDeals).toBe(10);
    expect(crm?.limits.storageMb).toBe(100);
    expect(crm?.limits.aiCents).toBe(0);
    expect(byKey(offer.packages.free, "flow.whatsapp")).toBeUndefined();
    expect(byKey(offer.packages.free, "flow.automacao")).toBeUndefined();
    expect(byKey(offer.packages.free, "flow.projetos")?.features).toEqual([
      "task",
    ]);
    expect(byKey(offer.packages.free, "flow.analytics")?.features).toEqual([
      "summary",
    ]);
  });

  it("Plus e Premium sobem teto e conexão, e a IA continua de fora", () => {
    const plus = byKey(offer.packages.plus, "flow.crm");
    const premium = byKey(offer.packages.premium, "flow.crm");
    expect(plus?.limits).toMatchObject({
      users: 3,
      openDeals: 200,
      storageMb: 2_048,
      aiCents: 0,
    });
    expect(premium?.limits).toMatchObject({
      users: 10,
      openDeals: 1_000,
      storageMb: 10_240,
      aiCents: 0,
    });
    expect(
      byKey(offer.packages.plus, "flow.whatsapp")?.limits.whatsappConnections,
    ).toBe(1);
    expect(
      byKey(offer.packages.plus, "flow.automacao")?.limits.automations,
    ).toBe(100);
    expect(
      byKey(offer.packages.premium, "flow.whatsapp")?.limits
        .whatsappConnections,
    ).toBe(3);
    expect(
      byKey(offer.packages.premium, "flow.automacao")?.limits.automations,
    ).toBe(1_000);
    expect(byKey(offer.packages.premium, "flow.analytics")?.features).toContain(
      "cohort",
    );
  });

  it("a promoção de 90 dias usa o Plus sem WhatsApp nem automação", () => {
    expect(offer.promotion.durationDays).toBe(90);
    const keys = offer.promotion.modules.map((item) => item.key);
    expect(keys).not.toContain("flow.whatsapp");
    expect(keys).not.toContain("flow.automacao");
    expect(byKey(offer.promotion.modules, "flow.crm")?.limits.openDeals).toBe(
      200,
    );
    expect(byKey(offer.promotion.modules, "flow.crm")?.limits.aiCents).toBe(0);
    expect(JSON.stringify(offer)).not.toMatch(/preco|price|149|399/i);
  });
});
