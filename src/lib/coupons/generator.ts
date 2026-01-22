import { getUserInteractions } from "../tracking/userInteractions";
import { COUPON_RULES, type CouponRule } from "./rules";
import type { PageType } from "../tracking/userInteractions";

export interface GeneratedCoupon {
  code: string;
  discount: number;
  validUntil: Date;
  description: string;
  pageType: PageType;
  ruleId: string;
}

export function checkCouponEligibility(pageType: PageType): {
  eligible: boolean;
  rule?: CouponRule;
  generatedCoupon?: GeneratedCoupon;
} {
  if (typeof window === "undefined") {
    return { eligible: false };
  }

  const interactions = getUserInteractions();
  const rules = COUPON_RULES.filter((r) => r.pageType === pageType);

  // Verificar cooldown geral por tipo de página
  const lastCouponTime = localStorage.getItem(`lastCoupon_${pageType}`);
  if (lastCouponTime) {
    const lastTime = new Date(lastCouponTime);
    const now = new Date();
    const hoursSinceLastCoupon =
      (now.getTime() - lastTime.getTime()) / (1000 * 60 * 60);

    // Verificar se há regra com cooldown que ainda está ativa
    const rulesWithCooldown = rules.filter((r) => r.cooldown);
    if (rulesWithCooldown.length > 0) {
      const minCooldown = Math.min(
        ...rulesWithCooldown.map((r) => r.cooldown || 0),
      );
      if (hoursSinceLastCoupon < minCooldown) {
        return { eligible: false };
      }
    }
  }

  // Verificar se alguma regra foi atingida
  for (const rule of rules) {
    const trigger = rule.trigger;
    let meetsCriteria = true;

    if (trigger.pageViews && interactions.pageViews < trigger.pageViews) {
      meetsCriteria = false;
    }
    if (trigger.clicks && interactions.clicks < trigger.clicks) {
      meetsCriteria = false;
    }
    if (trigger.itemViews && interactions.itemViews < trigger.itemViews) {
      meetsCriteria = false;
    }
    if (trigger.totalValue && interactions.totalValue < trigger.totalValue) {
      meetsCriteria = false;
    }

    if (meetsCriteria) {
      // Verificar se já gerou cupom para esta regra
      const lastCouponForRule = localStorage.getItem(`lastCoupon_${rule.id}`);
      if (lastCouponForRule) {
        // Verificar cooldown específico da regra
        const lastTime = new Date(lastCouponForRule);
        const now = new Date();
        const hoursSinceLastCoupon =
          (now.getTime() - lastTime.getTime()) / (1000 * 60 * 60);

        if (rule.cooldown && hoursSinceLastCoupon < rule.cooldown) {
          continue; // Ainda está em cooldown
        }
      }

      // Gerar cupom
      const coupon = generateCoupon(rule, pageType);
      return { eligible: true, rule, generatedCoupon: coupon };
    }
  }

  return { eligible: false };
}

function generateCoupon(rule: CouponRule, pageType: PageType): GeneratedCoupon {
  const code = generateCouponCode(pageType, rule.coupon.discount);
  const validUntil = new Date();
  validUntil.setDate(validUntil.getDate() + rule.coupon.validDays);

  // Salvar timestamp do último cupom gerado
  if (typeof window !== "undefined") {
    localStorage.setItem(`lastCoupon_${pageType}`, new Date().toISOString());
    localStorage.setItem(`lastCoupon_${rule.id}`, new Date().toISOString());
    localStorage.setItem(
      `activeCoupon_${pageType}`,
      JSON.stringify({
        code,
        discount: rule.coupon.discount,
        validUntil: validUntil.toISOString(),
        description: rule.coupon.description,
        pageType,
        ruleId: rule.id,
      }),
    );
  }

  return {
    code,
    discount: rule.coupon.discount,
    validUntil,
    description: rule.coupon.description,
    pageType,
    ruleId: rule.id,
  };
}

function generateCouponCode(pageType: PageType, discount: number): string {
  const prefix =
    pageType === "ecommerce" ? "ECO" : pageType === "servicos" ? "SVC" : "DIG";
  const random = Math.random().toString(36).substring(2, 6).toUpperCase();
  return `${prefix}${discount}${random}`;
}
