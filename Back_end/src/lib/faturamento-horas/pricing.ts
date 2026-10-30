/**
 * Precificação do fechamento por horas — regras PURAS, sem I/O.
 *
 * Valor de tempo = segundos classificados × taxa/hora ÷ 3600, arredondado ao
 * centavo POR ENTRADA ("half away from zero"), em BigInt. É exatamente a
 * política de `jornada/finance/valuation.ts:valuateEntry`, reutilizada aqui
 * em vez de reescrita: o fechamento e o relatório financeiro da Jornada
 * chegam no mesmo centavo para a mesma entrada.
 *
 * Nunca usa `estimatedMinutes`: só o tempo realizado entra aqui.
 */

import type {
  ProjectPlanBillingModel,
  TicketBillingKind,
  TicketClosureReason,
  TicketStatus,
  TimeEntryOrigin,
  TimeExecutor,
} from "@prisma/client";
import { BadRequestError } from "@backend/lib/api-errors";
import { valuateEntry } from "@backend/lib/jornada/finance/valuation";
import { summarizePlanningFinance } from "@backend/lib/planejamentos/planning-finance";
import { EXCLUSION_LABEL, RUN_STATUS_LABEL } from "./labels";
import type {
  BillingLineDraft,
  BillingTotals,
  BillingWarnings,
  CollectedFeeItem,
  CollectedTimeItem,
  ExclusionReason,
  FeeSourceType,
  PricedTime,
  RateSource,
  TimeSourceType,
} from "./types";

/** Teto de uma coluna Int do Postgres — valor acima disso é recusado. */
export const MAX_DB_INT = 2_147_483_647;

/**
 * Valor padrão por hora (Hora de Projeto / Hora de Chamado) que vale como
 * taxa. Null ou 0 = não configurado: segue para o próximo nível, porque taxa
 * zero nunca cobra (ver NO_RATE) e congelar R$ 0 num chamado seria pior.
 */
export function configuredDefaultRateCents(
  cents: number | null | undefined,
): number | null {
  return cents != null && cents > 0 ? cents : null;
}

export interface TimeEntryFact {
  sourceType: TimeSourceType;
  seconds: number;
  regularSeconds: number | null;
  overtimeSeconds: number | null;
  /** Quem executou. Ausente = HUMAN (chamadores antigos e testes). */
  executor?: TimeExecutor;
  /** Origem do registro; só `TIMER` é confiável para sessão de IA. */
  origin?: TimeEntryOrigin | null;
  /** Projeto/chamado sem Client resolvido. */
  hasClient: boolean;
  /** Só TICKET_TIME. */
  ticket: {
    billingKind: TicketBillingKind;
    hourlyRateCentsSnapshot: number | null;
    /**
     * Situação do chamado. Ausente = base legada (por data da sessão, sem
     * exigir encerramento) — usado só para comparar no dry-run.
     */
    status?: TicketStatus;
    closedAt?: Date | null;
    closureReason?: TicketClosureReason | null;
  } | null;
  /** Só PROJECT_TIME: taxa resolvida na hierarquia de BillableRate. */
  projectRate: { cents: number; source: RateSource } | null;
  /**
   * Só PROJECT_TIME: modalidade do projeto (null = não definida) e se a
   * Task foi autorizada como adicional (vale só em HYBRID).
   */
  project: {
    billingModel: ProjectPlanBillingModel | null;
    additionalAuthorized: boolean;
  } | null;
  /** Custo/hora do colaborador vigente no instante (LaborCostRate). */
  laborRate: {
    costCentsPerHour: number;
    overtimeMultiplierBasisPoints: number | null;
  } | null;
}

function excluded(
  reason: ExclusionReason,
  base: Pick<
    PricedTime,
    "workedSeconds" | "unclassifiedSeconds" | "laborCostCents"
  >,
): PricedTime {
  return {
    status: "EXCLUDED",
    exclusionReason: reason,
    workedSeconds: base.workedSeconds,
    unclassifiedSeconds: base.unclassifiedSeconds,
    rateCents: null,
    rateSource: null,
    amountCents: null,
    nonBillableReason: null,
    laborCostCents: base.laborCostCents,
  };
}

export function priceTimeEntry(fact: TimeEntryFact): PricedTime {
  // Custo: mesma apuração da Jornada (hora extra com multiplicador, se houver).
  const cost = valuateEntry({
    seconds: fact.seconds,
    regularSeconds: fact.regularSeconds,
    overtimeSeconds: fact.overtimeSeconds,
    laborRateCents: fact.laborRate?.costCentsPerHour ?? null,
    overtimeMultiplierBasisPoints:
      fact.laborRate?.overtimeMultiplierBasisPoints ?? null,
    billableRateCents: null,
  });
  const workedSeconds = cost.regularSeconds + cost.overtimeSeconds;
  const base = {
    workedSeconds,
    unclassifiedSeconds: cost.unclassifiedSeconds,
    laborCostCents: cost.laborCostCents,
  };

  // Sessão de IA só conta com origem confiável (cronômetro do servidor).
  if (fact.executor === "AI" && fact.origin !== "TIMER") {
    return excluded("AI_ORIGIN_UNTRUSTED", base);
  }

  // A modalidade vem antes de tudo: taxa configurada nunca decide, sozinha,
  // que hora de projeto é cobrável.
  if (fact.sourceType === "PROJECT_TIME") {
    const model = fact.project?.billingModel ?? null;
    if (model === null) return excluded("BILLING_MODEL_UNSET", base);
    if (model === "FIXED_PRICE") return excluded("FIXED_PRICE", base);
    if (model === "HYBRID" && !fact.project?.additionalAuthorized) {
      return excluded("HYBRID_NOT_AUTHORIZED", base);
    }
  }

  if (cost.unclassifiedSeconds > 0 || workedSeconds <= 0) {
    return excluded("UNCLASSIFIED", base);
  }
  if (!fact.hasClient) return excluded("NO_CLIENT", base);

  let rate: { cents: number; source: RateSource } | null;
  if (fact.sourceType === "TICKET_TIME") {
    const kind = fact.ticket?.billingKind ?? "PENDING";
    if (kind === "PENDING") return excluded("TICKET_UNDECIDED", base);
    if (kind !== "BILLABLE") {
      // Garantia/Beta/cortesia: horas continuam contadas, receita é zero.
      return {
        status: "NON_BILLABLE",
        exclusionReason: null,
        ...base,
        rateCents: null,
        rateSource: null,
        amountCents: 0,
        nonBillableReason: kind,
      };
    }
    // Só chamado ENCERRADO e faturável gera cobrança; a competência é o mês
    // do `closedAt` (a coleta já trouxe a sessão pelo encerramento).
    const status = fact.ticket?.status;
    if (status !== undefined) {
      if (status === "CANCELLED") return excluded("TICKET_CANCELLED", base);
      if (status !== "CLOSED") return excluded("TICKET_NOT_CLOSED", base);
      if (!fact.ticket?.closedAt) {
        return excluded("TICKET_CLOSED_WITHOUT_DATE", base);
      }
      // Convertido: a coleta já o trata como hora de projeto. Chegar aqui
      // como chamado significa que o projeto de origem não está ativo.
      if (fact.ticket?.closureReason === "CONVERTED_TO_PROJECT") {
        return excluded("TICKET_CONVERTED_NO_PROJECT", base);
      }
    }
    const snapshot = fact.ticket?.hourlyRateCentsSnapshot ?? null;
    rate =
      snapshot != null ? { cents: snapshot, source: "TICKET_TRIAGE" } : null;
  } else {
    rate = fact.projectRate;
  }
  if (!rate || rate.cents <= 0) return excluded("NO_RATE", base);

  const amountCents = valuateEntry({
    seconds: fact.seconds,
    regularSeconds: fact.regularSeconds,
    overtimeSeconds: fact.overtimeSeconds,
    laborRateCents: null,
    overtimeMultiplierBasisPoints: null,
    billableRateCents: rate.cents,
  }).billableAmountCents as number;

  return {
    status: "BILLABLE",
    exclusionReason: null,
    ...base,
    rateCents: rate.cents,
    rateSource: rate.source,
    amountCents,
    nonBillableReason: null,
  };
}

export interface FeePlanFacts {
  betaActive: boolean;
  betaMonitoringFeeCents: number | null;
  /** Dias de garantia CONGELADOS no fim do Beta (ou os planejados). */
  warrantyDays: number | null;
  extendedWarrantyFeeCents: number | null;
}

/**
 * Taxas fixas de um projeto — mesma regra do resumo do planejamento
 * (`summarizePlanningFinance`): Beta só se ativo; garantia estendida só
 * acima do padrão de 30 dias. Dias nunca viram horas.
 */
export function feeAmountsFor(
  plan: FeePlanFacts,
): Array<{ sourceType: FeeSourceType; amountCents: number }> {
  const summary = summarizePlanningFinance({
    executionValueCents: 0,
    betaActive: plan.betaActive,
    betaMonitoringFeeCents: plan.betaMonitoringFeeCents,
    warrantyDays: plan.warrantyDays,
    extendedWarrantyFeeCents: plan.extendedWarrantyFeeCents,
  });
  const fees: Array<{ sourceType: FeeSourceType; amountCents: number }> = [];
  if (summary.betaMonitoringFeeCents > 0) {
    fees.push({
      sourceType: "BETA_MONITORING_FEE",
      amountCents: summary.betaMonitoringFeeCents,
    });
  }
  if (summary.extendedWarrantyFeeCents > 0) {
    fees.push({
      sourceType: "EXTENDED_WARRANTY_FEE",
      amountCents: summary.extendedWarrantyFeeCents,
    });
  }
  return fees;
}

const FEE_LABEL: Record<FeeSourceType, string> = {
  BETA_MONITORING_FEE: "Monitoramento Beta",
  EXTENDED_WARRANTY_FEE: "Garantia estendida",
};

export function timeLineDescription(item: CollectedTimeItem): string {
  const parent =
    item.sourceType === "TICKET_TIME" ? item.ticketLabel : item.projectName;
  return parent ? `${parent} — ${item.taskTitle}` : item.taskTitle;
}

/**
 * Linhas de um fechamento a partir dos itens coletados de UM Client.
 * Entram faturáveis e não faturáveis (estas com valor zero, para a hora
 * continuar visível); ficam de fora as excluídas e as já faturadas, que
 * viram aviso. `claimedByRun` conta as já faturadas por fechamento.
 */
export function buildLineDrafts(
  timeItems: CollectedTimeItem[],
  feeItems: CollectedFeeItem[],
): {
  lines: BillingLineDraft[];
  warnings: BillingWarnings;
  claimedByRun: Map<string, number>;
} {
  const lines: BillingLineDraft[] = [];
  const excludedByReason = new Map<
    ExclusionReason,
    { count: number; seconds: number }
  >();
  let alreadyBilledCount = 0;
  const claimedByRun = new Map<string, number>();
  const claim = (runId: string) => {
    alreadyBilledCount += 1;
    claimedByRun.set(runId, (claimedByRun.get(runId) ?? 0) + 1);
  };

  for (const item of timeItems) {
    if (item.claimedRunId) {
      claim(item.claimedRunId);
      continue;
    }
    const p = item.priced;
    if (p.status === "EXCLUDED") {
      const reason = p.exclusionReason as ExclusionReason;
      const acc = excludedByReason.get(reason) ?? { count: 0, seconds: 0 };
      acc.count += 1;
      acc.seconds += p.workedSeconds + p.unclassifiedSeconds;
      excludedByReason.set(reason, acc);
      continue;
    }
    lines.push({
      sourceType: item.sourceType,
      sourceId: item.entryId,
      projectPlanId: item.projectPlanId,
      ticketId: item.ticketId,
      taskId: item.taskId,
      performedById: item.performedById,
      description: timeLineDescription(item),
      workedSeconds: p.workedSeconds,
      hourlyRateCents: p.rateCents,
      rateSource: p.rateSource ?? "NONE",
      quantity: 1,
      amountCents: p.amountCents ?? 0,
      billable: p.status === "BILLABLE",
      nonBillableReason: p.nonBillableReason,
      sourceOccurredAt: item.startedAt,
    });
  }

  for (const fee of feeItems) {
    if (fee.claimedRunId) {
      claim(fee.claimedRunId);
      continue;
    }
    lines.push({
      sourceType: fee.sourceType,
      sourceId: fee.projectPlanId,
      projectPlanId: fee.projectPlanId,
      ticketId: null,
      taskId: null,
      performedById: null,
      description: `${fee.projectName} — ${FEE_LABEL[fee.sourceType]}`,
      workedSeconds: null,
      hourlyRateCents: null,
      rateSource: "FIXED_FEE",
      quantity: 1,
      amountCents: fee.amountCents,
      billable: true,
      nonBillableReason: null,
      sourceOccurredAt: fee.occurredAt,
    });
  }

  lines.sort(
    (a, b) => a.sourceOccurredAt.getTime() - b.sourceOccurredAt.getTime(),
  );
  return {
    lines,
    warnings: {
      excluded: Array.from(excludedByReason, ([reason, v]) => ({
        reason,
        ...v,
      })),
      alreadyBilledCount,
    },
    claimedByRun,
  };
}

const NOTHING_TO_CLOSE = "Nada a fechar neste período";

function brDate(iso: string): string {
  return `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;
}

/**
 * Por que o fechamento sairia vazio: itens já presos em outro fechamento,
 * itens fora da cobrança (por motivo) ou nada realizado no período. Vem dos
 * mesmos avisos da prévia, então a mensagem e a prévia nunca divergem.
 */
export function nothingToCloseMessage(warnings: BillingWarnings): string {
  const parts: string[] = [];
  if (warnings.alreadyBilledCount > 0) {
    const runs = (warnings.claimedRuns ?? []).map(
      (r) =>
        `${RUN_STATUS_LABEL[r.status] ?? r.status} de ${brDate(r.periodStartDate)} a ${brDate(r.periodEndDate)}`,
    );
    parts.push(
      `${warnings.alreadyBilledCount} item(ns) já estão em outro fechamento` +
        (runs.length ? ` (${runs.join("; ")})` : "") +
        ", que aparece na lista de fechamentos",
    );
  }
  if (warnings.excluded.length) {
    const total = warnings.excluded.reduce((acc, w) => acc + w.count, 0);
    const reasons = warnings.excluded.map(
      (w) => `${EXCLUSION_LABEL[w.reason] ?? w.reason} (${w.count})`,
    );
    parts.push(
      `${total} registro(s) ficaram fora da cobrança: ${reasons.join("; ")}`,
    );
  }
  if (!parts.length) {
    return `${NOTHING_TO_CLOSE}: sem horas realizadas nem taxas fixas pendentes para este cliente.`;
  }
  return `${NOTHING_TO_CLOSE}: ${parts.join(". ")}.`;
}

/** Totais de um conjunto de linhas; recusa valor que não cabe no banco. */
export function summarizeLines(
  lines: Array<
    Pick<
      BillingLineDraft,
      "sourceType" | "workedSeconds" | "amountCents" | "billable"
    >
  >,
): BillingTotals {
  const totals: BillingTotals = {
    projectSeconds: 0,
    ticketSeconds: 0,
    nonBillableSeconds: 0,
    projectAmountCents: 0,
    ticketAmountCents: 0,
    fixedFeesAmountCents: 0,
    totalAmountCents: 0,
  };
  for (const line of lines) {
    if (line.amountCents < 0 || (line.workedSeconds ?? 0) < 0) {
      throw new BadRequestError("Linha de fechamento com valor negativo.");
    }
    const seconds = line.workedSeconds ?? 0;
    if (!line.billable) {
      totals.nonBillableSeconds += seconds;
      continue;
    }
    if (line.sourceType === "PROJECT_TIME") {
      totals.projectSeconds += seconds;
      totals.projectAmountCents += line.amountCents;
    } else if (line.sourceType === "TICKET_TIME") {
      totals.ticketSeconds += seconds;
      totals.ticketAmountCents += line.amountCents;
    } else {
      totals.fixedFeesAmountCents += line.amountCents;
    }
    totals.totalAmountCents += line.amountCents;
  }
  for (const value of Object.values(totals)) {
    if (value > MAX_DB_INT) {
      throw new BadRequestError(
        "Total do fechamento ultrapassa o limite suportado — divida o período.",
      );
    }
  }
  return totals;
}
