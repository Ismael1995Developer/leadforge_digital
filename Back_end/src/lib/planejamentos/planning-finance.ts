/**
 * Estimativa faturável do planejamento técnico.
 * Beta/Garantia em dias NÃO entram como horas; fees fixos somam em centavos.
 * Não gera Invoice — só estimativa.
 */

import { brl } from "@backend/lib/financeiro/format";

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

/** De onde veio a Hora de Projeto usada na estimativa. */
export type ProjectRateSource = "PROJECT_DEFAULT" | "SPACE";

/**
 * Estimativa comercial do planejamento — o MESMO objeto alimenta o painel, o
 * snapshot da aprovação, o e-mail e a página pública. Quem exibe só formata;
 * ninguém recalcula. Nunca usa tempo realizado e nunca gera fatura.
 */
export interface PlanningEstimate {
  plannedMinutes: number;
  /** Null = Hora de Projeto não configurada: execução e total ficam null. */
  projectHourlyRateCents: number | null;
  rateSource: ProjectRateSource | null;
  estimatedExecutionValueCents: number | null;
  betaActive: boolean;
  betaDays: number | null;
  betaMonitoringFeeCents: number;
  warrantyDays: number;
  extendedWarrantyFeeCents: number;
  estimatedTotalCents: number | null;
}

/** minutos estimados × taxa/hora ÷ 60, arredondado ao centavo. */
export function estimateExecutionValueCents(
  plannedMinutes: number,
  hourlyRateCents: number,
): number {
  return Math.round((Math.max(0, plannedMinutes) * hourlyRateCents) / 60);
}

export function buildPlanningEstimate(input: {
  plannedMinutes: number;
  projectRate: { cents: number; source: ProjectRateSource } | null;
  betaActive: boolean;
  betaDays: number | null;
  betaMonitoringFeeCents: number | null;
  warrantyDays: number | null;
  extendedWarrantyFeeCents: number | null;
}): PlanningEstimate {
  const minutes = Math.max(0, input.plannedMinutes);
  // Sem horas, a execução é zero com ou sem taxa: o projeto vale só as fees.
  const execution = input.projectRate
    ? estimateExecutionValueCents(minutes, input.projectRate.cents)
    : minutes === 0
      ? 0
      : null;
  const summary = summarizePlanningFinance({
    executionValueCents: execution ?? 0,
    plannedTaskMinutes: minutes,
    betaActive: input.betaActive,
    betaDays: input.betaDays,
    betaMonitoringFeeCents: input.betaMonitoringFeeCents,
    warrantyDays: input.warrantyDays,
    extendedWarrantyFeeCents: input.extendedWarrantyFeeCents,
  });
  return {
    plannedMinutes: minutes,
    projectHourlyRateCents: input.projectRate?.cents ?? null,
    rateSource: input.projectRate?.source ?? null,
    estimatedExecutionValueCents: execution,
    betaActive: input.betaActive,
    betaDays: input.betaActive ? input.betaDays : null,
    betaMonitoringFeeCents: summary.betaMonitoringFeeCents,
    warrantyDays: input.warrantyDays ?? STANDARD_WARRANTY_DAYS,
    extendedWarrantyFeeCents: summary.extendedWarrantyFeeCents,
    estimatedTotalCents:
      execution == null ? null : summary.estimatedBillableCents,
  };
}

export const PLANNING_ESTIMATE_NOTICE =
  "Estimativa comercial — não gera fatura automaticamente.";

export const PROJECT_RATE_REQUIRED_MESSAGE =
  "Configure o valor da Hora de Projeto antes de enviar este planejamento para aprovação.";

/**
 * Horas estimadas > 0 exigem Hora de Projeto resolvida (padrão ou legado).
 * Sem horas, o projeto é só fees e não depende de taxa.
 */
export function requiresProjectRate(e: PlanningEstimate): boolean {
  return e.plannedMinutes > 0 && e.projectHourlyRateCents == null;
}

export interface PlanningEstimateRow {
  label: string;
  value: string;
  /** Complemento exibido junto do rótulo (ex.: "24 h"). */
  detail?: string;
  total?: boolean;
}

export function hoursLabel(minutes: number): string {
  const h = Math.round((minutes / 60) * 10) / 10;
  return `${String(h).replace(".", ",")} h`;
}

const money = (cents: number | null) =>
  cents == null ? "—" : brl.format(cents / 100);

/**
 * Bloco "Investimento estimado" do e-mail e da página pública (voltados ao
 * Client). Dias de Beta/Garantia ficam no cronograma, não aqui.
 */
export function planningInvestmentRows(
  e: PlanningEstimate,
): PlanningEstimateRow[] {
  return [
    ...(e.projectHourlyRateCents != null
      ? [
          {
            label: "Hora de Projeto",
            value: `${money(e.projectHourlyRateCents)}/h`,
          },
        ]
      : []),
    {
      label: "Execução estimada",
      detail: hoursLabel(e.plannedMinutes),
      value: money(e.estimatedExecutionValueCents),
    },
    { label: "Monitoramento Beta", value: money(e.betaMonitoringFeeCents) },
    { label: "Garantia estendida", value: money(e.extendedWarrantyFeeCents) },
    {
      label: "Valor total estimado",
      value: money(e.estimatedTotalCents),
      total: true,
    },
  ];
}

/**
 * Linhas exibidas no painel, no e-mail e na página pública — só formatação
 * de um `PlanningEstimate` já calculado.
 */
export function planningEstimateRows(
  e: PlanningEstimate,
): PlanningEstimateRow[] {
  return [
    { label: "Horas estimadas", value: hoursLabel(e.plannedMinutes) },
    {
      label: "Valor/hora de Projeto",
      value:
        e.projectHourlyRateCents == null
          ? "não configurado"
          : money(e.projectHourlyRateCents),
    },
    {
      label: "Execução estimada",
      value: money(e.estimatedExecutionValueCents),
    },
    {
      label: "Beta",
      value: e.betaActive ? `${e.betaDays ?? "—"} dias` : "inativo",
    },
    { label: "Monitoramento Beta", value: money(e.betaMonitoringFeeCents) },
    { label: "Garantia", value: `${e.warrantyDays} dias` },
    { label: "Garantia estendida", value: money(e.extendedWarrantyFeeCents) },
    {
      label: "Valor total estimado",
      value: money(e.estimatedTotalCents),
      total: true,
    },
  ];
}
