import type { SaasPackageCode } from "../saas-catalog/types";

/**
 * Tipos das métricas financeiras do SaaS (Feature-020.2). Puro, sem banco.
 */

export type MetricsContractStatus =
  | "active"
  | "past_due"
  | "cancel_at_period_end"
  | "read_only"
  | "suspended"
  | "ended";

/** Um contrato de pacote pago: assinatura real ou concessão simulada. */
export interface SaasMetricsContract {
  id: string;
  organizationId: string;
  organizationName: string;
  packageCode: SaasPackageCode;
  /** Valor mensal equivalente em centavos (anual ÷ 12); null = sem preço na versão. */
  monthlyCents: number | null;
  status: MetricsContractStatus;
  startedAt: Date;
  endedAt: Date | null;
  /** Concessão da equipe com preço de teste (a cobrança está desligada). */
  simulated: boolean;
}

export interface SaasMetrics {
  generatedAt: string;
  windowDays: number;
  /** Há contrato simulado nos números: a tela mostra o selo "Simulado". */
  simulated: boolean;
  mrrCents: number;
  arrCents: number;
  /** MRR de quem já existia no início da janela (base da variação). */
  mrrStartCents: number;
  mrrChangePercent: number | null;
  payingOrganizations: number;
  /** Receita média por organização que paga. */
  arpaCents: number | null;
  byPackage: Record<SaasPackageCode, { count: number; mrrCents: number }>;
  churn: {
    startCount: number;
    churnedCount: number;
    churnedMrrCents: number;
    logoPercent: number | null;
    revenuePercent: number | null;
  };
  growth: { month: string; newContracts: number }[];
  delinquency: {
    contracts: number;
    overdueCharges: number;
    overdueCents: number;
  };
  revenuePerOrganization: {
    organizationId: string;
    organizationName: string;
    packageCode: SaasPackageCode;
    monthlyCents: number;
    status: MetricsContractStatus;
    simulated: boolean;
  }[];
  /** Zero por política: IA não existe nos planos SaaS (Feature-017.4c). */
  aiCostCents: number;
  /** Sem custo cadastrado para o SaaS, a margem não é calculada. */
  marginPercent: number | null;
}
