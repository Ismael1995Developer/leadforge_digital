/**
 * Tipos compartilhados do módulo LeadForge Precifica (Fase 1 — fundação
 * financeira). Decimais viram number e datas viram ISO para a UI.
 * Ver memory leadforge-precifica.
 */

import type {
  PricingSettings,
  ExpenseCategory,
  Expense,
  TechnicalArea,
  PaymentMethod,
  ExpensePeriodicity,
  ExpenseKind,
  FeePolicy,
} from "@prisma/client";

export type { ExpensePeriodicity, ExpenseKind, FeePolicy };

// ----------------------------- Rótulos -----------------------------

export const EXPENSE_PERIODICITIES: ExpensePeriodicity[] = [
  "MONTHLY",
  "BIMONTHLY",
  "QUARTERLY",
  "SEMIANNUAL",
  "YEARLY",
  "ONCE",
];

export const EXPENSE_PERIODICITY_LABELS: Record<ExpensePeriodicity, string> = {
  MONTHLY: "Mensal",
  BIMONTHLY: "Bimestral",
  QUARTERLY: "Trimestral",
  SEMIANNUAL: "Semestral",
  YEARLY: "Anual",
  ONCE: "Única",
};

/** Divisor para converter cada periodicidade em valor MENSAL equivalente. */
export const PERIODICITY_MONTHLY_DIVISOR: Record<ExpensePeriodicity, number> = {
  MONTHLY: 1,
  BIMONTHLY: 2,
  QUARTERLY: 3,
  SEMIANNUAL: 6,
  YEARLY: 12,
  ONCE: 0, // custo único não entra no custo operacional mensal recorrente
};

export const EXPENSE_KINDS: ExpenseKind[] = [
  "SHARED",
  "DIRECT",
  "REIMBURSABLE",
  "RESALE",
];

export const EXPENSE_KIND_LABELS: Record<ExpenseKind, string> = {
  SHARED: "Compartilhada",
  DIRECT: "Direta (projeto)",
  REIMBURSABLE: "Reembolsável",
  RESALE: "Revenda com margem",
};

export const EXPENSE_KIND_HINTS: Record<ExpenseKind, string> = {
  SHARED: "Entra no custo operacional e no custo por hora.",
  DIRECT: "Adicionada diretamente a um projeto específico.",
  REIMBURSABLE: "Repassada ao cliente sem margem.",
  RESALE: "Revendida ao cliente com margem.",
};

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

export interface ExpenseCategoryDTO
  extends Omit<ExpenseCategory, "createdAt" | "updatedAt" | "deletedAt"> {
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
  expenseCount?: number;
}

export interface ExpenseDTO
  extends Omit<
    Expense,
    "amount" | "startDate" | "endDate" | "createdAt" | "updatedAt" | "deletedAt"
  > {
  amount: number;
  /** Valor mensal equivalente (derivado da periodicidade). */
  monthlyAmount: number;
  startDate: string | null;
  endDate: string | null;
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
  categoryName?: string | null;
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

/** Resultado do cálculo do custo operacional e custo-base por hora. */
export interface CostPerHourDTO {
  /** Soma das despesas compartilhadas em valor mensal equivalente. */
  monthlyOperationalCost: number;
  productiveHoursMonth: number;
  /** custo operacional mensal ÷ horas produtivas (null se horas = 0). */
  baseCostPerHour: number | null;
  /** Quantidade de despesas compartilhadas ativas consideradas. */
  sharedExpenseCount: number;
}
