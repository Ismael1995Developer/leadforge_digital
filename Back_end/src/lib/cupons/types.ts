/**
 * Tipos do módulo Cupons (aba Comercial) — cupons de desconto por espaço,
 * com validade, limite de uso e gasto mínimo. Consumidos pelo formulário
 * público de orçamento do site Ultratech via validação server-to-server
 * (ver Front_End/src/app/api/public/projetos-solar/cupom).
 */

import type { Coupon } from "@prisma/client";

export interface CouponDTO
  extends Omit<
    Coupon,
    | "minSpend"
    | "validFrom"
    | "validUntil"
    | "createdAt"
    | "updatedAt"
    | "deletedAt"
  > {
  minSpend: number | null;
  validFrom: string | null;
  validUntil: string | null;
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
}

export interface CouponListFilters {
  activeOnly?: boolean;
}

/** Resultado da validação de um cupom no checkout (endpoint público). */
export type CouponValidationResult =
  | { ok: true; discountPercentage: number; description: string | null }
  | {
      ok: false;
      reason:
        | "not_found"
        | "inactive"
        | "expired"
        | "not_yet_valid"
        | "usage_limit_reached"
        | "below_min_spend";
    };
