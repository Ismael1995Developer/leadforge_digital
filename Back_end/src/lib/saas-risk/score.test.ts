import { describe, expect, it } from "vitest";
import { scoreRisk, type RiskFacts } from "./score";

const saudavel: RiskFacts = {
  daysSinceLogin: 1,
  activity30d: 20,
  standing: "active",
  lastNps: 10,
  ageDays: 90,
};

describe("risco de cancelamento (regra pura)", () => {
  it("cliente saudável: risco baixo e sem motivos", () => {
    expect(scoreRisk(saudavel)).toEqual({
      score: 0,
      level: "low",
      reasons: [],
    });
  });
  it("organização nova não é julgada", () => {
    const r = scoreRisk({
      ...saudavel,
      daysSinceLogin: null,
      activity30d: 0,
      ageDays: 3,
    });
    expect(r.level).toBe("low");
    expect(r.score).toBe(0);
  });
  it("sumiu + sem uso + atraso = alto, com os motivos", () => {
    const r = scoreRisk({
      ...saudavel,
      daysSinceLogin: 40,
      activity30d: 0,
      standing: "past_due",
    });
    expect(r.level).toBe("high");
    expect(r.score).toBe(85);
    expect(r.reasons).toHaveLength(3);
  });
  it("só acesso espaçado dá risco médio ou baixo, nunca alto", () => {
    expect(scoreRisk({ ...saudavel, daysSinceLogin: 15 }).level).toBe("low");
    const m = scoreRisk({ ...saudavel, daysSinceLogin: 15, lastNps: 3 });
    expect(m.level).toBe("medium");
  });
  it("nunca passa de 100", () => {
    const r = scoreRisk({
      daysSinceLogin: null,
      activity30d: 0,
      standing: "suspended",
      lastNps: 0,
      ageDays: 100,
    });
    expect(r.score).toBe(100);
  });
  it("assinatura restrita pesa mais que atraso", () => {
    const a = scoreRisk({ ...saudavel, standing: "past_due" }).score;
    const b = scoreRisk({ ...saudavel, standing: "read_only" }).score;
    expect(b).toBeGreaterThan(a);
  });
});
