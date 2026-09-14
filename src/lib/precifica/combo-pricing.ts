/**
 * LeadForge Precifica — Fase 5: precificação automática de combo (§11).
 * Funções puras, testáveis — não acessam banco (recebem os itens já
 * resolvidos). Ver motor.ts para o mesmo padrão aplicado ao serviço.
 */

import type { ServiceNature } from "./catalogo-types";

export interface ComboPricingItem {
  serviceId: string;
  minPrice: number;
  idealPrice: number;
  premiumPrice: number;
  nature: ServiceNature | null;
  quantity: number;
}

export interface ComboExternalAddonPricingItem {
  costBRL: number;
  salePrice: number;
  saleBillingPeriod: "MONTHLY" | "YEARLY" | "ONE_TIME";
  quantity: number;
}

export type ComboDiscountType = "NONE" | "PERCENT" | "FIXED";

export interface ComboDiscountInput {
  type: ComboDiscountType;
  /** Fração (0-1) para PERCENT, valor em R$ para FIXED. Ignorado se NONE. */
  value: number;
}

export interface ComboPricingResult {
  minPrice: number;
  idealPrice: number;
  premiumPrice: number;
  /** Soma do idealPrice dos itens de natureza AVULSO — entrega única de implantação. */
  setupPrice: number;
  /** Soma dos mínimos ×qtd — o combo não deveria ser vendido abaixo disso. */
  floorPrice: number;
  discountAmount: number;
  /** idealPrice − desconto. Pode ficar abaixo do floorPrice (ver requiresApproval). */
  finalPrice: number;
  /** true quando o desconto faz o preço final furar o piso protegido. */
  requiresApproval: boolean;
  externalAddonCost: number;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

/** Soma automática dos itens do combo (§11), com desconto opcional e piso protegido. */
export function computeComboPricing(
  items: ComboPricingItem[],
  discount?: ComboDiscountInput,
  externalAddons: ComboExternalAddonPricingItem[] = [],
): ComboPricingResult {
  let minPrice = 0;
  let idealPrice = 0;
  let premiumPrice = 0;
  let setupPrice = 0;
  let externalAddonCost = 0;
  for (const item of items) {
    const qty = item.quantity > 0 ? item.quantity : 1;
    minPrice += item.minPrice * qty;
    idealPrice += item.idealPrice * qty;
    premiumPrice += item.premiumPrice * qty;
    if (item.nature === "AVULSO") {
      setupPrice += item.idealPrice * qty;
    }
  }
  for (const addon of externalAddons) {
    const qty = addon.quantity > 0 ? addon.quantity : 1;
    externalAddonCost += addon.costBRL * qty;
    if (addon.saleBillingPeriod === "ONE_TIME") {
      setupPrice += addon.salePrice * qty;
    } else {
      minPrice += addon.costBRL * qty;
      idealPrice += addon.salePrice * qty;
      premiumPrice += addon.salePrice * qty;
    }
  }

  const floorPrice = minPrice;
  let discountAmount = 0;
  if (discount && discount.type !== "NONE" && discount.value > 0) {
    discountAmount =
      discount.type === "PERCENT"
        ? idealPrice * discount.value
        : discount.value;
  }
  const rawFinal = idealPrice - discountAmount;
  const finalPrice = Math.max(rawFinal, 0);
  const requiresApproval = rawFinal < floorPrice;

  return {
    minPrice: round2(minPrice),
    idealPrice: round2(idealPrice),
    premiumPrice: round2(premiumPrice),
    setupPrice: round2(setupPrice),
    floorPrice: round2(floorPrice),
    discountAmount: round2(discountAmount),
    finalPrice: round2(finalPrice),
    requiresApproval,
    externalAddonCost: round2(externalAddonCost),
  };
}

export interface ServiceComponentRef {
  serviceId: string;
  name: string;
  consolidatable: boolean;
}

export interface ConsolidatableGroup {
  name: string;
  occurrences: number;
  serviceIds: string[];
}

/**
 * Componentes marcados "consolidável" (§11) que aparecem em mais de um
 * serviço selecionado no combo — candidatos a não cobrar duplicado (reunião
 * de diagnóstico, relatório mensal...). Só informativo: não altera o preço
 * automaticamente, quem monta o combo decide o desconto de consolidação.
 */
export function detectConsolidatableComponents(
  components: ServiceComponentRef[],
): ConsolidatableGroup[] {
  const groups = new Map<
    string,
    { displayName: string; serviceIds: Set<string> }
  >();
  for (const c of components) {
    if (!c.consolidatable) continue;
    const key = c.name.trim().toLowerCase();
    if (!key) continue;
    const g = groups.get(key) ?? {
      displayName: c.name.trim(),
      serviceIds: new Set<string>(),
    };
    g.serviceIds.add(c.serviceId);
    groups.set(key, g);
  }

  const result: ConsolidatableGroup[] = [];
  for (const g of groups.values()) {
    if (g.serviceIds.size > 1) {
      result.push({
        name: g.displayName,
        occurrences: g.serviceIds.size,
        serviceIds: [...g.serviceIds],
      });
    }
  }
  return result;
}
