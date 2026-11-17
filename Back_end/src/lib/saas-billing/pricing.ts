import type { OfferSnapshot } from "../saas-catalog/publication";
import {
  SaasBillingError,
  type ChargeLine,
  type PricedCharge,
  type SaasBillingCycle,
  type SaasPricedPackageCode,
} from "./types";
import { CHARGE_FLOOR_CENTS, isAdjustmentLine } from "./adjustments";

const PACKAGE_LABEL: Record<SaasPricedPackageCode, string> = {
  free: "Basic",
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
  // Feature-038.3: só as linhas de abatimento (`discount.*`, `credit.*`) podem
  // ser negativas; com abatimento, o total respeita o piso.
  const adjusted = charge.lines.some((line) => isAdjustmentLine(line.code));
  if (
    charge.lines.length === 0 ||
    charge.lines.some((line) =>
      isAdjustmentLine(line.code)
        ? !Number.isSafeInteger(line.amountCents) || line.amountCents >= 0
        : !Number.isSafeInteger(line.amountCents) || line.amountCents <= 0,
    ) ||
    sum !== charge.amountCents ||
    charge.amountCents <= 0 ||
    (adjusted && charge.amountCents < CHARGE_FLOOR_CENTS)
  ) {
    throw new SaasBillingError("AMOUNT_INVALID", "linhas não fecham o total");
  }
}

/** Código da linha de complemento. A chave não leva ponto: o código se divide. */
export const ADDON_LINE_PREFIX = "addon.";

export function addonLineCode(addonKey: string, cycle: SaasBillingCycle) {
  return `${ADDON_LINE_PREFIX}${addonKey}.${cycle}`;
}

/** Chave do complemento a partir do código da linha, ou null se não for de complemento. */
export function addonKeyOfLine(code: string): string | null {
  const match = /^addon\.([a-z][a-z0-9_]{1,59})\.(monthly|yearly)$/.exec(code);
  return match ? match[1] : null;
}

/**
 * Linha de um complemento para um ciclo, só do snapshot congelado da versão.
 * Recusa complemento desconhecido, sem preço no ciclo ou incompatível com o
 * pacote cobrado (D26).
 */
export function priceAddonLine(
  snapshot: Pick<OfferSnapshot, "pricing">,
  addonKey: string,
  packageCode: SaasPricedPackageCode,
  cycle: SaasBillingCycle,
): ChargeLine {
  const addon = snapshot.pricing?.addons?.[addonKey];
  if (!addon) {
    throw new SaasBillingError("ADDON_UNKNOWN", "complemento inexistente");
  }
  if (!addon.packages.includes(packageCode)) {
    throw new SaasBillingError(
      "ADDON_INCOMPATIBLE",
      `o complemento ${addonKey} não é compatível com ${PACKAGE_LABEL[packageCode]}`,
    );
  }
  const amountCents =
    cycle === "monthly" ? addon.monthlyCents : addon.yearlyCents;
  if (amountCents === undefined) {
    throw new SaasBillingError(
      "PRICE_NOT_AVAILABLE",
      `sem preço ${CYCLE_LABEL[cycle]} para o complemento ${addonKey}`,
    );
  }
  if (!Number.isSafeInteger(amountCents) || amountCents <= 0) {
    throw new SaasBillingError("AMOUNT_INVALID", "valor da cobrança inválido");
  }
  return {
    code: addonLineCode(addonKey, cycle),
    description: `Complemento ${addonKey} ${CYCLE_LABEL[cycle]}`,
    amountCents,
  };
}

/** Cobrança de um período: pacote + complementos contratados, tudo do servidor. */
export function priceChargeWithAddons(
  snapshot: Pick<OfferSnapshot, "pricing">,
  packageCode: SaasPricedPackageCode,
  cycle: SaasBillingCycle,
  addonKeys: readonly string[],
): PricedCharge {
  const base = priceCharge(snapshot, packageCode, cycle);
  const unique = [...new Set(addonKeys)].sort();
  const addonLines = unique.map((key) =>
    priceAddonLine(snapshot, key, packageCode, cycle),
  );
  const lines = [...base.lines, ...addonLines];
  return {
    currency: base.currency,
    amountCents: lines.reduce((sum, line) => sum + line.amountCents, 0),
    lines,
  };
}
