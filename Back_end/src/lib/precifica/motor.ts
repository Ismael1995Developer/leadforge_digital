/**
 * LeadForge Precifica — Fase 3: MOTOR de cálculo (função pura, testável).
 * Implementa a fórmula principal §17 do spec:
 *   1. custo mão de obra = horas × custo hora técnica (base × fator área)
 *   2. custo técnico ajustado = × multiplicador de complexidade
 *   3. custo total preliminar = + custos diretos + custos de terceiros
 *   4. reserva = preliminar × %reserva; custo total = preliminar + reserva
 *   5. preço-base = custo total ÷ (1 − margem − impostos − comissão)
 *   6. preço final = base − desconto; recalcula margem
 * Gera 3 preços: mínimo (margem mínima), recomendado (margem padrão) e
 * premium = MESMA margem padrão com o adicional de SLA por cima (§12.1,
 * ajuste 2026-07-22): é o preço de prioridade — "pague mais para priorizar".
 * Com SLA Normal (0%) premium e recomendado coincidem; com Prioritário/
 * Urgente/Crítico o premium sobe proporcionalmente, e mínimo/recomendado
 * ficam no ritmo normal, sem o adicional.
 *
 * Precificação por componente (Fase 3 do catálogo dinâmico, §4/§6): quando o
 * serviço tem componentes, o custo de mão de obra passa a ser a SOMA de cada
 * componente HOURS usando o fator técnico da SUA PRÓPRIA área (em vez do
 * fator único do serviço todo) — mais preciso quando um serviço mistura
 * especialidades (ex.: campanha de tráfego com criativos de Design).
 * Componentes não-HOURS (UNIT/RECURRING/YEARLY) não são horas de trabalho;
 * somam como custo direto (unitPrice × quantidade), igual a `directCosts`.
 * Sem componentes, o cálculo cai no fator único do contexto (compatível).
 *
 * NÃO acessa banco — recebe todo o contexto já resolvido (ver simulate() no
 * repository). Ver memory leadforge-precifica.
 */

import { BadRequestError } from "@backend/lib/api-errors";

/**
 * Modo de arredondamento do preço final — opções fixas (sem valor livre, que
 * permitia múltiplos quebrados e desestruturava o cálculo).
 */
export type RoundingMode = "NONE" | "MULT_5" | "MULT_10" | "EVEN" | "ODD";

/** Contexto já resolvido do banco (custos e percentuais). */
export interface QuoteContext {
  /** custo-base por hora (custo operacional ÷ horas produtivas). */
  baseCostPerHour: number;
  areaFactor: number; // fator técnico da área (default 1)
  complexityMultiplier: number; // multiplicador de complexidade (default 1)
  slaPct: number; // adicional de SLA em fração (default 0)
  operationalReserve: number; // fração
  defaultMargin: number; // fração
  minimumMargin: number; // fração
  taxRate: number; // fração
  commission: number; // fração
  roundingMode: RoundingMode; // como fechar o preço final
}

/**
 * Componente já resolvido (fator de área calculado a partir do
 * technicalAreaId próprio, ou o do serviço quando ausente — ver simulate()).
 */
export interface QuoteComponentInput {
  kind: "HOURS" | "UNIT" | "RECURRING" | "YEARLY";
  hours?: number;
  unitPrice?: number;
  quantity: number;
  areaFactor: number;
}

/** Parâmetros da simulação (quantidades e valores informados). */
export interface QuoteParams {
  hours: number;
  directCosts?: number;
  thirdPartyCosts?: number;
  discount?: number; // desconto em reais sobre o preço selecionado
  selectedTier?: PriceTier; // qual preço vira o "final" (default recomendado)
  /** Presente e não-vazio → precifica por componente (ver cabeçalho). */
  components?: QuoteComponentInput[];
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

/** Fecha o preço conforme o modo escolhido nos parâmetros. */
function roundPrice(n: number, mode: RoundingMode): number {
  switch (mode) {
    case "MULT_5":
      return Math.round(n / 5) * 5;
    case "MULT_10":
      return Math.round(n / 10) * 10;
    case "EVEN":
      return Math.round(n / 2) * 2;
    case "ODD":
      // inteiro ímpar mais próximo (nunca abaixo de R$ 1)
      return Math.max(1, Math.round((n - 1) / 2) * 2 + 1);
    default:
      return round2(n);
  }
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
  const denom = 1 - margin - ctx.taxRate - ctx.commission;
  if (denom <= 0) {
    throw new BadRequestError(
      "A soma de margem, impostos e comissão fecha 100% ou mais — " +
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
  const components = params.components ?? [];
  const hasComponents = components.length > 0;
  if (!hasComponents && params.hours <= 0) {
    throw new BadRequestError("Informe as horas estimadas (maior que zero).");
  }

  // Sem componentes: um fator de área único pro serviço inteiro (compatível
  // com o cálculo original). Com componentes: soma cada HOURS pelo custo da
  // SUA área; UNIT/RECURRING/YEARLY somam como custo direto (não são horas).
  let laborCost: number;
  let effectiveHours: number;
  let componentDirectCosts = 0;
  if (hasComponents) {
    let hoursCost = 0;
    let hoursSum = 0;
    for (const c of components) {
      const qty = c.quantity > 0 ? c.quantity : 1;
      if (c.kind === "HOURS") {
        const h = (c.hours ?? 0) * qty;
        hoursSum += h;
        hoursCost += h * ctx.baseCostPerHour * c.areaFactor;
      } else {
        componentDirectCosts += (c.unitPrice ?? 0) * qty;
      }
    }
    laborCost = hoursCost;
    effectiveHours = hoursSum;
  } else {
    laborCost = params.hours * ctx.baseCostPerHour * ctx.areaFactor;
    effectiveHours = params.hours;
  }
  // Custo-hora médio efetivo — informativo (não há um fator único quando os
  // componentes usam áreas diferentes).
  const hourlyCost =
    effectiveHours > 0
      ? laborCost / effectiveHours
      : ctx.baseCostPerHour * ctx.areaFactor;

  const adjustedCost = laborCost * ctx.complexityMultiplier;
  const directCosts = (params.directCosts ?? 0) + componentDirectCosts;
  const thirdPartyCosts = params.thirdPartyCosts ?? 0;
  const preliminaryCost = adjustedCost + directCosts + thirdPartyCosts;
  const reserve = preliminaryCost * ctx.operationalReserve;
  const totalCost = preliminaryCost + reserve;

  // Premium usa a MESMA margem padrão do recomendado; o que o diferencia é o
  // adicional de SLA aplicado por cima (ajuste 2026-07-22 — antes usava uma
  // margem extrapolada padrão+(padrão−mínima), que inflava o premium mesmo
  // sem urgência nenhuma).
  const prices = {
    minimo: roundPrice(
      basePriceForMargin(totalCost, ctx.minimumMargin, ctx),
      ctx.roundingMode,
    ),
    recomendado: roundPrice(
      basePriceForMargin(totalCost, ctx.defaultMargin, ctx),
      ctx.roundingMode,
    ),
    premium: roundPrice(
      basePriceForMargin(totalCost, ctx.defaultMargin, ctx) * (1 + ctx.slaPct),
      ctx.roundingMode,
    ),
  };

  const selectedTier: PriceTier = params.selectedTier ?? "recomendado";
  const selectedPrice = prices[selectedTier];
  const discount = params.discount ?? 0;
  const finalPrice = Math.max(0, round2(selectedPrice - discount));

  // O adicional de SLA só está embutido no preço quando o tier selecionado é
  // o premium (única faixa que carrega o adicional) — precisa ser removido
  // antes de recalcular a margem efetiva.
  const slaFactor = selectedTier === "premium" ? 1 + ctx.slaPct : 1;
  const priceBeforeSla = finalPrice / slaFactor;
  const effectiveMargin =
    priceBeforeSla > 0
      ? 1 - ctx.taxRate - ctx.commission - totalCost / priceBeforeSla
      : 0;
  const requiresApproval = effectiveMargin < ctx.minimumMargin;

  return {
    hours: effectiveHours,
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
      // premium usa a mesma margem padrão — o diferencial é o adicional de SLA
      premium: ctx.defaultMargin,
    },
    taxRate: ctx.taxRate,
    commission: ctx.commission,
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
  mediaInvestment?: number;
  managementPercent?: number;
  mediaCeiling?: number;
  performanceBonus?: number;
}

export interface TrafficResult {
  modalidade: TrafficModality;
  baseMonthly: number;
  managementFromMedia: number;
  minViable: number;
  monthlyFinal: number;
  mediaInvestment: number;
  performanceBonus: number;
  exceedsCeiling: boolean;
}

export function computeTraffic(
  quote: QuoteResult,
  input: TrafficInput,
): TrafficResult {
  const media = input.mediaInvestment ?? 0;
  const base = quote.selectedPrice;
  const minViable = quote.prices.minimo;
  const bonus = input.performanceBonus ?? 0;

  if (input.modalidade === "hibrida") {
    const fromMedia = media * (input.managementPercent ?? 0);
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

export type MarketAlert = "below" | "above" | "ok" | null;

/**
 * Compara o preço recomendado com a faixa de mercado informada (§10) — só
 * informativo, nunca bloqueia nem altera o cálculo (o preço-base já nunca
 * fica abaixo do custo, por construção da fórmula §17).
 */
export function marketAlert(
  idealPrice: number,
  marketMinPrice: number | null,
  marketMaxPrice: number | null,
): MarketAlert {
  if (marketMinPrice == null && marketMaxPrice == null) return null;
  if (marketMinPrice != null && idealPrice < marketMinPrice) return "below";
  if (marketMaxPrice != null && idealPrice > marketMaxPrice) return "above";
  return "ok";
}
