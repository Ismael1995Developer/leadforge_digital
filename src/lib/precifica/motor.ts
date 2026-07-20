/**
 * LeadForge Precifica — Fase 3: MOTOR de cálculo (função pura, testável).
 * Implementa a fórmula principal §17 do spec:
 *   1. custo mão de obra = horas × custo hora técnica (base × fator área)
 *   2. custo técnico ajustado = × multiplicador de complexidade
 *   3. custo total preliminar = + custos diretos + custos de terceiros
 *   4. reserva = preliminar × %reserva; custo total = preliminar + reserva
 *   5. preço-base = custo total ÷ (1 − margem − impostos − taxas − comissão)
 *   6. preço com SLA = base × (1 + %SLA)
 *   7. preço final = com SLA − desconto; recalcula margem
 * Gera 3 preços: mínimo (margem mínima), recomendado (margem padrão), premium.
 * NÃO acessa banco — recebe todo o contexto já resolvido (ver simulate() no
 * repository). Ver memory leadforge-precifica.
 */

import { BadRequestError } from "@/lib/api";

/** Contexto já resolvido do banco (custos e percentuais). */
export interface QuoteContext {
  /** custo-base por hora (custo operacional ÷ horas produtivas). */
  baseCostPerHour: number;
  areaFactor: number; // fator técnico da área (default 1)
  complexityMultiplier: number; // multiplicador de complexidade (default 1)
  slaPct: number; // adicional de SLA em fração (default 0)
  financialFee: number; // taxa financeira em fração (forma de pgto; default 0)
  operationalReserve: number; // fração
  defaultMargin: number; // fração
  minimumMargin: number; // fração
  taxRate: number; // fração
  commission: number; // fração
  roundingRule: number; // múltiplos de N reais (0 = sem arredondamento)
}

/** Parâmetros da simulação (quantidades e valores informados). */
export interface QuoteParams {
  hours: number;
  directCosts?: number;
  thirdPartyCosts?: number;
  discount?: number; // desconto em reais sobre o preço selecionado
  selectedTier?: PriceTier; // qual preço vira o "final" (default recomendado)
}

export type PriceTier = "minimo" | "recomendado" | "premium";

export interface QuoteResult {
  // Custos internos
  hours: number;
  hourlyCost: number; // custo da hora técnica (base × fator)
  laborCost: number;
  adjustedCost: number; // após complexidade
  directCosts: number;
  thirdPartyCosts: number;
  preliminaryCost: number;
  reserve: number;
  totalCost: number;
  // Percentuais aplicados (para o detalhamento)
  margins: { minima: number; padrao: number; premium: number };
  taxRate: number;
  commission: number;
  financialFee: number;
  slaPct: number;
  // Três preços (já arredondados)
  prices: { minimo: number; recomendado: number; premium: number };
  // Seleção + desconto
  selectedTier: PriceTier;
  selectedPrice: number;
  discount: number;
  finalPrice: number;
  /** Margem efetiva depois do desconto (fração). */
  effectiveMargin: number;
  /** true quando a margem final ficou abaixo da mínima (exige aprovação). */
  requiresApproval: boolean;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

/** Arredonda para o múltiplo de `rule` mais próximo (0 = sem arredondamento). */
function roundToRule(n: number, rule: number): number {
  if (!rule || rule <= 0) return round2(n);
  return Math.round(n / rule) * rule;
}

/**
 * Preço-base para uma dada margem (§17.5). Lança se a soma dos percentuais
 * fecha/estoura 100% (denominador ≤ 0) — §26.
 */
function basePriceForMargin(
  totalCost: number,
  margin: number,
  ctx: QuoteContext,
): number {
  const denom = 1 - margin - ctx.taxRate - ctx.financialFee - ctx.commission;
  if (denom <= 0) {
    throw new BadRequestError(
      "A soma de margem, impostos, taxas e comissão fecha 100% ou mais — " +
        "impossível calcular o preço. Reduza a margem ou os percentuais.",
    );
  }
  return totalCost / denom;
}

export function computeQuote(
  ctx: QuoteContext,
  params: QuoteParams,
): QuoteResult {
  if (ctx.baseCostPerHour <= 0) {
    throw new BadRequestError(
      "Sem custo por hora calculado. Cadastre as despesas compartilhadas e as " +
        "horas produtivas em Configurações → Precificação.",
    );
  }
  if (params.hours <= 0) {
    throw new BadRequestError("Informe as horas estimadas (maior que zero).");
  }

  const hourlyCost = ctx.baseCostPerHour * ctx.areaFactor;
  const laborCost = params.hours * hourlyCost;
  const adjustedCost = laborCost * ctx.complexityMultiplier;
  const directCosts = params.directCosts ?? 0;
  const thirdPartyCosts = params.thirdPartyCosts ?? 0;
  const preliminaryCost = adjustedCost + directCosts + thirdPartyCosts;
  const reserve = preliminaryCost * ctx.operationalReserve;
  const totalCost = preliminaryCost + reserve;

  // Margem premium = padrão + o mesmo intervalo (padrão − mínima) acima, MAS
  // limitada a uma margem viável (denominador > 0). Sem esse teto, uma config
  // com margem alta + taxa da forma de pagamento poderia fazer o denominador do
  // premium fechar 100% e QUEBRAR o cálculo inteiro (mínimo e recomendado
  // válidos nunca seriam retornados). Aqui o premium só degrada pra maior preço
  // viável; se o próprio recomendado for inviável, basePriceForMargin lança
  // normalmente (comportamento correto do §26).
  const maxViableMargin =
    1 - ctx.taxRate - ctx.financialFee - ctx.commission - 0.001;
  const premiumMargin = Math.min(
    ctx.defaultMargin + (ctx.defaultMargin - ctx.minimumMargin),
    Math.max(ctx.defaultMargin, maxViableMargin),
  );

  const withSla = (base: number) => base * (1 + ctx.slaPct);

  const prices = {
    minimo: roundToRule(
      withSla(basePriceForMargin(totalCost, ctx.minimumMargin, ctx)),
      ctx.roundingRule,
    ),
    recomendado: roundToRule(
      withSla(basePriceForMargin(totalCost, ctx.defaultMargin, ctx)),
      ctx.roundingRule,
    ),
    premium: roundToRule(
      withSla(basePriceForMargin(totalCost, premiumMargin, ctx)),
      ctx.roundingRule,
    ),
  };

  const selectedTier: PriceTier = params.selectedTier ?? "recomendado";
  const selectedPrice = prices[selectedTier];
  const discount = params.discount ?? 0;
  const finalPrice = Math.max(0, round2(selectedPrice - discount));

  // Margem efetiva depois do desconto (§17.7): a partir do preço final,
  // remove o SLA e resolve a margem que sobra sobre o preço de venda.
  const priceBeforeSla = finalPrice / (1 + ctx.slaPct);
  const effectiveMargin =
    priceBeforeSla > 0
      ? 1 -
        ctx.taxRate -
        ctx.financialFee -
        ctx.commission -
        totalCost / priceBeforeSla
      : 0;
  const requiresApproval = effectiveMargin < ctx.minimumMargin;

  return {
    hours: params.hours,
    hourlyCost: round2(hourlyCost),
    laborCost: round2(laborCost),
    adjustedCost: round2(adjustedCost),
    directCosts: round2(directCosts),
    thirdPartyCosts: round2(thirdPartyCosts),
    preliminaryCost: round2(preliminaryCost),
    reserve: round2(reserve),
    totalCost: round2(totalCost),
    margins: {
      minima: ctx.minimumMargin,
      padrao: ctx.defaultMargin,
      premium: premiumMargin,
    },
    taxRate: ctx.taxRate,
    commission: ctx.commission,
    financialFee: ctx.financialFee,
    slaPct: ctx.slaPct,
    prices,
    selectedTier,
    selectedPrice,
    discount: round2(discount),
    finalPrice,
    effectiveMargin: round2(effectiveMargin),
    requiresApproval,
  };
}

// ============================ Gestão de tráfego (§13) ============================

export type TrafficModality = "fixa" | "hibrida";

/** Entrada da precificação de tráfego (§13). Percentuais em fração (0-1). */
export interface TrafficInput {
  modalidade: TrafficModality;
  mediaInvestment?: number; // investimento previsto em mídia (§13.3)
  managementPercent?: number; // % de gestão sobre a mídia (híbrida)
  mediaCeiling?: number; // faixa máxima de mídia (fixa) — acima disso sugere híbrida
  performanceBonus?: number; // bônus por performance estimado (§13.4)
}

export interface TrafficResult {
  modalidade: TrafficModality;
  /** Mensalidade-base = preço selecionado do motor (calculado das horas). */
  baseMonthly: number;
  /** Parcela vinda da mídia = investimento × % de gestão (só híbrida). */
  managementFromMedia: number;
  /** Preço mínimo viável do motor (piso da mensalidade). */
  minViable: number;
  /** Mensalidade final: max(mínimo, base + %mídia) + bônus (§13.2). */
  monthlyFinal: number;
  mediaInvestment: number;
  performanceBonus: number;
  /** Fixa: investimento de mídia ultrapassou a faixa → sugerir híbrida (§13.1). */
  exceedsCeiling: boolean;
}

/**
 * Aplica a modalidade de tráfego (§13) sobre o resultado do motor. A gestão
 * nunca fica abaixo do preço mínimo viável (§13.2). Função PURA.
 */
export function computeTraffic(
  quote: QuoteResult,
  input: TrafficInput,
): TrafficResult {
  const media = input.mediaInvestment ?? 0;
  const base = quote.selectedPrice; // mensalidade-base = preço selecionado
  const minViable = quote.prices.minimo;
  const bonus = input.performanceBonus ?? 0;

  if (input.modalidade === "hibrida") {
    const fromMedia = media * (input.managementPercent ?? 0);
    // Mensalidade final = max(mínimo viável, base + %mídia), depois soma o bônus.
    const monthlyBeforeBonus = Math.max(minViable, base + fromMedia);
    return {
      modalidade: "hibrida",
      baseMonthly: round2(base),
      managementFromMedia: round2(fromMedia),
      minViable: round2(minViable),
      monthlyFinal: round2(monthlyBeforeBonus + bonus),
      mediaInvestment: round2(media),
      performanceBonus: round2(bonus),
      exceedsCeiling: false,
    };
  }

  // Fixa: a mensalidade é o próprio preço do motor; mídia é separada. Se o
  // investimento passar da faixa máxima, sinaliza pra migrar pra híbrida.
  const ceiling = input.mediaCeiling ?? 0;
  return {
    modalidade: "fixa",
    baseMonthly: round2(base),
    managementFromMedia: 0,
    minViable: round2(minViable),
    monthlyFinal: round2(base + bonus),
    mediaInvestment: round2(media),
    performanceBonus: round2(bonus),
    exceedsCeiling: ceiling > 0 && media > ceiling,
  };
}
