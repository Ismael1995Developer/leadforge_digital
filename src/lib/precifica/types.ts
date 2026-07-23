/**
 * Tipos compartilhados do módulo LeadForge Precifica (Fase 1 — fundação
 * financeira). Decimais viram number e datas viram ISO para a UI.
 * Ver memory leadforge-precifica.
 */

import type { PricingSettings } from "@prisma/client";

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

/**
 * Resultado do cálculo do custo operacional e custo-base por hora. A fonte das
 * despesas é o Financeiro (faturas PAYABLE recorrentes sem cliente vinculado)
 * — ver computeCostPerHour em repository.ts.
 */
export interface CostPerHourDTO {
  /** Gasto recorrente do ano corrente (faturas PAYABLE recorrentes) ÷ 12. */
  monthlyOperationalCost: number;
  productiveHoursMonth: number;
  /** custo operacional mensal ÷ horas produtivas (null se horas = 0). */
  baseCostPerHour: number | null;
  /** Quantidade de despesas recorrentes (séries únicas) consideradas no ano. */
  sharedExpenseCount: number;
}
