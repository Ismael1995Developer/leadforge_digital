import { describe, expect, it } from "vitest";
import {
  CHARGE_FLOOR_CENTS,
  isAdjustmentLine,
  planAdjustments,
} from "./adjustments";
import { assertChargeConsistent } from "./pricing";

describe("planAdjustments (desconto e crédito com piso)", () => {
  it("aplica desconto e depois crédito, abaixo do piso nunca", () => {
    expect(
      planAdjustments({
        baseCents: 3000,
        couponDiscountCents: 600,
        creditAvailableCents: 1000,
      }),
    ).toEqual({ discountCents: 600, creditCents: 1000, totalCents: 1400 });
  });

  it("o piso limita o desconto e depois o crédito; o crédito que sobra não é usado", () => {
    const plan = planAdjustments({
      baseCents: 3000,
      couponDiscountCents: 2000,
      creditAvailableCents: 5000,
    });
    expect(plan).toEqual({
      discountCents: 2000,
      creditCents: 900,
      totalCents: CHARGE_FLOOR_CENTS,
    });
    expect(
      planAdjustments({
        baseCents: 3000,
        couponDiscountCents: 9999,
        creditAvailableCents: 0,
      }),
    ).toEqual({ discountCents: 2900, creditCents: 0, totalCents: 100 });
  });

  it("total de lista menor que o piso não é abatido", () => {
    expect(
      planAdjustments({
        baseCents: 80,
        couponDiscountCents: 50,
        creditAvailableCents: 50,
      }),
    ).toEqual({ discountCents: 0, creditCents: 0, totalCents: 80 });
  });

  it("ignora valores negativos, fracionários ou inválidos", () => {
    expect(
      planAdjustments({
        baseCents: 3000,
        couponDiscountCents: -5,
        creditAvailableCents: Number.NaN,
      }),
    ).toEqual({ discountCents: 0, creditCents: 0, totalCents: 3000 });
    expect(
      planAdjustments({
        baseCents: 3000,
        couponDiscountCents: 10.9,
        creditAvailableCents: 0,
      }).discountCents,
    ).toBe(10);
  });
});

describe("assertChargeConsistent com abatimentos", () => {
  const base = { code: "premium.monthly", description: "x", amountCents: 3000 };

  it("aceita linhas negativas só de abatimento e total que fecha", () => {
    expect(isAdjustmentLine("discount.abc")).toBe(true);
    expect(isAdjustmentLine("premium.monthly")).toBe(false);
    expect(() =>
      assertChargeConsistent({
        currency: "BRL",
        amountCents: 2400,
        lines: [
          base,
          { code: "discount.abcdefgh", description: "x", amountCents: -600 },
        ],
      }),
    ).not.toThrow();
  });

  it("recusa linha negativa que não é abatimento, abatimento positivo e abaixo do piso", () => {
    const run = (
      lines: { code: string; description: string; amountCents: number }[],
      amountCents: number,
    ) => assertChargeConsistent({ currency: "BRL", amountCents, lines });
    expect(() =>
      run([base, { code: "bonus", description: "x", amountCents: -600 }], 2400),
    ).toThrow();
    expect(() =>
      run(
        [
          base,
          { code: "discount.abcdefgh", description: "x", amountCents: 600 },
        ],
        3600,
      ),
    ).toThrow();
    expect(() =>
      run(
        [
          base,
          { code: "discount.abcdefgh", description: "x", amountCents: -2950 },
        ],
        50,
      ),
    ).toThrow();
  });
});
