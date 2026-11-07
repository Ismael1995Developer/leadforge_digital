import type { OfferSnapshot } from "../saas-catalog/publication";
import {
  SaasBillingError,
  type ChargeLine,
  type PricedCharge,
  type SaasBillingCycle,
  type SaasPricedPackageCode,
} from "./types";

const PACKAGE_LABEL: Record<SaasPricedPackageCode, string> = {
  plus: "Plus",
  premium: "Premium",
};
const CYCLE_LABEL: Record<SaasBillingCycle, string> = {
  monthly: "mensal",
  yearly: "anual",
};

/**
 * Preço da cobrança de um período, calculado só no servidor a partir do
 * snapshot congelado da versão da oferta. O cliente informa pacote e ciclo,
 * nunca valor. Sem preço para a combinação, recusa: não há valor padrão nem
 * "grátis por omissão". O Free não tem preço e não passa por aqui.
 */
export function priceCharge(
  snapshot: Pick<OfferSnapshot, "pricing">,
  packageCode: SaasPricedPackageCode,
  cycle: SaasBillingCycle,
): PricedCharge {
  const pricing = snapshot.pricing;
  if (!pricing) {
    throw new SaasBillingError(
      "PRICING_ABSENT",
      "a versão da oferta não tem preço",
    );
  }
  const price = pricing.packages[packageCode];
  const amountCents =
    cycle === "monthly" ? price?.monthlyCents : price?.yearlyCents;
  if (amountCents === undefined) {
    throw new SaasBillingError(
      "PRICE_NOT_AVAILABLE",
      `sem preço ${CYCLE_LABEL[cycle]} para ${PACKAGE_LABEL[packageCode]}`,
    );
  }
  if (!Number.isSafeInteger(amountCents) || amountCents <= 0) {
    throw new SaasBillingError("AMOUNT_INVALID", "valor da cobrança inválido");
  }
  const line: ChargeLine = {
    code: `${packageCode}.${cycle}`,
    description: `${PACKAGE_LABEL[packageCode]} ${CYCLE_LABEL[cycle]}`,
    amountCents,
  };
  return { currency: pricing.currency, amountCents, lines: [line] };
}

/** Confere a invariante que o banco também exige: soma das linhas = total. */
export function assertChargeConsistent(charge: PricedCharge): void {
  const sum = charge.lines.reduce((acc, line) => acc + line.amountCents, 0);
  if (
    charge.lines.length === 0 ||
    charge.lines.some(
      (line) =>
        !Number.isSafeInteger(line.amountCents) || line.amountCents <= 0,
    ) ||
    sum !== charge.amountCents ||
    charge.amountCents <= 0
  ) {
    throw new SaasBillingError("AMOUNT_INVALID", "linhas não fecham o total");
  }
}
