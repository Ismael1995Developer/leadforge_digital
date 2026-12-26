/**
 * Cobrança de assinatura SaaS (Feature-015, D18).
 *
 * Independente de `Invoice`, `Payment` e `Client` da agência. Nada aqui chama
 * gateway, cria fatura da agência ou concede direito: quem concede direito
 * continua sendo o catálogo (`saas-catalog`). Valores são centavos inteiros
 * de BRL; a moeda é sempre explícita.
 */

import type {
  SaasBillingCycle,
  SaasPricedPackageCode,
} from "../saas-catalog/types";

export type { SaasBillingCycle, SaasPricedPackageCode };

export const BILLING_CYCLES = ["monthly", "yearly"] as const;
export const PRICED_PACKAGE_CODES = ["free", "plus", "premium"] as const;

export type SaasBillingErrorCode =
  | "PRICE_NOT_AVAILABLE"
  | "PRICING_ABSENT"
  | "AMOUNT_INVALID"
  | "NOT_BOUND"
  | "VERSION_NOT_PUBLISHED"
  | "ALREADY_SUBSCRIBED"
  | "IDEMPOTENCY_CONFLICT"
  | "SUBSCRIPTION_NOT_FOUND"
  | "CHARGE_NOT_FOUND"
  | "BILLING_DISABLED"
  | "CHARGE_NOT_OPEN"
  | "PROVIDER_ERROR"
  | "NOT_TEST_ACCOUNT"
  | "PAYMENT_METHOD_UNAVAILABLE"
  | "TEST_ACCOUNT_IN_LIVE"
  | "REFUND_INVALID"
  | "ADMIN_AUTHORIZATION_REQUIRED"
  | "QUOTE_EXPIRED"
  | "QUOTE_MISMATCH"
  | "COUPON_INVALID"
  /** Feature-078: o código é de convênio e falta a adesão (dados pedidos). */
  | "AGREEMENT_DATA_REQUIRED"
  | "TERMS_NOT_ACCEPTED"
  | "ADDON_UNKNOWN"
  | "ADDON_INCOMPATIBLE"
  | "ADDON_ALREADY_CONTRACTED"
  | "ADDON_NOT_CONTRACTED"
  /** Feature-074.9: extra fora de venda (fornecedor pago sem confirmação). */
  | "ADDON_NOT_ON_SALE"
  | "CHANGE_NOT_ALLOWED"
  | "CHANGE_LOCKED"
  | "CHANGE_ALREADY_SCHEDULED"
  | "NO_CHANGE"
  | "TRANSITION_BLOCKED"
  | "TRANSITION_EXISTS"
  | "TRANSITION_NOT_FOUND"
  | "TRANSITION_NOT_LIVE"
  | "TRANSITION_EXPIRED"
  | "TRANSITION_STALE"
  | "TRANSITION_INCOMPATIBLE"
  | "TRANSITION_CONSENT_NOT_REQUIRED"
  | "TRANSITION_FORBIDDEN"
  | "TRANSITION_CHARGE_ISSUED"
  | "PAYMENT_NOT_APPLIED"
  | "SERVICE_UNKNOWN"
  | "SERVICE_NOT_AVAILABLE"
  | "EXEMPT";

export class SaasBillingError extends Error {
  readonly code: SaasBillingErrorCode;
  /** Dados seguros para a resposta (ex.: motivos de bloqueio da transição). */
  readonly details?: unknown;

  constructor(code: SaasBillingErrorCode, message: string, details?: unknown) {
    super(message);
    this.name = "SaasBillingError";
    this.code = code;
    this.details = details;
  }
}

/**
 * Linha congelada da cobrança. Soma das linhas = `amountCents`. É `type`, não
 * `interface`, para o Prisma aceitar o array como JSON sem conversão.
 */
export type ChargeLine = {
  code: string;
  description: string;
  amountCents: number;
  /**
   * 042.3a: unidades do mesmo complemento nesta linha (ausente = 1). O valor da
   * linha é o unitário × quantidade; o banco confere.
   */
  quantity?: number;
};

export interface PricedCharge {
  currency: "BRL";
  amountCents: number;
  lines: ChargeLine[];
}
