import { describe, expect, it } from "vitest";
import {
  effectiveTrialDays,
  pickTrialPolicy,
  type PolicyRow,
} from "./trial-policy";

const NOW = new Date("2026-12-10T12:00:00Z");
const row = (over: Partial<PolicyRow> & { seq: number }): PolicyRow => ({
  enabled: true,
  durationDays: null,
  effectiveFrom: null,
  ...over,
});

describe("política de trial (regra pura)", () => {
  it("sem linha vale o comportamento de sempre: ligado, dias da versão", () => {
    expect(pickTrialPolicy([], NOW)).toEqual({
      enabled: true,
      durationDays: null,
      source: "default",
    });
  });

  it("vale a linha de maior seq que já começou", () => {
    const p = pickTrialPolicy(
      [
        row({ seq: 1, durationDays: 30 }),
        row({ seq: 2, enabled: false }),
        row({
          seq: 3,
          durationDays: 10,
          effectiveFrom: new Date("2027-01-01"),
        }),
      ],
      NOW,
    );
    expect(p).toEqual({ enabled: false, durationDays: null, source: "policy" });
  });

  it("linha agendada passa a valer na data", () => {
    const rows = [
      row({ seq: 1, enabled: false }),
      row({ seq: 2, durationDays: 14, effectiveFrom: new Date("2026-12-20") }),
    ];
    expect(pickTrialPolicy(rows, NOW).enabled).toBe(false);
    expect(pickTrialPolicy(rows, new Date("2026-12-21"))).toMatchObject({
      enabled: true,
      durationDays: 14,
    });
  });
});

describe("dias efetivos", () => {
  const on = (d: number | null) => ({
    enabled: true,
    durationDays: d,
    source: "policy" as const,
  });
  it("desligado é zero", () => {
    expect(
      effectiveTrialDays(
        { enabled: false, durationDays: null, source: "policy" },
        90,
      ),
    ).toBe(0);
  });
  it("sem dias pedidos usa os da versão", () => {
    expect(effectiveTrialDays(on(null), 90)).toBe(90);
  });
  it("a versão é o teto, nunca o piso", () => {
    expect(effectiveTrialDays(on(30), 90)).toBe(30);
    expect(effectiveTrialDays(on(90), 30)).toBe(30);
    expect(effectiveTrialDays(on(200), 365)).toBe(90);
  });
  it("versão sem trial não ganha trial por política", () => {
    expect(effectiveTrialDays(on(30), 0)).toBe(0);
  });
});
