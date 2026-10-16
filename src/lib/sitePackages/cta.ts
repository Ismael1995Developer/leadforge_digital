/**
 * Textos de CTA de um pacote público (PR 4E.9) — funções PURAS, usadas pelo
 * formulário de captura. A regra vem do `ctaType` e do `trialDays` do pacote
 * (nunca do rótulo livre `ctaLabel`, que é copy editável da vitrine):
 *  - TRIAL → "Começar teste grátis de N dias";
 *  - MERCADO_PAGO → "Continuar para pagamento" + meios aceitos e periodicidade;
 *  - demais → mesmos textos de antes.
 */

import type { PublicSitePackageDTO } from "./types";

type CtaInput = Pick<
  PublicSitePackageDTO,
  "ctaType" | "trialDays" | "price" | "pricePeriod"
>;

const DEFAULT_TRIAL_DAYS = 7;

export function dialogSubmitLabel(pkg: CtaInput): string {
  switch (pkg.ctaType) {
    case "MERCADO_PAGO":
      return "Continuar para pagamento";
    case "TRIAL": {
      const days = pkg.trialDays ?? DEFAULT_TRIAL_DAYS;
      return `Começar teste grátis de ${days} ${days === 1 ? "dia" : "dias"}`;
    }
    case "CUSTOM_URL":
      return "Continuar";
    default:
      return "Enviar solicitação";
  }
}

const PERIOD_LABEL: Record<CtaInput["pricePeriod"], string> = {
  MONTHLY: "por mês",
  YEARLY: "por ano",
  ONE_TIME: "pagamento único",
};

/** Linha informativa de compra direta; `null` fora do checkout. */
export function checkoutInfoLine(pkg: CtaInput): string | null {
  if (pkg.ctaType !== "MERCADO_PAGO") return null;
  const methods = "Pague com cartão, Pix ou boleto.";
  if (pkg.price === null || !(pkg.price > 0)) return methods;
  const price = new Intl.NumberFormat("pt-BR", {
    style: "currency",
    currency: "BRL",
  }).format(pkg.price);
  return `${price} ${PERIOD_LABEL[pkg.pricePeriod]} · ${methods}`;
}
