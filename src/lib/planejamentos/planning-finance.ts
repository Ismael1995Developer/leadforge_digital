/**
 * Estimativa faturável do planejamento técnico.
 * Beta/Garantia em dias NÃO entram como horas; fees fixos somam em centavos.
 * Não gera Invoice — só estimativa.
 */

export interface PlanningFinanceInput {
  /** Valor de execução derivado das Tasks (centavos). */
  executionValueCents: number;
  /** Soma de `Task.estimatedMinutes` das Tasks planejadas. */
  plannedTaskMinutes?: number;
  betaActive: boolean;
  /** Dias de monitoramento — calendário, nunca esforço. */
  betaDays?: number | null;
  betaMonitoringFeeCents: number | null | undefined;
  /** Dias de garantia configurados (null = default 30). */
  warrantyDays: number | null | undefined;
  extendedWarrantyFeeCents: number | null | undefined;
  /** Padrão operacional de garantia inclusa na entrega. */
  standardWarrantyDays?: number;
}

export interface PlanningFinanceSummary {
  /** Horas de execução = só as Tasks; betaDays/warrantyDays somam 0. */
  executionMinutes: number;
  executionValueCents: number;
  betaMonitoringFeeCents: number;
  extendedWarrantyFeeCents: number;
  estimatedBillableCents: number;
  /** Dias Beta NÃO convertidos em horas — só informativo. */
  betaDaysDoNotAffectHours: true;
  warrantyDaysDoNotAffectHours: true;
}

const STANDARD_WARRANTY_DAYS = 30;

/**
 * Fee de garantia estendida só conta quando warrantyDays > padrão (30).
 */
export function summarizePlanningFinance(
  input: PlanningFinanceInput,
): PlanningFinanceSummary {
  const standard = input.standardWarrantyDays ?? STANDARD_WARRANTY_DAYS;
  const betaFee =
    input.betaActive && (input.betaMonitoringFeeCents ?? 0) > 0
      ? (input.betaMonitoringFeeCents ?? 0)
      : 0;
  const warrantyDays = input.warrantyDays ?? standard;
  const extendedFee =
    warrantyDays > standard && (input.extendedWarrantyFeeCents ?? 0) > 0
      ? (input.extendedWarrantyFeeCents ?? 0)
      : 0;
  const execution = Math.max(0, input.executionValueCents);
  return {
    executionMinutes: Math.max(0, input.plannedTaskMinutes ?? 0),
    executionValueCents: execution,
    betaMonitoringFeeCents: betaFee,
    extendedWarrantyFeeCents: extendedFee,
    estimatedBillableCents: execution + betaFee + extendedFee,
    betaDaysDoNotAffectHours: true,
    warrantyDaysDoNotAffectHours: true,
  };
}
