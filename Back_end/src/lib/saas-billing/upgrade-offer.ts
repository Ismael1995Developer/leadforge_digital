/**
 * Oferta de upgrade dos e-mails (Feature-037). Puro: recebe a oferta PÚBLICA
 * vigente (`getPublicOffer`, só preço `approved`) e o plano/ciclo da cobrança, e
 * devolve o próximo passo — ou `null`, quando não há para onde subir ou falta
 * preço publicado (nunca inventa número).
 *
 * - Basic → Plus, Plus → Premium, no mesmo ciclo;
 * - Premium mensal → Premium anual, com a economia calculada da própria oferta;
 * - Premium anual → nada.
 *
 * A troca vale a partir da próxima renovação (regra D21 de `changes.ts`): o
 * texto do e-mail diz isso; aqui não se cobra nem se agenda nada.
 */

import type {
  PublicOffer,
  PublicOfferPackage,
} from "@backend/lib/saas-catalog/public-offer";
import type {
  SaasBillingCycle,
  SaasPackageCode,
} from "@backend/lib/saas-catalog/types";

export interface UpgradeOffer {
  kind: "package" | "yearly";
  /** Nome exibido do plano de destino (o do Master). */
  targetLabel: string;
  targetCode: SaasPackageCode;
  cycle: SaasBillingCycle;
  /** Preço do destino no ciclo, em centavos. */
  priceCents: number;
  /** Só no `yearly`: 12 × mensal − anual. */
  savingsCents: number | null;
  /** O que o destino traz a mais (texto puro, no máximo 4). */
  highlights: string[];
  /** Caminho relativo da área do assinante com plano e ciclo marcados. */
  path: string;
}

const NEXT: Partial<Record<SaasPackageCode, SaasPackageCode>> = {
  free: "plus",
  plus: "premium",
};

/** Código do pacote no parâmetro `plano` da URL (`free` aparece como `basic`). */
const PLAN_PARAM: Record<SaasPackageCode, string> = {
  free: "basic",
  plus: "plus",
  premium: "premium",
};

const MAX_HIGHLIGHTS = 4;

function priceOf(pkg: PublicOfferPackage, cycle: SaasBillingCycle) {
  return cycle === "yearly" ? pkg.yearlyCents : pkg.monthlyCents;
}

function amountText(amount: number, unit: string | null): string {
  const n = amount.toLocaleString("pt-BR");
  return unit ? `${n} ${unit}` : n;
}

/** Diferença entre dois pacotes, em frases curtas. */
export function packageHighlights(
  current: PublicOfferPackage | undefined,
  target: PublicOfferPackage,
): string[] {
  const out: string[] = [];
  const byLabel = new Map((current?.modules ?? []).map((m) => [m.label, m]));
  for (const item of target.modules) {
    if (item.planned) continue;
    const before = byLabel.get(item.label);
    if (!before) {
      out.push(`Módulo ${item.label}`);
      continue;
    }
    if (item.write && !before.write) {
      out.push(`${item.label} com edição completa`);
    }
    for (const limit of item.limits) {
      const old = before.limits.find((l) => l.label === limit.label);
      if (!old || limit.amount > old.amount) {
        out.push(`${limit.label}: até ${amountText(limit.amount, limit.unit)}`);
      }
    }
  }
  return out.slice(0, MAX_HIGHLIGHTS);
}

export function pickUpgrade(input: {
  offer: PublicOffer | null;
  packageCode: SaasPackageCode;
  cycle: SaasBillingCycle;
}): UpgradeOffer | null {
  const { offer, packageCode, cycle } = input;
  if (!offer) return null;
  const find = (code: SaasPackageCode) =>
    offer.packages.find((p) => p.code === code);
  const path = (code: SaasPackageCode, c: SaasBillingCycle) =>
    `/conta/plano?produto=${offer.productKey}&plano=${PLAN_PARAM[code]}&ciclo=${c}`;

  const nextCode = NEXT[packageCode];
  if (nextCode) {
    const target = find(nextCode);
    const price = target ? priceOf(target, cycle) : null;
    if (!target || price === null || price <= 0) return null;
    return {
      kind: "package",
      targetLabel: target.label,
      targetCode: nextCode,
      cycle,
      priceCents: price,
      savingsCents: null,
      highlights: packageHighlights(find(packageCode), target),
      path: path(nextCode, cycle),
    };
  }

  // Topo da grade: só resta trocar o mensal pelo anual, se compensar.
  if (packageCode === "premium" && cycle === "monthly") {
    const premium = find("premium");
    const monthly = premium?.monthlyCents ?? null;
    const yearly = premium?.yearlyCents ?? null;
    if (!premium || monthly === null || yearly === null) return null;
    const savings = monthly * 12 - yearly;
    if (savings <= 0) return null;
    return {
      kind: "yearly",
      targetLabel: premium.label,
      targetCode: "premium",
      cycle: "yearly",
      priceCents: yearly,
      savingsCents: savings,
      highlights: [],
      path: path("premium", "yearly"),
    };
  }
  return null;
}
