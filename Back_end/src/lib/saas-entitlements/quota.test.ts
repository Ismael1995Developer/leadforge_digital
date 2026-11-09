import { describe, expect, it } from "vitest";
import {
  checkQuota,
  countSeats,
  isCount,
  isTrustedUsage,
  trustedUsage,
} from "./quota";

describe("checkQuota", () => {
  it.each([
    [{ cap: 10, used: 0, delta: 1 }, "ok"],
    [{ cap: 10, used: 9, delta: 1 }, "ok"],
    [{ cap: 10, used: 10, delta: 1 }, "exceeded"],
    [{ cap: 10, used: 9, delta: 2 }, "exceeded"],
    [{ cap: 10, used: 15, delta: 1 }, "exceeded"],
    [{ cap: 0, used: 0, delta: 1 }, "not_included"],
    [{ cap: undefined, used: 0, delta: 1 }, "cap_missing"],
    [{ cap: null, used: 0, delta: 1 }, "cap_missing"],
    [{ cap: -1, used: 0, delta: 1 }, "cap_invalid"],
    [{ cap: Number.POSITIVE_INFINITY, used: 0, delta: 1 }, "cap_invalid"],
    [{ cap: "10", used: 0, delta: 1 }, "cap_invalid"],
    [{ cap: 10, used: -1, delta: 1 }, "usage_invalid"],
    [{ cap: 10, used: undefined, delta: 1 }, "usage_invalid"],
    [{ cap: 10, used: 0, delta: 0 }, "delta_invalid"],
    [{ cap: 10, used: 0, delta: 1.2 }, "delta_invalid"],
  ])("%j → %s", (input, verdict) => {
    expect(checkQuota(input)).toBe(verdict);
  });

  it("isCount só aceita inteiro finito não negativo", () => {
    expect([0, 1, 1_000].every(isCount)).toBe(true);
    expect([-1, 0.5, NaN, Infinity, "1", null, undefined].some(isCount)).toBe(
      false,
    );
  });
});

describe("trustedUsage", () => {
  it("só o construtor do servidor produz consumo confiável", () => {
    const real = trustedUsage("openDeals", 3, "db_count");
    expect(isTrustedUsage(real)).toBe(true);
    expect(Object.isFrozen(real)).toBe(true);
    expect(
      isTrustedUsage({ metric: "openDeals", value: 3, source: "db_count" }),
    ).toBe(false);
    expect(isTrustedUsage(JSON.parse(JSON.stringify(real)))).toBe(false);
    expect(isTrustedUsage(null)).toBe(false);
  });
});

describe("countSeats (D35)", () => {
  const NOW = new Date("2026-11-08T12:00:00Z");
  const member = (over = {}) => ({
    kind: "HUMAN" as const,
    active: true,
    isMaster: false,
    ...over,
  });
  const invite = (over = {}) => ({
    acceptedAt: null,
    revokedAt: null,
    expiresAt: new Date(NOW.getTime() + 1000),
    ...over,
  });

  it("conta humanos ativos; agente de IA, Master e inativo não contam", () => {
    expect(
      countSeats(
        [
          member(),
          member(),
          member({ kind: "AI" }),
          member({ isMaster: true }),
          member({ active: false }),
        ],
        [],
        NOW,
      ),
    ).toBe(2);
  });

  it("convite pendente reserva assento; aceito, revogado e vencido não", () => {
    expect(
      countSeats(
        [member()],
        [
          invite(),
          invite({ expiresAt: null }),
          invite({ acceptedAt: new Date(NOW.getTime() - 5) }),
          invite({ revokedAt: new Date(NOW.getTime() - 5) }),
          invite({ expiresAt: new Date(NOW.getTime() - 1) }),
        ],
        NOW,
      ),
    ).toBe(3);
  });
});
