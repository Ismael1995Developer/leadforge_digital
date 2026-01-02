export type Coupon = {
  code: string;
  discount: number; // Percentual de desconto (10, 15, 25)
  description: string;
  validUntil?: string; // Data de validade (YYYY-MM-DD)
  validFrom?: string; // Data de início (YYYY-MM-DD)
  minValue?: number; // Valor mínimo para aplicar o cupom
  maxDiscount?: number; // Desconto máximo em reais
  uses?: number; // Limite de usos
  used?: number; // Número de vezes usado
  active: boolean;
};

export const coupons: Coupon[] = [
  {
    code: "2026-10",
    discount: 10,
    description: "Desconto de 10% válido até 31/12/2026",
    validFrom: "2026-01-01",
    validUntil: "2026-12-31",
    active: true,
  },
  {
    code: "2026-15",
    discount: 15,
    description: "Desconto de 15% válido até 31/12/2026",
    validFrom: "2026-01-01",
    validUntil: "2026-12-31",
    active: true,
  },
  {
    code: "2026-25",
    discount: 25,
    description: "Desconto de 25% válido até 31/12/2026",
    validFrom: "2026-01-01",
    validUntil: "2026-12-31",
    active: true,
  },
];

/**
 * Valida um cupom de desconto
 */
export function validateCoupon(code: string): {
  valid: boolean;
  coupon?: Coupon;
  error?: string;
} {
  const coupon = coupons.find(
    (c) => c.code.toUpperCase() === code.toUpperCase() && c.active,
  );

  if (!coupon) {
    return { valid: false, error: "Cupom inválido" };
  }

  // Verificar validade
  const today = new Date().toISOString().split("T")[0];

  if (coupon.validFrom && today < coupon.validFrom) {
    return { valid: false, error: "Cupom ainda não está válido" };
  }

  if (coupon.validUntil && today > coupon.validUntil) {
    return { valid: false, error: "Cupom expirado" };
  }

  // Verificar limite de usos
  if (coupon.uses && coupon.used && coupon.used >= coupon.uses) {
    return { valid: false, error: "Cupom esgotado" };
  }

  return { valid: true, coupon };
}

/**
 * Aplica desconto baseado no cupom
 */
export function applyCouponDiscount(
  value: number,
  coupon: Coupon,
): { discount: number; finalValue: number } {
  let discount = (value * coupon.discount) / 100;

  // Aplicar desconto máximo se definido
  if (coupon.maxDiscount && discount > coupon.maxDiscount) {
    discount = coupon.maxDiscount;
  }

  const finalValue = value - discount;
  return {
    discount: Math.round(discount * 100) / 100,
    finalValue: Math.round(finalValue * 100) / 100,
  };
}

/**
 * Verifica se o usuário é primeiro acesso (armazenado no localStorage)
 */
export function isFirstVisit(): boolean {
  if (typeof window === "undefined") return false;

  const hasVisited = localStorage.getItem("hasVisited");
  if (!hasVisited) {
    localStorage.setItem("hasVisited", "true");
    return true;
  }
  return false;
}

/**
 * Aplica desconto de primeiro acesso (10%)
 */
export function applyFirstVisitDiscount(value: number): {
  discount: number;
  finalValue: number;
} {
  if (!isFirstVisit()) {
    return { discount: 0, finalValue: value };
  }

  const discount = (value * 10) / 100;
  const finalValue = value - discount;

  return {
    discount: Math.round(discount * 100) / 100,
    finalValue: Math.round(finalValue * 100) / 100,
  };
}
