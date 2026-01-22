export interface CouponRule {
  id: string;
  pageType: "ecommerce" | "servicos" | "produtos-digitais";
  trigger: {
    pageViews?: number;
    clicks?: number;
    itemViews?: number;
    totalValue?: number; // Valor mínimo acumulado
  };
  coupon: {
    discount: number; // Percentual (5-25%)
    validDays: number; // Dias de validade
    description: string;
  };
  cooldown?: number; // Tempo em horas antes de poder gerar outro cupom
}

export const COUPON_RULES: CouponRule[] = [
  // E-commerce
  {
    id: "ecommerce-1",
    pageType: "ecommerce",
    trigger: {
      pageViews: 5,
      clicks: 3,
      itemViews: 3,
    },
    coupon: {
      discount: 10,
      validDays: 7,
      description: "Desconto especial para sua compra!",
    },
    cooldown: 24, // 24 horas
  },
  {
    id: "ecommerce-2",
    pageType: "ecommerce",
    trigger: {
      totalValue: 500, // R$ 500 em produtos visualizados
      itemViews: 5,
    },
    coupon: {
      discount: 15,
      validDays: 7,
      description: "Desconto progressivo para compras maiores!",
    },
  },

  // Serviços
  {
    id: "servicos-1",
    pageType: "servicos",
    trigger: {
      pageViews: 3,
      clicks: 2,
    },
    coupon: {
      discount: 7,
      validDays: 7,
      description: "Desconto especial para sua Landing Page!",
    },
    cooldown: 48,
  },
  {
    id: "servicos-2",
    pageType: "servicos",
    trigger: {
      clicks: 5,
      itemViews: 2,
    },
    coupon: {
      discount: 10,
      validDays: 7,
      description: "Desconto progressivo para múltiplos serviços!",
    },
  },

  // Produtos Digitais
  {
    id: "produtos-digitais-1",
    pageType: "produtos-digitais",
    trigger: {
      pageViews: 4,
      clicks: 3,
    },
    coupon: {
      discount: 12,
      validDays: 7,
      description: "Desconto especial para produtos digitais!",
    },
    cooldown: 24,
  },
];
