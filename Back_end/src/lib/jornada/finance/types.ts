/**
 * Tipos da base financeira da Jornada (Fase 9.3B) — custo/hora interno
 * (LaborCostRate), valor faturável/hora (BillableRate) e a apuração
 * financeira de TaskTimeEntry contra as duas. Módulo isolado: nunca gera
 * Invoice, nunca calcula remuneração/faturamento sozinho.
 */

import type { BillableRateScope } from "@prisma/client";

export type { BillableRateScope };

export interface LaborCostRateDTO {
  id: string;
  tenantId: string;
  space: string;
  userId: string;
  costCentsPerHour: number;
  /** null = sem adicional de hora extra; 15000 = 1,5x; 20000 = 2x. */
  overtimeMultiplierBasisPoints: number | null;
  /** ISO 8601. */
  effectiveFrom: string;
  /** ISO 8601. null = vigência aberta (a taxa atual). */
  effectiveTo: string | null;
  createdById: string | null;
  createdAt: string;
}

export interface BillableRateDTO {
  id: string;
  tenantId: string;
  space: string;
  scope: BillableRateScope;
  taskId: string | null;
  projectPlanId: string | null;
  contractId: string | null;
  clientId: string | null;
  userId: string | null;
  billableCentsPerHour: number;
  effectiveFrom: string;
  effectiveTo: string | null;
  createdById: string | null;
  createdAt: string;
}

export interface BillableRateResolution {
  rate: BillableRateDTO;
  /** Qual nível da hierarquia (Task > Contract > Client > User+Space) resolveu. */
  resolvedScope: BillableRateScope;
}

// ---------------------------- Apuração (Fase 9.3B) ----------------------------

/** Entrada mínima da apuração — não é o Prisma.TaskTimeEntry inteiro de
 *  propósito: a função é pura e não deve depender do shape exato do banco. */
export interface EntryValuationInput {
  seconds: number;
  /** null junto com overtimeSeconds = não classificado (Fase 8.5). */
  regularSeconds: number | null;
  overtimeSeconds: number | null;
  /** null = sem LaborCostRate vigente pra essa pessoa nesse instante. */
  laborRateCents: number | null;
  overtimeMultiplierBasisPoints: number | null;
  /** null = sem BillableRate resolvida (nenhum nível da hierarquia bateu). */
  billableRateCents: number | null;
}

export interface EntryValuation {
  regularSeconds: number;
  overtimeSeconds: number;
  unclassifiedSeconds: number;
  laborRateCents: number | null;
  /** Decimal (1.5, 2) pra exibição — derivado de overtimeMultiplierBasisPoints/10000. */
  overtimeMultiplier: number | null;
  /** null = sem taxa configurada (nunca 0 fingindo que custou zero). */
  laborCostCents: number | null;
  billableRateCents: number | null;
  billableAmountCents: number | null;
  /** billableAmountCents - laborCostCents; null se qualquer um dos dois for null. */
  grossMarginCents: number | null;
}

// ------------------------ Relatório financeiro da Jornada ------------------------

export interface FinanceReportTotals {
  regularSeconds: number;
  overtimeSeconds: number;
  unclassifiedSeconds: number;
  laborCostCents: number;
  billableAmountCents: number;
  grossMarginCents: number;
}

export interface FinanceByUserRow extends FinanceReportTotals {
  userId: string;
  name: string;
}

export interface FinanceByTaskRow extends FinanceReportTotals {
  taskId: string;
  title: string;
}

export interface FinanceByClientRow extends FinanceReportTotals {
  clientId: string;
  name: string;
}

export interface FinanceByContractRow extends FinanceReportTotals {
  contractId: string;
  title: string;
}

export interface JornadaFinanceReport {
  from: string;
  to: string;
  totals: FinanceReportTotals;
  byUser: FinanceByUserRow[];
  byTask: FinanceByTaskRow[];
  byClient: FinanceByClientRow[];
  byContract: FinanceByContractRow[];
}
