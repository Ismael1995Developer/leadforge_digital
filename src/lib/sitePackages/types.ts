/**
 * Tipos do módulo "Combos Site" — pacotes públicos administráveis (LeadForge
 * OS — Comercial). Ver repository.ts para a resolução de preço (Combo x
 * override) e validation.ts para os schemas de entrada.
 */

import type {
  SitePackageCategory,
  SitePackageBillingPeriod,
  SitePackageCtaType,
  SitePackagePlacement,
} from "@prisma/client";

export type {
  SitePackageCategory,
  SitePackageBillingPeriod,
  SitePackageCtaType,
  SitePackagePlacement,
};

export const SITE_PACKAGE_PLACEMENTS: SitePackagePlacement[] = [
  "WHATSAPP_AI",
  "PACKAGES",
  "HOME",
];

export const SITE_PACKAGE_PLACEMENT_LABELS: Record<
  SitePackagePlacement,
  string
> = {
  WHATSAPP_AI: "Página WhatsApp IA",
  PACKAGES: "Página Pacotes",
  HOME: "Homepage",
};

export const SITE_PACKAGE_CATEGORIES: SitePackageCategory[] = [
  "WHATSAPP_IA",
  "PACOTES_DIGITAIS",
];

export const SITE_PACKAGE_CATEGORY_LABELS: Record<SitePackageCategory, string> =
  {
    WHATSAPP_IA: "WhatsApp IA",
    PACOTES_DIGITAIS: "Pacotes Digitais",
  };

export const SITE_PACKAGE_BILLING_PERIODS: SitePackageBillingPeriod[] = [
  "MONTHLY",
  "YEARLY",
  "ONE_TIME",
];

export const SITE_PACKAGE_BILLING_PERIOD_LABELS: Record<
  SitePackageBillingPeriod,
  string
> = {
  MONTHLY: "Mensal",
  YEARLY: "Anual",
  ONE_TIME: "Único",
};

export const SITE_PACKAGE_CTA_TYPES: SitePackageCtaType[] = [
  "MERCADO_PAGO",
  "TRIAL",
  "PROPOSAL",
  "CUSTOM_URL",
];

export const SITE_PACKAGE_CTA_TYPE_LABELS: Record<SitePackageCtaType, string> =
  {
    MERCADO_PAGO: "Checkout Mercado Pago",
    TRIAL: "Teste grátis",
    PROPOSAL: "Solicitar proposta",
    CUSTOM_URL: "Link personalizado",
  };

/** Item de composição de preço (ex.: "Agente de IA" → 72). */
export interface SitePackageCompositionItem {
  label: string;
  value: number;
}

/** DTO administrativo (painel) — todos os campos + preço já resolvido. */
export interface SitePackageDTO {
  id: string;
  category: SitePackageCategory;
  placements: SitePackagePlacement[];
  name: string;
  slug: string;
  shortDescription: string | null;
  commercialDescription: string | null;
  comboId: string | null;
  comboName: string | null;
  useComboPrice: boolean;
  priceOverride: number | null;
  /** Preço público resolvido: Combo.idealPrice quando useComboPrice=true, senão priceOverride. */
  resolvedPrice: number | null;
  pricePeriod: SitePackageBillingPeriod;
  pricePerUser: number | null;
  minUsers: number | null;
  priceNote: string | null;
  badge: string | null;
  highlighted: boolean;
  ctaLabel: string;
  ctaType: SitePackageCtaType;
  destinationUrl: string | null;
  trialDays: number | null;
  benefits: string[];
  tools: string[];
  composition: SitePackageCompositionItem[];
  additionalText: string | null;
  promoStartsAt: string | null;
  promoEndsAt: string | null;
  active: boolean;
  sortOrder: number;
  createdAt: string;
  updatedAt: string;
}

/** DTO público (site) — só o necessário pra renderizar/checar o pacote. Nunca
 *  inclui comboId, tenantId, createdById ou qualquer dado administrativo. */
export interface PublicSitePackageDTO {
  id: string;
  category: SitePackageCategory;
  placements: SitePackagePlacement[];
  name: string;
  slug: string;
  shortDescription: string | null;
  commercialDescription: string | null;
  price: number | null;
  pricePeriod: SitePackageBillingPeriod;
  pricePerUser: number | null;
  minUsers: number | null;
  priceNote: string | null;
  badge: string | null;
  highlighted: boolean;
  ctaLabel: string;
  ctaType: SitePackageCtaType;
  destinationUrl: string | null;
  trialDays: number | null;
  benefits: string[];
  tools: string[];
  composition: SitePackageCompositionItem[];
  additionalText: string | null;
}

export interface SitePackageListFilters {
  q?: string;
  category?: SitePackageCategory;
  placement?: SitePackagePlacement;
  active?: boolean;
}
