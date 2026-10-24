/**
 * Matemática de custo/preço dos recursos externos. Funções puras — nenhuma
 * lê banco, e é aqui que mora a diferença entre os modelos de cobrança.
 *
 * Modelo de agência (MONTHLY_FIXED_WITH_CAPACITY): a LeadForge paga UMA
 * assinatura ao fornecedor com teto de capacidade (ex.: Postiz Pro, US$ 49 por
 * 30 canais) e atende vários clientes dentro dela. Então o custo de um item
 * comercial é o RATEIO por unidade — nunca o valor cheio do plano multiplicado
 * pela quantidade, e nunca o plano dividido pelo número de clientes (que
 * mudaria o custo de todo mundo a cada cliente novo).
 *
 * Nos demais modos a unidade é o próprio custo cheio, exatamente como antes.
 */

export type ExternalAddonCostBillingModeValue =
  | "MONTHLY_FIXED"
  | "PER_CLIENT_MONTHLY"
  | "PER_UNIT_MONTHLY"
  | "ONE_TIME"
  | "MONTHLY_FIXED_WITH_CAPACITY";

export interface ExternalAddonCapacityInput {
  /** Ausente = modelo sem capacidade; a unidade é o custo cheio (padrão antigo). */
  costBillingMode?: ExternalAddonCostBillingModeValue | null;
  /** Teto do plano. Só usado no modo com capacidade. */
  capacityUnits?: number | null;
}

export interface ExternalAddonPricingInput extends ExternalAddonCapacityInput {
  costAmount: number;
  exchangeRateToBRL: number;
  targetMarginPercent: number;
  manualSalePrice?: number | null;
}

export interface ExternalAddonPricingResult {
  /** Custo total pago ao fornecedor (plano cheio) em BRL. */
  costBRL: number;
  /** Custo de UMA unidade de capacidade — base do preço comercial. */
  unitCostBRL: number;
  suggestedPrice: number;
  salePrice: number;
  grossProfit: number;
  effectiveMarginPercent: number;
}

function round2(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

function hasCapacity(input: ExternalAddonCapacityInput): boolean {
  return input.costBillingMode === "MONTHLY_FIXED_WITH_CAPACITY";
}

/**
 * Custo de uma unidade de capacidade. Capacidade ausente, zero ou negativa
 * devolve 0 em vez de dividir por zero: o plano fica visivelmente mal
 * configurado (custo alocado zerado + alerta na UI) em vez de produzir
 * Infinity/NaN e contaminar preço de serviço e proposta.
 */
export function externalAddonUnitCost(
  costBRL: number,
  input: ExternalAddonCapacityInput,
): number {
  if (!hasCapacity(input)) return round2(costBRL);
  const capacity = input.capacityUnits ?? 0;
  if (!Number.isFinite(capacity) || capacity <= 0) return 0;
  return round2(costBRL / capacity);
}

/** Custo alocado a um item comercial, já no modelo de cobrança correto. */
export function externalAddonAllocatedCost(
  costBRL: number,
  input: ExternalAddonCapacityInput,
  quantity = 1,
): number {
  if (!Number.isFinite(quantity) || quantity <= 0) {
    throw new Error("A quantidade deve ser maior que zero.");
  }
  return round2(externalAddonUnitCost(costBRL, input) * quantity);
}

/** Preço por margem SOBRE A VENDA: custo / (1 - margem). Nunca custo × (1 + margem). */
export function externalAddonPriceForCost(
  costBRL: number,
  targetMarginPercent: number,
): number {
  if (
    !Number.isFinite(targetMarginPercent) ||
    targetMarginPercent < 0 ||
    targetMarginPercent >= 100
  ) {
    throw new Error("A margem deve estar entre 0% e menos de 100%.");
  }
  return round2(costBRL / (1 - targetMarginPercent / 100));
}

/** Percentual de uso da capacidade. Capacidade zero/ausente devolve 0. */
export function externalAddonUtilizationPercent(
  usedUnits: number,
  capacityUnits: number | null | undefined,
): number {
  const capacity = capacityUnits ?? 0;
  if (!Number.isFinite(capacity) || capacity <= 0) return 0;
  if (!Number.isFinite(usedUnits) || usedUnits <= 0) return 0;
  return round2((usedUnits / capacity) * 100);
}

/** Margem efetiva sobre a receita. Receita zero devolve 0, nunca divide por zero. */
export function externalAddonEffectiveMargin(
  revenue: number,
  cost: number,
): { grossProfit: number; effectiveMarginPercent: number } {
  const grossProfit = round2(revenue - cost);
  if (!Number.isFinite(revenue) || revenue <= 0) {
    return { grossProfit, effectiveMarginPercent: 0 };
  }
  return {
    grossProfit,
    effectiveMarginPercent: round2((grossProfit / revenue) * 100),
  };
}

/**
 * Preço comercial do add-on. A base é o custo UNITÁRIO: num plano com
 * capacidade, vender "Postiz" para um cliente não pode custar o plano inteiro.
 */
export function calculateExternalAddonPricing(
  input: ExternalAddonPricingInput,
): ExternalAddonPricingResult {
  const { costAmount, exchangeRateToBRL, targetMarginPercent } = input;
  if (!Number.isFinite(costAmount) || costAmount < 0) {
    throw new Error("O custo deve ser um numero nao negativo.");
  }
  if (!Number.isFinite(exchangeRateToBRL) || exchangeRateToBRL <= 0) {
    throw new Error("O cambio para BRL deve ser maior que zero.");
  }

  const costBRL = round2(costAmount * exchangeRateToBRL);
  const unitCostBRL = externalAddonUnitCost(costBRL, input);
  const suggestedPrice = externalAddonPriceForCost(
    unitCostBRL,
    targetMarginPercent,
  );
  const salePrice = round2(input.manualSalePrice ?? suggestedPrice);
  const { grossProfit, effectiveMarginPercent } = externalAddonEffectiveMargin(
    salePrice,
    unitCostBRL,
  );

  return {
    costBRL,
    unitCostBRL,
    suggestedPrice,
    salePrice,
    grossProfit,
    effectiveMarginPercent,
  };
}
