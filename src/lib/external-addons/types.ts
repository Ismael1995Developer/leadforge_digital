export type ExternalAddonCostBillingMode =
  | "MONTHLY_FIXED"
  | "PER_CLIENT_MONTHLY"
  | "PER_UNIT_MONTHLY"
  | "ONE_TIME"
  | "MONTHLY_FIXED_WITH_CAPACITY";
export type ExternalAddonCapacityUnit = "CHANNEL" | "CLIENT" | "SEAT";
export type ExternalAddonSaleMode = "INCLUDED" | "OPTIONAL";
export type ExternalAddonSaleBillingPeriod = "MONTHLY" | "YEARLY" | "ONE_TIME";

export const CAPACITY_UNIT_LABEL: Record<ExternalAddonCapacityUnit, string> = {
  CHANNEL: "canais",
  CLIENT: "clientes",
  SEAT: "usuários",
};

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
  /** Custo de uma unidade de capacidade — base do preço comercial. */
  unitCostBRL: number;
  grossProfit: number;
  effectiveMarginPercent: number;
  serviceCount: number;
  comboCount: number;
  activeClientCount: number;
  planName: string | null;
  capacityUnits: number | null;
  capacityUnit: ExternalAddonCapacityUnit | null;
  createdAt: string;
  updatedAt: string;
}

/**
 * Painel de rentabilidade de uma assinatura compartilhada. Tudo calculado a
 * partir do banco — nenhum valor fixo na UI.
 */
export interface ExternalAddonCapacityMetricsDTO {
  externalAddonId: string;
  provider: string;
  planName: string | null;
  commercialName: string;
  costAmount: number;
  costCurrency: string;
  exchangeRateToBRL: number;
  /**
   * Custo do mês pago ao fornecedor: o plano cheio na assinatura com
   * capacidade; a soma dos custos alocados nos modos por unidade/cliente.
   */
  costBRL: number;
  capacityUnits: number | null;
  capacityUnit: ExternalAddonCapacityUnit | null;
  unitCostBRL: number;
  usedUnits: number;
  availableUnits: number | null;
  utilizationPercent: number;
  /** utilização >= 80% liga o alerta de capacidade. */
  nearCapacity: boolean;
  overCapacity: boolean;
  activeClientCount: number;
  addonRevenue: number;
  grossProfit: number;
  effectiveMarginPercent: number;
  /** Entitlements ativos sem receita apurada (anteriores ao snapshot de preço). */
  entitlementsWithoutRevenue: number;
  /**
   * O servidor tem credencial deste fornecedor? `null` = fornecedor sem
   * credencial conhecida pela LeadForge. Booleano local, nunca a chave.
   */
  credentialConfigured: boolean | null;
  clients: ExternalAddonClientUsageDTO[];
}

/** Consumo e rentabilidade por cliente — análise interna, não cobrança. */
export interface ExternalAddonClientUsageDTO {
  clientId: string;
  clientName: string;
  /** Unidades em uso: canais configurados (Postiz); unidades contratadas (Bolten). */
  channelsUsed: number;
  allocatedCost: number;
  attributedRevenue: number | null;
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
