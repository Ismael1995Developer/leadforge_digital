import { describe, expect, it } from "vitest";
import { proposalListStats, type ProposalStatRow } from "./list-stats";

const row = (
  id: string,
  status: ProposalStatRow["status"],
  total: number,
  dealId: string | null = null,
  isCurrent = false,
): ProposalStatRow => ({ id, status, total, dealId, isCurrent });

describe("proposalListStats", () => {
  it("avulsas somam individualmente; negativas ficam de fora", () => {
    const s = proposalListStats([
      row("a", "SENT", 100),
      row("b", "REJECTED", 50),
      row("c", "CANCELLED", 70),
    ]);
    expect(s).toEqual({ count: 3, accepted: 0, total: 100 });
  });

  it("alternativas do mesmo negócio contam só pela canônica (aceita)", () => {
    const s = proposalListStats([
      row("a", "ACCEPTED", 300, "d1"),
      row("b", "SENT", 200, "d1"),
    ]);
    expect(s).toEqual({ count: 2, accepted: 1, total: 300 });
  });

  it("entre rascunhos do mesmo negócio, vale a marcada como atual", () => {
    const s = proposalListStats([
      row("a", "DRAFT", 150, "d2", true),
      row("b", "DRAFT", 120, "d2", false),
    ]);
    expect(s.total).toBe(150);
  });

  it("mistura avulsa + negócio", () => {
    const s = proposalListStats([
      row("a", "SENT", 100),
      row("b", "ACCEPTED", 300, "d1"),
      row("c", "SENT", 200, "d1"),
    ]);
    expect(s).toEqual({ count: 3, accepted: 1, total: 400 });
  });
});
