import { describe, expect, it } from "vitest";
import { recommendFromSalesRemaining, type DealFunnelSamples } from "./funnel";

function samples(
  overrides: Partial<DealFunnelSamples> = {},
): DealFunnelSamples {
  const base: DealFunnelSamples = {
    window: {
      from: new Date("2026-07-01T03:00:00.000Z"),
      to: new Date("2026-10-01T03:00:00.000Z"),
      days: 90,
    },
    leads: 200,
    dealsWithProposal: 40,
    salesWithProposal: 10,
    salesTotal: 12,
    leadToProposal: { numerator: 40, denominator: 200 },
    proposalToSale: { numerator: 10, denominator: 40 },
    ...overrides,
  };
  return base;
}

describe("recommendFromSalesRemaining", () => {
  it("calcula vendas → propostas → leads com amostra suficiente", () => {
    const rec = recommendFromSalesRemaining(10, samples());
    expect(rec.result.requiredSales).toBe(10);
    // 10 vendas / 25% = 40 propostas; 40 / 20% = 200 leads
    expect(rec.result.requiredProposals).toBe(40);
    expect(rec.result.requiredLeads).toBe(200);
    expect(rec.result.stoppedAt).toBeNull();
    expect(rec.averageTicketReliable).toBe(false);
  });

  it("para em amostra insuficiente sem inventar taxa", () => {
    const rec = recommendFromSalesRemaining(
      5,
      samples({
        leads: 10,
        dealsWithProposal: 2,
        salesWithProposal: 1,
        leadToProposal: { numerator: 2, denominator: 10 },
        proposalToSale: { numerator: 1, denominator: 2 },
      }),
    );
    expect(rec.result.requiredSales).toBe(5);
    expect(rec.result.reason).toBe("INSUFFICIENT_SAMPLE");
  });
});
