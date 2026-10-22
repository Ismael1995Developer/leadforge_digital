/**
 * Métodos de pagamento permitidos por uma proposta (snapshot comercial) e o
 * desconto Pix (FIX.12, D6). Funções puras — o servidor é a autoridade; o
 * navegador só escolhe entre o que o snapshot habilita.
 */

import {
  activePixDiscountBps,
  type CommercialTermsV2,
} from "./commercial-terms";

export type ProposalPaymentMethod =
  | "pix"
  | "credit_card"
  | "debit_card"
  | "boleto";

export const PROPOSAL_PAYMENT_METHODS: ProposalPaymentMethod[] = [
  "pix",
  "credit_card",
  "debit_card",
  "boleto",
];

/**
 * Método está habilitado? Sem snapshot (v1) todos valem. Débito segue o
 * cartão (o snapshot v2 só tem "cartão").
 */
export function isPaymentMethodAllowed(
  terms: CommercialTermsV2 | null | undefined,
  method: string,
): boolean {
  if (!PROPOSAL_PAYMENT_METHODS.includes(method as ProposalPaymentMethod)) {
    return false;
  }
  if (!terms) return true;
  const m = terms.paymentMethods;
  switch (method) {
    case "pix":
      return m.pix.enabled;
    case "credit_card":
    case "debit_card":
      return m.creditCard.enabled;
    case "boleto":
      return m.boleto.enabled;
    default:
      return false;
  }
}

/**
 * Desconto Pix em basis points: SÓ para Pix (D6) e SÓ com a configuração
 * explícita ativa (`isPixDiscountActive`). Outros métodos, flag desligada,
 * `discountBps` 0/residual ou proposta v1 (sem snapshot): 0.
 */
export function pixDiscountBpsFor(
  terms: CommercialTermsV2 | null | undefined,
  method: string | null | undefined,
): number {
  return method === "pix" ? activePixDiscountBps(terms) : 0;
}

/** Aplica o desconto Pix em centavos, sem float. */
export function applyDiscountBps(cents: number, bps: number): number {
  if (bps <= 0) return cents;
  return Math.round((cents * (10_000 - bps)) / 10_000);
}

/**
 * Tipo de pagamento do Mercado Pago (`paymentType` da rota de checkout) →
 * método da proposta. `bank_transfer` é o Pix; `ticket`, o boleto.
 */
export function paymentTypeToMethod(
  paymentType: string,
): ProposalPaymentMethod | null {
  switch (paymentType) {
    case "bank_transfer":
      return "pix";
    case "ticket":
      return "boleto";
    case "credit_card":
      return "credit_card";
    case "debit_card":
      return "debit_card";
    default:
      return null;
  }
}

/**
 * Métodos que a cobrança de UMA proposta aceita. Se o cliente escolheu Pix no
 * aceite e o Pix tem desconto, a fatura foi emitida COM o desconto: só o Pix
 * a quita (o desconto não vale em cartão/boleto). Sem desconto, vale tudo o
 * que o snapshot habilita.
 */
export function allowedMethodsForCharge(
  terms: CommercialTermsV2 | null | undefined,
  chosenMethod: string | null | undefined,
): ProposalPaymentMethod[] {
  const enabled = PROPOSAL_PAYMENT_METHODS.filter((m) =>
    isPaymentMethodAllowed(terms, m),
  );
  if (chosenMethod === "pix" && pixDiscountBpsFor(terms, "pix") > 0) {
    return enabled.filter((m) => m === "pix");
  }
  return enabled;
}
