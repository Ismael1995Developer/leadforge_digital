/**
 * Tipos do fechamento por horas.
 *
 * Cinco conceitos que nunca se misturam: ESTIMADO (Task.estimatedMinutes, só
 * para comparação), REALIZADO (TaskTimeEntry classificada), FATURÁVEL,
 * NÃO FATURÁVEL (com motivo) e FATURADO (linha num fechamento ativo).
 */

import type {
  BillingLineSource,
  BillingRunOrigin,
  BillingRunStatus,
  TicketBillingKind,
  TicketClosureReason,
  TicketStatus,
  TimeEntryOrigin,
  TimeExecutor,
} from "@prisma/client";

export type { BillingLineSource, BillingRunOrigin, BillingRunStatus };

export type TimeSourceType = Extract<
  BillingLineSource,
  "PROJECT_TIME" | "TICKET_TIME"
>;
export type FeeSourceType = Extract<
  BillingLineSource,
  "BETA_MONITORING_FEE" | "EXTENDED_WARRANTY_FEE"
>;

/** De onde veio a taxa aplicada. `TICKET_TRIAGE` = snapshot da triagem. */
export type RateSource =
  | "TICKET_TRIAGE"
  | "TASK"
  /** Taxa específica do projeto (`BillableRate` escopo PROJECT). */
  | "PROJECT"
  | "CONTRACT"
  | "CLIENT"
  | "USER_SPACE"
  /** `PricingSettings.projectHourlyRateCents` — Hora de Projeto do espaço. */
  | "PROJECT_DEFAULT"
  /** BillableRate SPACE legado: só quando a Hora de Projeto não existe. */
  | "SPACE"
  | "FIXED_FEE"
  /** Linha não faturável: nenhuma taxa aplicada. */
  | "NONE";

/** Por que uma entrada de tempo NÃO pode entrar num fechamento. */
export type ExclusionReason =
  /** Projeto sem modalidade de cobrança definida (legado ou recém-criado). */
  | "BILLING_MODEL_UNSET"
  /**
   * Projeto FIXED_PRICE: a receita vem do preço fechado. Informativo — a
   * hora continua em realizado/custo, só não é cobrada por hora.
   */
  | "FIXED_PRICE"
  /** Projeto HYBRID: tarefa não autorizada como adicional. */
  | "HYBRID_NOT_AUTHORIZED"
  /** Sem classificação normal/extra (histórico anterior à Fase 8.5). */
  | "UNCLASSIFIED"
  /** Chamado ainda sem decisão de faturamento (billingKind = PENDING). */
  | "TICKET_UNDECIDED"
  /**
   * Chamado faturável que ainda não foi encerrado (OPEN, IN_QUEUE,
   * IN_PROGRESS, WAITING, RESOLVED): só `CLOSED` + faturável gera cobrança,
   * e a competência é o mês do encerramento. Visível, nunca some.
   */
  | "TICKET_NOT_CLOSED"
  /**
   * Sessão de IA sem origem confiável (só o cronômetro do servidor, `TIMER`,
   * vale): fica fora e visível para revisão — nunca é backfillada.
   */
  | "AI_ORIGIN_UNTRUSTED"
  /** Convertido em projeto, mas o projeto de origem não está ativo. */
  | "TICKET_CONVERTED_NO_PROJECT"
  /** Chamado cancelado: nunca cobra. */
  | "TICKET_CANCELLED"
  /** `CLOSED` sem `closedAt`: sem competência definida — corrigir o dado. */
  | "TICKET_CLOSED_WITHOUT_DATE"
  /** Faturável, mas sem taxa configurada/congelada — nunca vira R$ 0. */
  | "NO_RATE"
  /** Projeto/chamado sem Client: não há a quem cobrar. */
  | "NO_CLIENT";

export type ItemStatus = "BILLABLE" | "NON_BILLABLE" | "EXCLUDED";

/** Escopo já verificado pelo guard do Financeiro. */
export interface HourlyBillingScope {
  tenantId: string;
  space: string;
  /** Custo/hora e margem só para quem vê dado sensível do Financeiro. */
  canSeeCost: boolean;
}

export interface PricedTime {
  status: ItemStatus;
  exclusionReason: ExclusionReason | null;
  /** Segundos classificados (normal + extra). */
  workedSeconds: number;
  unclassifiedSeconds: number;
  rateCents: number | null;
  rateSource: RateSource | null;
  /** Receita: 0 quando não faturável; null quando excluída. */
  amountCents: number | null;
  nonBillableReason: TicketBillingKind | null;
  /** null = sem custo/hora do colaborador (nunca inventado). */
  laborCostCents: number | null;
}

export interface CollectedTimeItem {
  sourceType: TimeSourceType;
  entryId: string;
  taskId: string;
  taskTitle: string;
  projectPlanId: string | null;
  projectName: string | null;
  ticketId: string | null;
  ticketLabel: string | null;
  /** Chamado vinculado a um projeto (correção/garantia) — só para relatório. */
  ticketProjectPlanId: string | null;
  clientId: string | null;
  performedById: string | null;
  /** Campos de contexto (relatório interno e dry-run) — nunca vão ao Client. */
  createdById?: string | null;
  executor?: TimeExecutor;
  entryOrigin?: TimeEntryOrigin | null;
  ticketStatus?: TicketStatus | null;
  ticketClosedAt?: Date | null;
  ticketClosureReason?: TicketClosureReason | null;
  startedAt: Date;
  priced: PricedTime;
  /** Fechamento ativo que já contém esta entrada (FATURADO), se houver. */
  claimedRunId: string | null;
}

export interface CollectedFeeItem {
  sourceType: FeeSourceType;
  projectPlanId: string;
  projectName: string;
  clientId: string | null;
  occurredAt: Date;
  amountCents: number;
  claimedRunId: string | null;
}

export interface BillingLineDraft {
  sourceType: BillingLineSource;
  sourceId: string;
  projectPlanId: string | null;
  ticketId: string | null;
  taskId: string | null;
  performedById: string | null;
  description: string;
  workedSeconds: number | null;
  hourlyRateCents: number | null;
  rateSource: RateSource;
  quantity: number;
  amountCents: number;
  billable: boolean;
  nonBillableReason: string | null;
  sourceOccurredAt: Date;
}

export interface BillingTotals {
  projectSeconds: number;
  ticketSeconds: number;
  nonBillableSeconds: number;
  projectAmountCents: number;
  ticketAmountCents: number;
  fixedFeesAmountCents: number;
  totalAmountCents: number;
}

/** O que ficou de fora de um fechamento, e por quê — nunca some calado. */
/** Fechamento ativo que já contém fontes do período pedido. */
export interface ClaimedRunRef {
  id: string;
  status: BillingRunStatus;
  periodStartDate: string;
  periodEndDate: string;
  /** Quantas fontes do período estão nele. */
  count: number;
}

export interface BillingWarnings {
  excluded: Array<{ reason: ExclusionReason; count: number; seconds: number }>;
  /** Fontes do período já presentes em outro fechamento ativo. */
  alreadyBilledCount: number;
  /**
   * Os fechamentos que prendem essas fontes, para a tela levar até eles. A
   * soma de `count` pode ser menor que `alreadyBilledCount` quando o
   * fechamento é de outro espaço.
   */
  claimedRuns?: ClaimedRunRef[];
  /**
   * Horas de tarefas SEM chamado nem projeto no período: não são cobradas e
   * só entram depois de vinculadas (`POST /tarefas/[id]/vinculo`). Só na
   * prévia; nunca grava nada.
   */
  unlinked?: { count: number; seconds: number };
}

export interface BillingRunLineDTO extends Omit<
  BillingLineDraft,
  "sourceOccurredAt"
> {
  id: string;
  sourceOccurredAt: string;
  performerName: string | null;
  released: boolean;
}

export interface BillingRunDTO extends BillingTotals {
  id: string;
  clientId: string;
  clientName: string;
  periodStartDate: string;
  periodEndDate: string;
  timezone: string;
  status: BillingRunStatus;
  origin: BillingRunOrigin;
  invoiceId: string | null;
  createdById: string | null;
  createdAt: string;
  finalizedAt: string | null;
  invoicedAt: string | null;
  cancelledAt: string | null;
  cancelReason: string | null;
  lineCount: number;
}

export interface BillingRunDetailDTO extends BillingRunDTO {
  lines: BillingRunLineDTO[];
}

export interface BillingPreviewDTO {
  clientId: string;
  clientName: string;
  periodStartDate: string;
  periodEndDate: string;
  timezone: string;
  totals: BillingTotals;
  lines: BillingRunLineDTO[];
  warnings: BillingWarnings;
}
