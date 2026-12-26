/**
 * Peças de cliente da cobrança SaaS compartilhadas entre `/conta/plano`
 * (`FlowContratar`) e o checkout do LegisPro (Feature-036): os formatos que o
 * servidor devolve, o `post` que lê o `Retry-After` (Bug-030) e formatações.
 * O preço nunca é calculado aqui: só exibido.
 */

import type { OrganizationAgreementView } from "@backend/lib/saas-agreements/join";
import type { PixInfo } from "./PixPagamento";
import type { ContractedAddon } from "./FlowExtras";
import type { SaasPaymentMethodCode } from "@backend/lib/saas-billing/payment-method";
import type { SaasPackageCode } from "@backend/lib/saas-catalog/types";
import { parseRetryAfter } from "./poll";

export interface PaymentView {
  method: SaasPaymentMethodCode;
  checkoutUrl: string | null;
  pix: PixInfo | null;
  expiresAt: string | null;
}
export interface ChargeView {
  id: string;
  status: string;
  amountCents: number;
  /** Ausente no tipo antigo. Sem moeda confirmada, o Purchase não é enviado. */
  currency?: string;
  periodEnd: string;
  payment?: PaymentView | null;
}
export interface SubscriptionView {
  id: string;
  productKey?: string;
  packageCode: string;
  billingCycle: "monthly" | "yearly";
  paymentMethod?: SaasPaymentMethodCode;
  status: string;
  currentPeriodEnd: string | null;
  openCharge: ChargeView | null;
  lastPaidCharge: (ChargeView & { paidAt: string | null }) | null;
  addons?: ContractedAddon[];
}
export interface StatusBody {
  subscriptions: SubscriptionView[];
  /** Contratar exige 2FA (033.A5). Ausente = servidor antigo: não bloqueia a tela. */
  twoFactorEnabled?: boolean;
  /** Formas que o servidor aceita agora (débito atrás de flag). */
  paymentMethods?: SaasPaymentMethodCode[];
}
export interface PayResponse {
  status?: string;
  method?: SaasPaymentMethodCode;
  checkoutUrl: string | null;
  pix: PixInfo | null;
  expiresAt?: string | null;
}
export interface QuoteBody {
  quote: {
    packageCode: SaasPackageCode;
    billingCycle: "monthly" | "yearly";
    amountCents: number;
    termsVersion: string;
    issuedAt: string;
  };
  quoteHash: string;
  /** Regras de renovação, calculadas no servidor (Feature-048.3). */
  renewalTerms?: import("@backend/lib/saas-billing/renewal-terms").RenewalTerms;
  /** Prévia do abatimento (cupom + crédito), calculada no servidor. */
  adjustments?: {
    baseCents: number;
    discountCents: number;
    creditCents: number;
    totalCents: number;
    couponCode: string | null;
    fromAgreement?: boolean;
    discountCharges?: number | null;
    afterDiscountCents?: number;
  };
  /** Feature-078: convênio da organização; `null` = nenhum. */
  agreement?: OrganizationAgreementView | null;
}

export const brl = (cents: number) =>
  (cents / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
export const day = (iso: string | null) =>
  iso
    ? new Intl.DateTimeFormat("pt-BR", {
        dateStyle: "long",
        timeZone: "America/Sao_Paulo",
      }).format(new Date(iso))
    : "—";

export const STATUS_TEXT: Record<string, string> = {
  pending_payment: "Aguardando a confirmação do pagamento",
  active: "Assinatura ativa",
  past_due: "Pagamento em atraso",
  read_only: "Somente consulta por falta de pagamento",
  suspended: "Suspensa",
  cancel_at_period_end: "Cancelamento agendado para o fim do período",
  ended: "Encerrada",
  refunded: "Estornada",
  abandoned: "Pagamento não concluído",
};

export function newKey(): string {
  return typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID().replace(/-/g, "")
    : `${Date.now()}${Math.random().toString(36).slice(2)}0000000000`;
}

export async function post<T>(
  url: string,
  body: unknown,
  headers: Record<string, string> = {},
): Promise<{
  ok: boolean;
  status: number;
  data: T | null;
  retryAfterSeconds?: number | null;
}> {
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...headers },
      body: JSON.stringify(body),
    });
    return {
      ok: res.ok,
      status: res.status,
      data: (await res.json().catch(() => null)) as T | null,
      retryAfterSeconds: parseRetryAfter(res.headers?.get?.("Retry-After")),
    };
  } catch {
    return { ok: false, status: 0, data: null };
  }
}
