/**
 * Sistema de Preços Dinâmicos
 * Preparado para futuro sistema de análise de comportamento de usuário
 */

export interface PricingConfig {
  basePrice: number;
  monthlyPrice: number;
  annualPrice: number; // monthlyPrice * 12 * 0.9 (10% desconto)
  discountPercentage: number; // 10
  currency?: string;
}

export interface BehaviorData {
  pageViews?: number;
  clicks?: number;
  timeOnPage?: number;
  previousPurchases?: number;
  userSegment?: "new" | "returning" | "vip";
}

/**
 * Configuração base de preços para cada serviço
 * Valores podem ser ajustados dinamicamente baseado em comportamento do usuário
 */
export const pricingConfig: Record<string, PricingConfig> = {
  "site-wordpress": {
    basePrice: 1299,
    monthlyPrice: 1299,
    annualPrice: 14029.2, // 1299 * 12 * 0.9
    discountPercentage: 10,
    currency: "BRL",
  },
  "site-nextjs": {
    basePrice: 2299,
    monthlyPrice: 2299,
    annualPrice: 24829.2, // 2299 * 12 * 0.9
    discountPercentage: 10,
    currency: "BRL",
  },
  "sistemas-apis": {
    basePrice: 0, // Sob consulta
    monthlyPrice: 0,
    annualPrice: 0,
    discountPercentage: 0,
    currency: "BRL",
  },
  "hospedagem-vps": {
    basePrice: 60,
    monthlyPrice: 60,
    annualPrice: 648, // 60 * 12 * 0.9
    discountPercentage: 10,
    currency: "BRL",
  },
  manutencao: {
    basePrice: 199,
    monthlyPrice: 199,
    annualPrice: 2149.2, // 199 * 12 * 0.9
    discountPercentage: 10,
    currency: "BRL",
  },
  "setup-ads": {
    basePrice: 799.9,
    monthlyPrice: 799.9,
    annualPrice: 8638.92, // 799.9 * 12 * 0.9
    discountPercentage: 10,
    currency: "BRL",
  },
  "gestao-mensal": {
    basePrice: 1199.9,
    monthlyPrice: 1199.9,
    annualPrice: 12958.92, // 1199.9 * 12 * 0.9
    discountPercentage: 10,
    currency: "BRL",
  },
  "autoridade-local-360": {
    basePrice: 450.0,
    monthlyPrice: 59.9, // Parcelado em 12x com juros
    annualPrice: 450.0, // À vista
    discountPercentage: 0, // Não aplicável para este produto
    currency: "BRL",
  },
};

/**
 * Calcula preço dinâmico baseado em comportamento do usuário
 * Por enquanto retorna o preço base, mas está preparado para análise futura
 */
export function calculateDynamicPrice(
  serviceSlug: string,
  paymentType: "monthly" | "annual",
): number {
  const config = pricingConfig[serviceSlug];

  if (!config) {
    console.warn(`Configuração de preço não encontrada para: ${serviceSlug}`);
    return 0;
  }

  // Se for sob consulta
  if (config.basePrice === 0) {
    return 0;
  }

  // Por enquanto, retorna preço base
  // Futuro: aplicar lógica de análise de comportamento aqui
  const finalPrice =
    paymentType === "annual" ? config.annualPrice : config.monthlyPrice;

  // TODO: Implementar lógica de ajuste baseado em behaviorData
  // Exemplo futuro:
  // if (behaviorData?.userSegment === "vip") {
  //   finalPrice *= 0.95; // 5% desconto adicional
  // }
  // if (behaviorData?.previousPurchases && behaviorData.previousPurchases > 0) {
  //   finalPrice *= 0.98; // 2% desconto para clientes recorrentes
  // }

  return Math.round(finalPrice * 100) / 100; // Arredondar para 2 casas decimais
}

/**
 * Formata preço para exibição
 */
export function formatPrice(
  price: number,
  currency: string = "BRL",
  paymentType: "monthly" | "annual" = "monthly",
): string {
  if (price === 0) {
    return "Sob consulta";
  }

  const formatted = new Intl.NumberFormat("pt-BR", {
    style: "currency",
    currency: currency,
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(price);

  if (paymentType === "annual") {
    return `${formatted}/ano`;
  }

  return formatted;
}

/**
 * Calcula economia ao escolher pagamento anual
 */
export function calculateSavings(serviceSlug: string): {
  amount: number;
  percentage: number;
} {
  const config = pricingConfig[serviceSlug];

  if (!config || config.basePrice === 0) {
    return { amount: 0, percentage: 0 };
  }

  const monthlyTotal = config.monthlyPrice * 12;
  const annualPrice = config.annualPrice;
  const savings = monthlyTotal - annualPrice;
  const percentage = config.discountPercentage;

  return {
    amount: Math.round(savings * 100) / 100,
    percentage,
  };
}

/**
 * Cache de preços por sessão (preparado para futuro)
 */
const priceCache = new Map<string, { price: number; timestamp: number }>();

export function getCachedPrice(
  serviceSlug: string,
  paymentType: "monthly" | "annual",
  behaviorData?: BehaviorData,
): number {
  const cacheKey = `${serviceSlug}-${paymentType}-${JSON.stringify(behaviorData)}`;
  const cached = priceCache.get(cacheKey);

  // Cache válido por 1 hora
  if (cached && Date.now() - cached.timestamp < 3600000) {
    return cached.price;
  }

  // behaviorData ainda não é usado em calculateDynamicPrice (ver TODO acima);
  // mantido na assinatura/cacheKey para quando o ajuste por comportamento entrar.
  const price = calculateDynamicPrice(serviceSlug, paymentType);
  priceCache.set(cacheKey, { price, timestamp: Date.now() });

  return price;
}
