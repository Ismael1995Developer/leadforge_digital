export type ExternalAddonCostBillingMode =
  | "MONTHLY_FIXED"
  | "PER_CLIENT_MONTHLY"
  | "PER_UNIT_MONTHLY"
  | "ONE_TIME";
export type ExternalAddonSaleMode = "INCLUDED" | "OPTIONAL";
export type ExternalAddonSaleBillingPeriod = "MONTHLY" | "YEARLY" | "ONE_TIME";

export interface ExternalAddonDTO {
  id: string;
  tenantId: string;
  space: string;
  internalName: string;
  commercialName: string;
  slug: string;
  description: string | null;
  provider: string;
  featureKey: string;
  active: boolean;
  costAmount: number;
  costCurrency: string;
  exchangeRateToBRL: number;
  costBillingMode: ExternalAddonCostBillingMode;
  targetMarginPercent: number;
  suggestedPrice: number;
  manualSalePrice: number | null;
  salePrice: number;
  saleBillingPeriod: ExternalAddonSaleBillingPeriod;
  costBRL: number;
  grossProfit: number;
  effectiveMarginPercent: number;
  serviceCount: number;
  comboCount: number;
  activeClientCount: number;
  createdAt: string;
  updatedAt: string;
}

/** Versao sem custo/margem para seletores comerciais e snapshots. */
export interface ExternalAddonOptionDTO {
  id: string;
  commercialName: string;
  featureKey: string;
  active: boolean;
  salePrice: number;
  saleBillingPeriod: ExternalAddonSaleBillingPeriod;
}

export interface ExternalAddonLinkInput {
  externalAddonId: string;
  saleMode: ExternalAddonSaleMode;
  quantity?: number;
}

export interface ExternalAddonLinkDTO extends ExternalAddonLinkInput {
  quantity: number;
  commercialName: string;
  featureKey: string;
  active: boolean;
}
