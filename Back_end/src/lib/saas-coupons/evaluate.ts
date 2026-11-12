/**
 * Regra de desconto dos cupons do SaaS (Feature-020.4). PURA: sem banco e sem
 * relógio (o `now` entra por parâmetro). Valor em centavos inteiros.
 *
 * O resultado nunca zera a cobrança: o desconto é limitado para sobrar ao
 * menos 1 centavo (a cobrança exige valor positivo) e o percentual máximo do
 * catálogo é 90%. Esta função só DECIDE e calcula; aplicar o cupom numa
 * cobrança espera o billing ser ligado (fora desta etapa).
 */

export type CouponType = "PERCENT" | "FIXED";

export interface CouponRule {
  type: CouponType;
  value: number;
  packages: readonly string[];
  products: readonly string[];
  durationCycles: number;
  validFrom: Date | null;
  validUntil: Date | null;
  usageLimit: number | null;
  usageCount: number;
  status: "ACTIVE" | "PAUSED";
  deletedAt: Date | null;
}

export type CouponRefusal =
  | "NOT_FOUND"
  | "PAUSED"
  | "NOT_STARTED"
  | "EXPIRED"
  | "LIMIT_REACHED"
  | "PACKAGE_NOT_ELIGIBLE"
  | "PRODUCT_NOT_ELIGIBLE";

export const COUPON_REFUSAL_MESSAGE: Record<CouponRefusal, string> = {
  NOT_FOUND: "Cupom não encontrado.",
  PAUSED: "Este cupom está pausado.",
  NOT_STARTED: "Este cupom ainda não começou.",
  EXPIRED: "Este cupom venceu.",
  LIMIT_REACHED: "Este cupom atingiu o limite de usos.",
  PACKAGE_NOT_ELIGIBLE: "Este cupom não vale para o plano escolhido.",
  PRODUCT_NOT_ELIGIBLE: "Este cupom não vale para este produto.",
};

export type CouponEvaluation =
  | {
      ok: true;
      baseCents: number;
      discountCents: number;
      finalCents: number;
      durationCycles: number;
    }
  | { ok: false; reason: CouponRefusal };

export interface CouponContext {
  now: Date;
  packageCode: string;
  productKey: string;
  baseAmountCents: number;
}

/** Desconto em centavos, nunca deixando a cobrança abaixo de 1 centavo. */
export function discountFor(
  type: CouponType,
  value: number,
  baseCents: number,
): number {
  if (!Number.isSafeInteger(baseCents) || baseCents < 1) return 0;
  const raw =
    type === "PERCENT" ? Math.round((baseCents * value) / 100) : value;
  return Math.max(0, Math.min(raw, baseCents - 1));
}

export function evaluateCoupon(
  rule: CouponRule | null,
  ctx: CouponContext,
): CouponEvaluation {
  if (!rule || rule.deletedAt !== null)
    return { ok: false, reason: "NOT_FOUND" };
  if (rule.status !== "ACTIVE") return { ok: false, reason: "PAUSED" };
  if (rule.validFrom && rule.validFrom.getTime() > ctx.now.getTime()) {
    return { ok: false, reason: "NOT_STARTED" };
  }
  if (rule.validUntil && rule.validUntil.getTime() <= ctx.now.getTime()) {
    return { ok: false, reason: "EXPIRED" };
  }
  if (rule.usageLimit !== null && rule.usageCount >= rule.usageLimit) {
    return { ok: false, reason: "LIMIT_REACHED" };
  }
  if (rule.packages.length > 0 && !rule.packages.includes(ctx.packageCode)) {
    return { ok: false, reason: "PACKAGE_NOT_ELIGIBLE" };
  }
  if (rule.products.length > 0 && !rule.products.includes(ctx.productKey)) {
    return { ok: false, reason: "PRODUCT_NOT_ELIGIBLE" };
  }
  const discountCents = discountFor(rule.type, rule.value, ctx.baseAmountCents);
  return {
    ok: true,
    baseCents: ctx.baseAmountCents,
    discountCents,
    finalCents: ctx.baseAmountCents - discountCents,
    durationCycles: rule.durationCycles,
  };
}

/** Código normalizado: maiúsculas, sem espaços nas pontas. */
export function normalizeCouponCode(code: string): string {
  return code.trim().toUpperCase();
}
