import {
  activePixDiscountBps,
  type CommercialTermsV2,
} from "./commercial-terms";

export const RECURRING_CADENCE_MONTHS = [1, 3, 6, 12] as const;

export const RECURRING_CADENCE_LABELS: Record<number, string> = {
  1: "Mensal",
  3: "Trimestral",
  6: "Semestral",
  12: "Anual",
};

export function contractTermLabel(months: number): string {
  return `${months} ${months === 1 ? "mês" : "meses"}`;
}

export function enabledPaymentMethodLabels(terms: CommercialTermsV2): string[] {
  const { pix, creditCard, boleto } = terms.paymentMethods;
  const labels: string[] = [];
  if (pix.enabled) {
    labels.push(
      activePixDiscountBps(terms) > 0
        ? `Pix (${formatBps(activePixDiscountBps(terms))} de desconto)`
        : "Pix",
    );
  }
  if (creditCard.enabled) {
    labels.push(`Cartão de crédito (até ${creditCard.maxInstallments}x)`);
  }
  if (boleto.enabled) labels.push("Boleto");
  return labels;
}

export function formatBps(bps: number): string {
  return `${new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 2 }).format(
    bps / 100,
  )}%`;
}
