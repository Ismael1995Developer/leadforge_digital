import { describe, expect, it } from "vitest";
import {
  discountFor,
  evaluateCoupon,
  normalizeCouponCode,
  type CouponRule,
} from "./evaluate";
import {
  couponCreateSchema,
  couponSimulateSchema,
  couponUpdateSchema,
} from "./validation";

const NOW = new Date("2026-11-15T12:00:00.000Z");
const HOUR = 60 * 60 * 1000;

function rule(over: Partial<CouponRule> = {}): CouponRule {
  return {
    type: "PERCENT",
    value: 20,
    packages: [],
    products: [],
    durationCycles: 1,
    validFrom: null,
    validUntil: null,
    usageLimit: null,
    usageCount: 0,
    status: "ACTIVE",
    deletedAt: null,
    ...over,
  };
}

const ctx = (over = {}) => ({
  now: NOW,
  packageCode: "plus",
  productKey: "leadforge_flow",
  baseAmountCents: 4900,
  ...over,
});

describe("discountFor", () => {
  it("percentual arredonda ao centavo e valor fixo vale o que é", () => {
    expect(discountFor("PERCENT", 20, 4900)).toBe(980);
    expect(discountFor("PERCENT", 33, 4900)).toBe(1617);
    expect(discountFor("FIXED", 1000, 4900)).toBe(1000);
  });

  it("nunca zera nem deixa negativo a cobrança: sobra ao menos 1 centavo", () => {
    expect(discountFor("FIXED", 999_999, 4900)).toBe(4899);
    expect(discountFor("PERCENT", 90, 1)).toBe(0);
    expect(discountFor("FIXED", 100, 0)).toBe(0);
    expect(discountFor("FIXED", 100, -5)).toBe(0);
  });
});

describe("evaluateCoupon", () => {
  it("cupom válido devolve base, desconto, final e a duração", () => {
    expect(evaluateCoupon(rule({ durationCycles: 3 }), ctx())).toEqual({
      ok: true,
      baseCents: 4900,
      discountCents: 980,
      finalCents: 3920,
      durationCycles: 3,
    });
  });

  it("recusa pelo motivo certo, uma regra por vez", () => {
    expect(evaluateCoupon(null, ctx())).toEqual({
      ok: false,
      reason: "NOT_FOUND",
    });
    expect(evaluateCoupon(rule({ deletedAt: NOW }), ctx())).toMatchObject({
      reason: "NOT_FOUND",
    });
    expect(evaluateCoupon(rule({ status: "PAUSED" }), ctx())).toMatchObject({
      reason: "PAUSED",
    });
    expect(
      evaluateCoupon(
        rule({ validFrom: new Date(NOW.getTime() + HOUR) }),
        ctx(),
      ),
    ).toMatchObject({ reason: "NOT_STARTED" });
    expect(evaluateCoupon(rule({ validUntil: NOW }), ctx())).toMatchObject({
      reason: "EXPIRED",
    });
    expect(
      evaluateCoupon(rule({ usageLimit: 5, usageCount: 5 }), ctx()),
    ).toMatchObject({
      reason: "LIMIT_REACHED",
    });
    expect(
      evaluateCoupon(rule({ packages: ["premium"] }), ctx()),
    ).toMatchObject({
      reason: "PACKAGE_NOT_ELIGIBLE",
    });
    expect(
      evaluateCoupon(rule({ products: ["erp_juridico"] }), ctx()),
    ).toMatchObject({
      reason: "PRODUCT_NOT_ELIGIBLE",
    });
  });

  it("início inclusivo, fim exclusivo e limite ainda não atingido vale", () => {
    expect(evaluateCoupon(rule({ validFrom: NOW }), ctx()).ok).toBe(true);
    expect(
      evaluateCoupon(
        rule({ validUntil: new Date(NOW.getTime() + HOUR) }),
        ctx(),
      ).ok,
    ).toBe(true);
    expect(
      evaluateCoupon(rule({ usageLimit: 5, usageCount: 4 }), ctx()).ok,
    ).toBe(true);
  });
});

describe("normalizeCouponCode", () => {
  it("maiúsculas e sem espaços nas pontas", () => {
    expect(normalizeCouponCode("  black-friday ")).toBe("BLACK-FRIDAY");
  });
});

const ok = { code: "bf2026", discountType: "PERCENT", discountValue: 20 };

describe("couponCreateSchema", () => {
  it("normaliza o código e aplica os padrões", () => {
    expect(couponCreateSchema.parse(ok)).toMatchObject({
      code: "BF2026",
      packages: [],
      products: [],
      durationCycles: 1,
      status: "ACTIVE",
    });
  });

  it("recusa código inválido, percentual fora de 1–90 e campo extra", () => {
    for (const bad of [
      { code: "ab" },
      { code: "tem espaço" },
      { code: "x".repeat(31) },
      { discountValue: 91 },
      { discountValue: 0 },
      { discountValue: 10.5 },
      { durationCycles: 0 },
      { durationCycles: 25 },
      { usageLimit: 0 },
      { packages: ["basico"] },
      { tenantId: "outro" },
      { usageCount: 99 },
    ]) {
      expect(
        couponCreateSchema.safeParse({ ...ok, ...bad }).success,
        JSON.stringify(bad),
      ).toBe(false);
    }
  });

  it("valor fixo pode passar de 90 (é em centavos) e o fim precisa ser depois do início", () => {
    expect(
      couponCreateSchema.safeParse({
        ...ok,
        discountType: "FIXED",
        discountValue: 1500,
      }).success,
    ).toBe(true);
    expect(
      couponCreateSchema.safeParse({
        ...ok,
        validFrom: "2026-12-02T00:00:00.000Z",
        validUntil: "2026-12-01T00:00:00.000Z",
      }).success,
    ).toBe(false);
  });
});

describe("couponUpdateSchema", () => {
  it("edição parcial não preenche padrões (pausar não reseta o resto)", () => {
    expect(couponUpdateSchema.parse({ status: "PAUSED" })).toEqual({
      status: "PAUSED",
    });
    expect(couponUpdateSchema.safeParse({}).success).toBe(false);
    expect(couponUpdateSchema.safeParse({ usageCount: 0 }).success).toBe(false);
  });
});

describe("couponSimulateSchema", () => {
  it("o corpo só escolhe produto, plano e ciclo; valor nunca vem dele", () => {
    const base = {
      code: "bf2026",
      productKey: "leadforge_flow",
      packageCode: "plus",
      billingCycle: "monthly",
    };
    expect(couponSimulateSchema.safeParse(base).success).toBe(true);
    expect(
      couponSimulateSchema.safeParse({ ...base, amountCents: 1 }).success,
    ).toBe(false);
    // Feature-078: o Essencial do LegisPro é pago e pode ter cupom.
    expect(
      couponSimulateSchema.safeParse({ ...base, packageCode: "free" }).success,
    ).toBe(true);
    expect(
      couponSimulateSchema.safeParse({ ...base, packageCode: "basico" })
        .success,
    ).toBe(false);
  });
});
