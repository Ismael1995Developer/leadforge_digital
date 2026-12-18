import { describe, expect, it } from "vitest";
import {
  costFieldsDiffer,
  findCostVersionAt,
  initialCostVersionData,
  nextEffectiveFrom,
  type CostFields,
} from "./cost-versions";

const d = (iso: string) => new Date(iso);

const versions = [
  {
    id: "a",
    effectiveFrom: d("2026-12-10T00:00:00Z"),
    effectiveTo: d("2026-12-20T00:00:00Z"),
  },
  { id: "b", effectiveFrom: d("2026-12-20T00:00:00Z"), effectiveTo: null },
];

describe("findCostVersionAt", () => {
  it("antes da primeira vigência o custo é desconhecido (null, nunca o atual)", () => {
    expect(findCostVersionAt(versions, d("2026-12-09T23:59:59.999Z"))).toBe(
      null,
    );
  });

  it("início inclusivo e fim exclusivo", () => {
    expect(findCostVersionAt(versions, d("2026-12-10T00:00:00Z"))?.id).toBe(
      "a",
    );
    expect(findCostVersionAt(versions, d("2026-12-19T23:59:59.999Z"))?.id).toBe(
      "a",
    );
    expect(findCostVersionAt(versions, d("2026-12-20T00:00:00Z"))?.id).toBe(
      "b",
    );
  });

  it("vigência aberta cobre o futuro", () => {
    expect(findCostVersionAt(versions, d("2030-01-01T00:00:00Z"))?.id).toBe(
      "b",
    );
  });

  it("lista vazia: desconhecido", () => {
    expect(findCostVersionAt([], d("2026-12-15T00:00:00Z"))).toBe(null);
  });
});

const base: CostFields = {
  costAmount: 99.9,
  costCurrency: "BRL",
  exchangeRateToBRL: 1,
  costBillingMode: "PER_UNIT_MONTHLY",
  capacityUnits: null,
};

describe("costFieldsDiffer", () => {
  it("mesmo custo na escala da coluna não abre vigência", () => {
    expect(costFieldsDiffer(base, { ...base, costAmount: 99.9000001 })).toBe(
      false,
    );
    expect(
      costFieldsDiffer(
        { ...base, exchangeRateToBRL: 5.123456 },
        { ...base, exchangeRateToBRL: 5.1234561 },
      ),
    ).toBe(false);
  });

  it.each<[string, Partial<CostFields>]>([
    ["valor", { costAmount: 100 }],
    ["moeda", { costCurrency: "USD" }],
    ["câmbio", { exchangeRateToBRL: 1.000001 }],
    ["modo", { costBillingMode: "ONE_TIME" }],
    ["teto", { capacityUnits: 30 }],
  ])("mudar %s abre vigência", (_label, change) => {
    expect(costFieldsDiffer(base, { ...base, ...change })).toBe(true);
  });
});

describe("nextEffectiveFrom", () => {
  it("sem vigência aberta: agora (nunca para trás)", () => {
    const now = d("2026-12-18T10:00:00Z");
    expect(nextEffectiveFrom(now, null)).toEqual(now);
  });

  it("depois da aberta: agora", () => {
    const now = d("2026-12-18T10:00:00Z");
    expect(
      nextEffectiveFrom(now, {
        effectiveFrom: d("2026-12-01T00:00:00Z"),
        effectiveTo: null,
      }),
    ).toEqual(now);
  });

  it("no mesmo milissegundo da aberta: 1 ms depois (intervalo nunca vazio)", () => {
    const now = d("2026-12-18T10:00:00Z");
    expect(
      nextEffectiveFrom(now, { effectiveFrom: now, effectiveTo: null }),
    ).toEqual(d("2026-12-18T10:00:00.001Z"));
  });
});

describe("initialCostVersionData", () => {
  it("vigência CREATE aberta, com quem criou", () => {
    const at = d("2026-12-18T10:00:00Z");
    expect(initialCostVersionData(base, "user-1", at)).toEqual({
      ...base,
      effectiveFrom: at,
      source: "CREATE",
      createdById: "user-1",
    });
  });
});
