/**
 * Tipos compartilhados do módulo LeadForge Precifica (Fase 1 — fundação
 * financeira). Decimais viram number e datas viram ISO para a UI.
 * Ver memory leadforge-precifica.
 */

import type {
  PricingSettings,
  TechnicalArea,
  PaymentMethod,
  FeePolicy,
} from "@prisma/client";

export type { FeePolicy };

// ----------------------------- Rótulos -----------------------------

export const FEE_POLICIES: FeePolicy[] = ["PASS_ON", "ABSORB", "PARTIAL"];

export const FEE_POLICY_LABELS: Record<FeePolicy, string> = {
  PASS_ON: "Repassar ao cliente",
  ABSORB: "Absorver",
  PARTIAL: "Absorver parcialmente",
};

// ----------------------------- DTOs -----------------------------

/** Parâmetros globais de precificação. Frações (0-1) viram number. */
export interface PricingSettingsDTO
  extends Omit<
    PricingSettings,
    | "productiveHoursMonth"
    | "defaultMargin"
    | "minimumMargin"
    | "operationalReserve"
    | "defaultTaxRate"
    | "defaultCommission"
    | "updatedAt"
  > {
  productiveHoursMonth: number;
  defaultMargin: number;
  minimumMargin: number;
  operationalReserve: number;
  defaultTaxRate: number;
  defaultCommission: number;
  updatedAt: string;
}

export interface TechnicalAreaDTO
  extends Omit<
    TechnicalArea,
    "technicalFactor" | "createdAt" | "updatedAt" | "deletedAt"
  > {
  technicalFactor: number;
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
  /** Custo da hora técnica (custo-base/hora × fator), quando calculável. */
  hourlyCost?: number | null;
}

export interface PaymentMethodDTO
  extends Omit<
    PaymentMethod,
    "feePercentage" | "feeFixed" | "createdAt" | "updatedAt" | "deletedAt"
  > {
  feePercentage: number;
  feeFixed: number;
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
}

/**
 * Resultado do cálculo do custo operacional e custo-base por hora. A fonte das
 * despesas é o Financeiro (faturas PAYABLE recorrentes sem cliente vinculado)
 * — ver computeCostPerHour em repository.ts.
 */
export interface CostPerHourDTO {
  /** Soma das faturas PAYABLE recorrentes (Financeiro) em valor mensal equivalente. */
  monthlyOperationalCost: number;
  productiveHoursMonth: number;
  /** custo operacional mensal ÷ horas produtivas (null se horas = 0). */
  baseCostPerHour: number | null;
  /** Quantidade de faturas recorrentes consideradas. */
  sharedExpenseCount: number;
}
