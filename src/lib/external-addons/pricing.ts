export interface ExternalAddonPricingInput {
  costAmount: number;
  exchangeRateToBRL: number;
  targetMarginPercent: number;
  manualSalePrice?: number | null;
}

export interface ExternalAddonPricingResult {
  costBRL: number;
  suggestedPrice: number;
  salePrice: number;
  grossProfit: number;
  effectiveMarginPercent: number;
}

function round2(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

/**
 * Calcula preco por margem sobre a venda: custo / (1 - margem). O valor de
 * margem usa pontos percentuais (30 = 30%), como exibido no cadastro.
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
  if (
    !Number.isFinite(targetMarginPercent) ||
    targetMarginPercent < 0 ||
    targetMarginPercent >= 100
  ) {
    throw new Error("A margem deve estar entre 0% e menos de 100%.");
  }

  const costBRL = round2(costAmount * exchangeRateToBRL);
  const suggestedPrice = round2(costBRL / (1 - targetMarginPercent / 100));
  const salePrice = round2(input.manualSalePrice ?? suggestedPrice);
  const grossProfit = round2(salePrice - costBRL);
  const effectiveMarginPercent =
    salePrice > 0 ? round2((grossProfit / salePrice) * 100) : 0;

  return {
    costBRL,
    suggestedPrice,
    salePrice,
    grossProfit,
    effectiveMarginPercent,
  };
}

/** Custo alocado ao item comercial, inclusive para quantidades fracionarias. */
export function externalAddonCostForQuantity(
  costBRL: number,
  quantity = 1,
): number {
  if (!Number.isFinite(quantity) || quantity <= 0) {
    throw new Error("A quantidade deve ser maior que zero.");
  }
  return round2(costBRL * quantity);
}
