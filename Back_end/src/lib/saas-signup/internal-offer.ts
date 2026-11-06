import type { CatalogModule, LimitMap } from "../saas-catalog/types";

/**
 * Matriz INTERNAL_TEST, aprovada em caráter preliminar em 2026-11-05.
 * Não é tabela comercial: não há preço, não há publicação e nenhum seed
 * grava esta versão. IA não entra nos pacotes. A promoção de 90 dias usa
 * o teto Plus sem WhatsApp, sem automação e sem consumo externo faturável.
 */

function module(
  key: string,
  features: readonly string[],
  limits: LimitMap,
): CatalogModule {
  return { key, features, write: true, limits };
}

const NONE: LimitMap = {
  automations: 0,
  whatsappConnections: 0,
  messages: 0,
  aiCents: 0,
};

export const INTERNAL_FLOW_FREE: CatalogModule = module("flow.crm", ["deal"], {
  users: 1,
  storageMb: 100,
  openDeals: 10,
  ...NONE,
});

const FREE_PROJECTS = module("flow.projetos", ["task"], { ...NONE });
const FREE_ANALYTICS = module("flow.analytics", ["summary"], { ...NONE });

const PLUS_CRM = module("flow.crm", ["deal", "pipeline", "contact"], {
  users: 3,
  storageMb: 2_048,
  openDeals: 200,
  ...NONE,
});
const PLUS_PROJECTS = module("flow.projetos", ["task", "stage", "delivery"], {
  ...NONE,
});
const PLUS_ANALYTICS = module("flow.analytics", ["summary", "funnel"], {
  ...NONE,
});
const PLUS_WHATSAPP = module("flow.whatsapp", ["connection"], {
  ...NONE,
  whatsappConnections: 1,
});
const PLUS_AUTOMATION = module("flow.automacao", ["rule"], {
  ...NONE,
  automations: 100,
});

const PREMIUM_CRM = module("flow.crm", ["deal", "pipeline", "contact"], {
  users: 10,
  storageMb: 10_240,
  openDeals: 1_000,
  ...NONE,
});
const PREMIUM_ANALYTICS = module(
  "flow.analytics",
  ["summary", "funnel", "cohort"],
  { ...NONE },
);
const PREMIUM_WHATSAPP = module("flow.whatsapp", ["connection"], {
  ...NONE,
  whatsappConnections: 3,
});
const PREMIUM_AUTOMATION = module("flow.automacao", ["rule"], {
  ...NONE,
  automations: 1_000,
});

/** Plus sem WhatsApp e sem automação. Continua com 90 dias. */
export const INTERNAL_FLOW_PROMO: CatalogModule = PLUS_CRM;

export function internalFlowOfferSnapshot(): {
  packages: {
    free: CatalogModule[];
    plus: CatalogModule[];
    premium: CatalogModule[];
  };
  promotion: { durationDays: number; modules: CatalogModule[] };
} {
  return {
    packages: {
      free: [INTERNAL_FLOW_FREE, FREE_PROJECTS, FREE_ANALYTICS],
      plus: [
        PLUS_CRM,
        PLUS_PROJECTS,
        PLUS_ANALYTICS,
        PLUS_WHATSAPP,
        PLUS_AUTOMATION,
      ],
      premium: [
        PREMIUM_CRM,
        PLUS_PROJECTS,
        PREMIUM_ANALYTICS,
        PREMIUM_WHATSAPP,
        PREMIUM_AUTOMATION,
      ],
    },
    promotion: {
      durationDays: 90,
      modules: [PLUS_CRM, PLUS_PROJECTS, PLUS_ANALYTICS],
    },
  };
}
