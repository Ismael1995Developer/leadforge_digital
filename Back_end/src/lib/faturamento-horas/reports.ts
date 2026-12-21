/**
 * Relatórios do fechamento por horas.
 *
 * Mesma coleta do fechamento (`collect.ts`), então relatório e cobrança nunca
 * divergem sobre o que é hora faturável. Três números que não se confundem:
 * - REALIZADO: segundos de TaskTimeEntry HUMAN no período;
 * - SEM FECHAMENTO (`toBill`): faturável que ainda não está em fechamento
 *   ativo;
 * - PREVISTO / A FATURAR / FATURADO: linhas CONGELADAS de fechamentos DRAFT /
 *   FINALIZED / INVOICED com fatura viva (o snapshot, não um recálculo com a
 *   taxa de hoje) — etapas de `revenueStageOf`, nunca somadas entre si.
 * ESTIMADO (Task/Ticket.estimatedMinutes) aparece só na comparação — nunca
 * é somado a hora trabalhada nem cobrado.
 *
 * Custo e margem só com `canSeeCost`, e margem só quando TODA hora do recorte
 * tem custo/hora configurado: margem com custo parcial pareceria maior do que
 * é.
 */

import type { Prisma, TicketBillingKind } from "@prisma/client";
import { prisma } from "@backend/lib/prisma";
import {
  collectFeeItems,
  collectTimeItems,
  type CollectFilters,
} from "./collect";
import { currentMonthPeriod, resolveBillingPeriod } from "./period";
import { getBusinessHours } from "@backend/lib/empresa/repository";
import { revenueStageOf } from "./run-finance";
import type {
  CollectedFeeItem,
  CollectedTimeItem,
  ExclusionReason,
  HourlyBillingScope,
} from "./types";

export interface ReportFilters {
  startDate: string;
  endDate: string;
  clientId?: string;
  projectPlanId?: string;
  ticketId?: string;
  userId?: string;
  /**
   * "TICKETS": só horas de chamado (Help Desk). Mesma coleta e mesmo
   * snapshot — o recorte acontece depois, nunca um segundo cálculo; taxas
   * fixas (de projeto) ficam de fora.
   */
  source?: "TICKETS";
}

export interface HoursSummary {
  totalSeconds: number;
  projectSeconds: number;
  ticketSeconds: number;
  billableSeconds: number;
  nonBillableSeconds: number;
  excludedSeconds: number;
  excluded: Array<{ reason: ExclusionReason; seconds: number; count: number }>;
  /**
   * Realizado em projeto FIXED_PRICE: entra no total e no custo, mas não em
   * `excludedSeconds` — não há o que revisar, a receita vem do preço fechado.
   */
  fixedPriceSeconds: number;
}

export interface FinanceSummary {
  /** Valor faturável do realizado no período, à taxa aplicável. */
  billableAmountCents: number;
  projectAmountCents: number;
  ticketAmountCents: number;
  fixedFeesAmountCents: number;
  /** Faturável ainda fora de qualquer fechamento ativo. */
  toBillAmountCents: number;
  /** Em rascunho (DRAFT) — ainda pode mudar. */
  draftAmountCents: number;
  /** Fechado (FINALIZED), ainda sem cobrança gerada. */
  finalizedAmountCents: number;
  /** Fechamentos INVOICED com fatura viva (PENDING ou PAID). */
  billedAmountCents: number;
  /** Parte do faturado cuja fatura está PENDING (conta a receber). */
  receivableAmountCents: number;
  /** Parte do faturado cuja fatura está PAID (entrou no caixa). */
  receivedAmountCents: number;
  /** `null` sem permissão de custo. */
  laborCostCents: number | null;
  /** Horas sem custo/hora configurado — margem não é calculada se > 0. */
  secondsWithoutCost: number | null;
  /**
   * Valor faturável − custo das horas cobráveis por hora. Horas FIXED_PRICE
   * ficam fora dos dois lados: a receita delas vem do preço fechado.
   */
  marginCents: number | null;
}

export interface UserHoursRow {
  userId: string | null;
  name: string;
  totalSeconds: number;
  billableSeconds: number;
  nonBillableSeconds: number;
  amountCents: number;
  laborCostCents: number | null;
}

export interface ProjectReportRow {
  projectPlanId: string;
  name: string;
  clientName: string | null;
  estimatedMinutes: number;
  actualSeconds: number;
  actualAllTimeSeconds: number;
  billableSeconds: number;
  /** Horas NÃO faturáveis de chamados vinculados (garantia, Beta…). */
  linkedTicketNonBillableSeconds: number;
  amountCents: number;
  fixedFeesAmountCents: number;
  rates: number[];
}

export interface TicketReportRow {
  ticketId: string;
  label: string;
  clientName: string | null;
  billingKind: TicketBillingKind;
  estimatedMinutes: number | null;
  actualSeconds: number;
  actualAllTimeSeconds: number;
  billableSeconds: number;
  hourlyRateCents: number | null;
  amountCents: number;
}

export interface ClientReportRow {
  clientId: string;
  name: string;
  projectSeconds: number;
  ticketSeconds: number;
  nonBillableSeconds: number;
  billableAmountCents: number;
  toBillAmountCents: number;
  finalizedAmountCents: number;
  billedAmountCents: number;
}

export interface EstimateRow {
  kind: "PROJECT" | "TICKET";
  id: string;
  label: string;
  estimatedMinutes: number;
  actualSeconds: number;
  /** actual − estimado, em segundos. */
  differenceSeconds: number;
  /** null quando não há estimativa (divisão por zero). */
  differencePercent: number | null;
}

/**
 * Uma linha do "Fora da cobrança (revisar)": as horas de um chamado ou de um
 * projeto que ficaram fora por um motivo. Soma exatamente o
 * `hours.excludedSeconds` (mesma regra de `aggregateHours`).
 */
export interface ExcludedReportRow {
  kind: "PROJECT" | "TICKET";
  /** Chamado ou projeto de origem; null só se o lançamento perdeu os dois. */
  id: string | null;
  label: string;
  clientName: string | null;
  reason: ExclusionReason;
  seconds: number;
  /** Lançamentos de hora agrupados nesta linha. */
  count: number;
}

export interface HourlyReport {
  periodStartDate: string;
  periodEndDate: string;
  timezone: string;
  canSeeCost: boolean;
  hours: HoursSummary;
  finance: FinanceSummary;
  byUser: UserHoursRow[];
  byProject: ProjectReportRow[];
  byTicket: TicketReportRow[];
  byClient: ClientReportRow[];
  estimateVsActual: EstimateRow[];
  /** O que compõe o "Fora da cobrança (revisar)", por origem e motivo. */
  excludedItems: ExcludedReportRow[];
}

interface SnapshotLine {
  sourceType: string;
  sourceId: string;
  clientId: string;
  amountCents: number;
  billable: boolean;
  runStatus: string;
  /** Status da Invoice do fechamento, quando cobrado. */
  invoiceStatus?: string | null;
}

/** Linhas ativas (não liberadas) cujo trabalho caiu no período. */
async function loadActiveLines(
  scope: HourlyBillingScope,
  f: CollectFilters,
): Promise<SnapshotLine[]> {
  const where: Prisma.BillingLineWhereInput = {
    tenantId: scope.tenantId,
    space: scope.space,
    releasedAt: null,
    sourceOccurredAt: { gte: f.periodStart, lt: f.periodEnd },
    ...(f.clientId ? { clientId: f.clientId } : {}),
    ...(f.projectPlanId ? { projectPlanId: f.projectPlanId } : {}),
    ...(f.ticketId ? { ticketId: f.ticketId } : {}),
    ...(f.userId ? { performedById: f.userId } : {}),
  };
  const rows = await prisma.billingLine.findMany({
    where,
    select: {
      sourceType: true,
      sourceId: true,
      clientId: true,
      amountCents: true,
      billable: true,
      billingRun: { select: { status: true, invoiceId: true } },
    },
  });
  const invoiceIds = [
    ...new Set(rows.map((r) => r.billingRun.invoiceId).filter(Boolean)),
  ] as string[];
  const invoices = invoiceIds.length
    ? await prisma.invoice.findMany({
        where: {
          id: { in: invoiceIds },
          tenantId: scope.tenantId,
          space: scope.space,
          deletedAt: null,
        },
        select: { id: true, status: true },
      })
    : [];
  const invoiceStatus = new Map(invoices.map((i) => [i.id, i.status]));
  return rows.map((r) => ({
    sourceType: r.sourceType,
    sourceId: r.sourceId,
    clientId: r.clientId,
    amountCents: r.amountCents,
    billable: r.billable,
    runStatus: r.billingRun.status,
    invoiceStatus: r.billingRun.invoiceId
      ? (invoiceStatus.get(r.billingRun.invoiceId) ?? null)
      : null,
  }));
}

function pct(actual: number, estimated: number): number | null {
  if (estimated <= 0) return null;
  return Math.round(((actual - estimated) / estimated) * 1000) / 10;
}

interface AggregateInput {
  canSeeCost: boolean;
  timeItems: CollectedTimeItem[];
  feeItems: CollectedFeeItem[];
  lines: SnapshotLine[];
}

/** Agregação PURA — separada da leitura para ser testável sem banco. */
export function aggregateHours(input: AggregateInput): {
  hours: HoursSummary;
  finance: FinanceSummary;
} {
  const hours: HoursSummary = {
    totalSeconds: 0,
    projectSeconds: 0,
    ticketSeconds: 0,
    billableSeconds: 0,
    nonBillableSeconds: 0,
    excludedSeconds: 0,
    excluded: [],
    fixedPriceSeconds: 0,
  };
  const excluded = new Map<
    ExclusionReason,
    { seconds: number; count: number }
  >();
  let projectAmount = 0;
  let ticketAmount = 0;
  let toBill = 0;
  let laborCost = 0;
  let secondsWithoutCost = 0;
  let fixedPriceCost = 0;
  let fixedPriceWithoutCost = 0;

  for (const item of input.timeItems) {
    const p = item.priced;
    const seconds = p.workedSeconds + p.unclassifiedSeconds;
    hours.totalSeconds += seconds;
    if (item.sourceType === "PROJECT_TIME") hours.projectSeconds += seconds;
    else hours.ticketSeconds += seconds;
    if (p.laborCostCents == null) secondsWithoutCost += seconds;
    else laborCost += p.laborCostCents;

    if (p.status === "EXCLUDED" && p.exclusionReason === "FIXED_PRICE") {
      hours.fixedPriceSeconds += seconds;
      if (p.laborCostCents == null) fixedPriceWithoutCost += seconds;
      else fixedPriceCost += p.laborCostCents;
      continue;
    }
    if (p.status === "EXCLUDED") {
      hours.excludedSeconds += seconds;
      const reason = p.exclusionReason as ExclusionReason;
      const acc = excluded.get(reason) ?? { seconds: 0, count: 0 };
      acc.seconds += seconds;
      acc.count += 1;
      excluded.set(reason, acc);
      continue;
    }
    if (p.status === "NON_BILLABLE") {
      hours.nonBillableSeconds += p.workedSeconds;
      continue;
    }
    hours.billableSeconds += p.workedSeconds;
    const amount = p.amountCents ?? 0;
    if (item.sourceType === "PROJECT_TIME") projectAmount += amount;
    else ticketAmount += amount;
    if (!item.claimedRunId) toBill += amount;
  }
  hours.excluded = Array.from(excluded, ([reason, v]) => ({ reason, ...v }));

  let fees = 0;
  for (const fee of input.feeItems) {
    fees += fee.amountCents;
    if (!fee.claimedRunId) toBill += fee.amountCents;
  }

  let draft = 0;
  let finalized = 0;
  let billed = 0;
  let receivable = 0;
  let received = 0;
  for (const line of input.lines) {
    if (!line.billable) continue;
    const { stage, collection } = revenueStageOf(
      line.runStatus,
      line.invoiceStatus,
    );
    if (stage === "EXPECTED") draft += line.amountCents;
    else if (stage === "TO_INVOICE") finalized += line.amountCents;
    else if (stage === "INVOICED") billed += line.amountCents;
    if (collection === "RECEIVABLE") receivable += line.amountCents;
    else if (collection === "RECEIVED") received += line.amountCents;
  }

  const billableAmount = projectAmount + ticketAmount + fees;
  const marginSeconds = hours.totalSeconds - hours.fixedPriceSeconds;
  const marginWithoutCost = secondsWithoutCost - fixedPriceWithoutCost;
  return {
    hours,
    finance: {
      billableAmountCents: billableAmount,
      projectAmountCents: projectAmount,
      ticketAmountCents: ticketAmount,
      fixedFeesAmountCents: fees,
      toBillAmountCents: toBill,
      draftAmountCents: draft,
      finalizedAmountCents: finalized,
      billedAmountCents: billed,
      receivableAmountCents: receivable,
      receivedAmountCents: received,
      laborCostCents: input.canSeeCost ? laborCost : null,
      secondsWithoutCost: input.canSeeCost ? secondsWithoutCost : null,
      marginCents:
        input.canSeeCost && marginWithoutCost === 0 && marginSeconds > 0
          ? billableAmount - (laborCost - fixedPriceCost)
          : null,
    },
  };
}

/**
 * Agrupa as horas fora da cobrança por chamado ou projeto e motivo. PURA.
 * Mesma regra do `excludedSeconds` de `aggregateHours`: EXCLUDED, exceto
 * preço fechado (a receita vem do contrato), somando trabalhado e não
 * classificado.
 */
export function groupExcludedItems(
  timeItems: CollectedTimeItem[],
  clientName: ReadonlyMap<string, string>,
): ExcludedReportRow[] {
  const rows = new Map<string, ExcludedReportRow>();
  for (const item of timeItems) {
    const p = item.priced;
    if (p.status !== "EXCLUDED" || p.exclusionReason === "FIXED_PRICE") {
      continue;
    }
    const reason = p.exclusionReason as ExclusionReason;
    const ticket = item.sourceType === "TICKET_TIME";
    const id = ticket ? item.ticketId : item.projectPlanId;
    const key = `${ticket ? "T" : "P"}:${id ?? item.taskId}:${reason}`;
    const row = rows.get(key) ?? {
      kind: ticket ? ("TICKET" as const) : ("PROJECT" as const),
      id,
      label:
        (ticket ? item.ticketLabel : item.projectName) ?? item.taskTitle ?? "—",
      clientName: item.clientId
        ? (clientName.get(item.clientId) ?? null)
        : null,
      reason,
      seconds: 0,
      count: 0,
    };
    row.seconds += p.workedSeconds + p.unclassifiedSeconds;
    row.count += 1;
    rows.set(key, row);
  }
  return [...rows.values()].sort(
    (a, b) => b.seconds - a.seconds || a.label.localeCompare(b.label),
  );
}

async function periodFilters(
  scope: HourlyBillingScope,
  f: ReportFilters,
): Promise<{
  filters: CollectFilters;
  startDate: string;
  endDate: string;
  timezone: string;
}> {
  const { timezone } = await getBusinessHours();
  const period = resolveBillingPeriod(f.startDate, f.endDate, timezone);
  return {
    filters: {
      tenantId: scope.tenantId,
      space: scope.space,
      periodStart: period.periodStart,
      periodEnd: period.periodEnd,
      clientId: f.clientId,
      projectPlanId: f.projectPlanId,
      ticketId: f.ticketId,
      userId: f.userId,
    },
    startDate: period.periodStartDate,
    endDate: period.periodEndDate,
    timezone,
  };
}

/** Horas HUMAN de todo o histórico, por Task (para o "realizado total"). */
async function allTimeSecondsByTask(
  scope: HourlyBillingScope,
  taskIds: string[],
): Promise<Map<string, number>> {
  if (!taskIds.length) return new Map();
  const rows = await prisma.taskTimeEntry.groupBy({
    by: ["taskId"],
    where: {
      tenantId: scope.tenantId,
      space: scope.space,
      // HUMAN e AI: o realizado total acompanha o que o fechamento cobra.
      executor: { in: ["HUMAN", "AI"] },
      taskId: { in: taskIds },
    },
    _sum: { seconds: true },
  });
  return new Map(rows.map((r) => [r.taskId, r._sum.seconds ?? 0]));
}

export async function getHourlyReport(
  scope: HourlyBillingScope,
  f: ReportFilters,
): Promise<HourlyReport> {
  const { filters, startDate, endDate, timezone } = await periodFilters(
    scope,
    f,
  );
  const onlyTickets = f.source === "TICKETS";
  const [allTimeItems, allFeeItems, allLines] = await Promise.all([
    collectTimeItems(prisma, filters),
    onlyTickets ? Promise.resolve([]) : collectFeeItems(prisma, filters),
    loadActiveLines(scope, filters),
  ]);
  const timeItems = onlyTickets
    ? allTimeItems.filter((i) => i.sourceType === "TICKET_TIME")
    : allTimeItems;
  const feeItems = allFeeItems;
  const lines = onlyTickets
    ? allLines.filter((l) => l.sourceType === "TICKET_TIME")
    : allLines;
  const { hours, finance } = aggregateHours({
    canSeeCost: scope.canSeeCost,
    timeItems,
    feeItems,
    lines,
  });

  // ---- nomes (uma consulta por entidade) ----
  const userIds = [
    ...new Set(timeItems.map((i) => i.performedById).filter(Boolean)),
  ] as string[];
  const clientIds = [
    ...new Set(
      [
        ...timeItems.map((i) => i.clientId),
        ...feeItems.map((i) => i.clientId),
        ...lines.map((l) => l.clientId),
      ].filter(Boolean),
    ),
  ] as string[];
  const planIds = [
    ...new Set(
      [
        ...timeItems.map((i) => i.projectPlanId ?? i.ticketProjectPlanId),
        ...feeItems.map((i) => i.projectPlanId),
      ].filter(Boolean),
    ),
  ] as string[];
  const ticketIds = [
    ...new Set(timeItems.map((i) => i.ticketId).filter(Boolean)),
  ] as string[];

  const [users, clients, plans, tickets] = await Promise.all([
    userIds.length
      ? prisma.user.findMany({
          where: { id: { in: userIds } },
          select: { id: true, name: true },
        })
      : Promise.resolve([]),
    clientIds.length
      ? prisma.client.findMany({
          where: {
            id: { in: clientIds },
            tenantId: scope.tenantId,
            space: scope.space,
          },
          select: { id: true, companyName: true },
        })
      : Promise.resolve([]),
    planIds.length
      ? prisma.projectPlan.findMany({
          where: {
            id: { in: planIds },
            tenantId: scope.tenantId,
            space: scope.space,
          },
          select: { id: true, name: true, clientId: true },
        })
      : Promise.resolve([]),
    ticketIds.length
      ? prisma.ticket.findMany({
          where: {
            id: { in: ticketIds },
            tenantId: scope.tenantId,
            space: scope.space,
          },
          select: {
            id: true,
            code: true,
            protocol: true,
            clientId: true,
            billingKind: true,
            estimatedMinutes: true,
            hourlyRateCentsSnapshot: true,
          },
        })
      : Promise.resolve([]),
  ]);
  const userName = new Map(users.map((u) => [u.id, u.name]));
  const clientName = new Map(clients.map((c) => [c.id, c.companyName]));

  // Estimativa e realizado total, por Task de projeto e de chamado.
  const [planTasks, ticketTasks] = await Promise.all([
    plans.length
      ? prisma.task.findMany({
          where: {
            tenantId: scope.tenantId,
            space: scope.space,
            projectPlanId: { in: plans.map((p) => p.id) },
            ticketId: null,
            deletedAt: null,
          },
          select: { id: true, projectPlanId: true, estimatedMinutes: true },
        })
      : Promise.resolve([]),
    tickets.length
      ? prisma.task.findMany({
          where: {
            tenantId: scope.tenantId,
            space: scope.space,
            ticketId: { in: tickets.map((t) => t.id) },
          },
          select: { id: true, ticketId: true },
        })
      : Promise.resolve([]),
  ]);
  const allTime = await allTimeSecondsByTask(scope, [
    ...planTasks.map((t) => t.id),
    ...ticketTasks.map((t) => t.id),
  ]);

  // ---- por colaborador ----
  const byUserMap = new Map<string, UserHoursRow>();
  for (const item of timeItems) {
    const key = item.performedById ?? "—";
    const row = byUserMap.get(key) ?? {
      userId: item.performedById,
      name: item.performedById
        ? (userName.get(item.performedById) ?? "Usuário removido")
        : "Sem executor",
      totalSeconds: 0,
      billableSeconds: 0,
      nonBillableSeconds: 0,
      amountCents: 0,
      laborCostCents: scope.canSeeCost ? 0 : null,
    };
    const p = item.priced;
    row.totalSeconds += p.workedSeconds + p.unclassifiedSeconds;
    if (p.status === "BILLABLE") {
      row.billableSeconds += p.workedSeconds;
      row.amountCents += p.amountCents ?? 0;
    } else if (p.status === "NON_BILLABLE") {
      row.nonBillableSeconds += p.workedSeconds;
    }
    if (row.laborCostCents != null && p.laborCostCents != null) {
      row.laborCostCents += p.laborCostCents;
    }
    byUserMap.set(key, row);
  }

  // ---- por projeto ----
  const projectRows = new Map<string, ProjectReportRow>();
  for (const plan of plans) {
    const tasks = planTasks.filter((t) => t.projectPlanId === plan.id);
    projectRows.set(plan.id, {
      projectPlanId: plan.id,
      name: plan.name,
      clientName: plan.clientId
        ? (clientName.get(plan.clientId) ?? null)
        : null,
      estimatedMinutes: tasks.reduce(
        (s, t) => s + (t.estimatedMinutes ?? 0),
        0,
      ),
      actualSeconds: 0,
      actualAllTimeSeconds: tasks.reduce(
        (s, t) => s + (allTime.get(t.id) ?? 0),
        0,
      ),
      billableSeconds: 0,
      linkedTicketNonBillableSeconds: 0,
      amountCents: 0,
      fixedFeesAmountCents: 0,
      rates: [],
    });
  }
  for (const item of timeItems) {
    const p = item.priced;
    if (item.sourceType === "PROJECT_TIME" && item.projectPlanId) {
      const row = projectRows.get(item.projectPlanId);
      if (!row) continue;
      row.actualSeconds += p.workedSeconds + p.unclassifiedSeconds;
      if (p.status === "BILLABLE") {
        row.billableSeconds += p.workedSeconds;
        row.amountCents += p.amountCents ?? 0;
        if (p.rateCents != null && !row.rates.includes(p.rateCents))
          row.rates.push(p.rateCents);
      }
    } else if (item.ticketProjectPlanId && p.status === "NON_BILLABLE") {
      const row = projectRows.get(item.ticketProjectPlanId);
      if (row) row.linkedTicketNonBillableSeconds += p.workedSeconds;
    }
  }
  for (const fee of feeItems) {
    const row = projectRows.get(fee.projectPlanId);
    if (row) row.fixedFeesAmountCents += fee.amountCents;
  }

  // ---- por chamado ----
  const ticketRows = new Map<string, TicketReportRow>();
  for (const t of tickets) {
    const tasks = ticketTasks.filter((x) => x.ticketId === t.id);
    ticketRows.set(t.id, {
      ticketId: t.id,
      label: t.protocol ?? t.code,
      clientName: t.clientId ? (clientName.get(t.clientId) ?? null) : null,
      billingKind: t.billingKind,
      estimatedMinutes: t.estimatedMinutes,
      actualSeconds: 0,
      actualAllTimeSeconds: tasks.reduce(
        (s, x) => s + (allTime.get(x.id) ?? 0),
        0,
      ),
      billableSeconds: 0,
      hourlyRateCents: t.hourlyRateCentsSnapshot,
      amountCents: 0,
    });
  }
  for (const item of timeItems) {
    if (item.sourceType !== "TICKET_TIME" || !item.ticketId) continue;
    const row = ticketRows.get(item.ticketId);
    if (!row) continue;
    const p = item.priced;
    row.actualSeconds += p.workedSeconds + p.unclassifiedSeconds;
    if (p.status === "BILLABLE") {
      row.billableSeconds += p.workedSeconds;
      row.amountCents += p.amountCents ?? 0;
    }
  }

  // ---- por cliente ----
  const clientRows = new Map<string, ClientReportRow>();
  const clientRow = (id: string): ClientReportRow => {
    let row = clientRows.get(id);
    if (!row) {
      row = {
        clientId: id,
        name: clientName.get(id) ?? "Cliente removido",
        projectSeconds: 0,
        ticketSeconds: 0,
        nonBillableSeconds: 0,
        billableAmountCents: 0,
        toBillAmountCents: 0,
        finalizedAmountCents: 0,
        billedAmountCents: 0,
      };
      clientRows.set(id, row);
    }
    return row;
  };
  for (const item of timeItems) {
    if (!item.clientId) continue;
    const row = clientRow(item.clientId);
    const p = item.priced;
    const seconds = p.workedSeconds + p.unclassifiedSeconds;
    if (item.sourceType === "PROJECT_TIME") row.projectSeconds += seconds;
    else row.ticketSeconds += seconds;
    if (p.status === "NON_BILLABLE") row.nonBillableSeconds += p.workedSeconds;
    if (p.status === "BILLABLE") {
      row.billableAmountCents += p.amountCents ?? 0;
      if (!item.claimedRunId) row.toBillAmountCents += p.amountCents ?? 0;
    }
  }
  for (const fee of feeItems) {
    if (!fee.clientId) continue;
    const row = clientRow(fee.clientId);
    row.billableAmountCents += fee.amountCents;
    if (!fee.claimedRunId) row.toBillAmountCents += fee.amountCents;
  }
  for (const line of lines) {
    if (!line.billable) continue;
    const { stage } = revenueStageOf(line.runStatus, line.invoiceStatus);
    if (stage === "TO_INVOICE")
      clientRow(line.clientId).finalizedAmountCents += line.amountCents;
    else if (stage === "INVOICED")
      clientRow(line.clientId).billedAmountCents += line.amountCents;
  }

  // ---- estimado × realizado (histórico inteiro do item) ----
  const estimateVsActual: EstimateRow[] = [
    ...[...projectRows.values()].map((r) => ({
      kind: "PROJECT" as const,
      id: r.projectPlanId,
      label: r.name,
      estimatedMinutes: r.estimatedMinutes,
      actualSeconds: r.actualAllTimeSeconds,
      differenceSeconds: r.actualAllTimeSeconds - r.estimatedMinutes * 60,
      differencePercent: pct(r.actualAllTimeSeconds, r.estimatedMinutes * 60),
    })),
    ...[...ticketRows.values()].map((r) => {
      const est = r.estimatedMinutes ?? 0;
      return {
        kind: "TICKET" as const,
        id: r.ticketId,
        label: r.label,
        estimatedMinutes: est,
        actualSeconds: r.actualAllTimeSeconds,
        differenceSeconds: r.actualAllTimeSeconds - est * 60,
        differencePercent: pct(r.actualAllTimeSeconds, est * 60),
      };
    }),
  ];

  const bySeconds = <
    T extends { totalSeconds?: number; actualSeconds?: number },
  >(
    a: T,
    b: T,
  ) =>
    (b.totalSeconds ?? b.actualSeconds ?? 0) -
    (a.totalSeconds ?? a.actualSeconds ?? 0);

  return {
    periodStartDate: startDate,
    periodEndDate: endDate,
    timezone,
    canSeeCost: scope.canSeeCost,
    hours,
    finance,
    byUser: [...byUserMap.values()].sort(bySeconds),
    byProject: [...projectRows.values()].sort(bySeconds),
    byTicket: [...ticketRows.values()].sort(bySeconds),
    byClient: [...clientRows.values()].sort(
      (a, b) => b.billableAmountCents - a.billableAmountCents,
    ),
    estimateVsActual,
    excludedItems: groupExcludedItems(timeItems, clientName),
  };
}

export interface HourlyDashboardCards {
  periodStartDate: string;
  periodEndDate: string;
  totalSeconds: number;
  billableSeconds: number;
  nonBillableSeconds: number;
  /** Horas que não entram em cobrança (sem classificação, sem taxa…). */
  excludedSeconds: number;
  /**
   * Sessões em chamado faturável ainda aberto (`TICKET_NOT_CLOSED`) — projetado
   * para metas de horas; nunca entra no realizado.
   */
  awaitingCloseSeconds: number;
  toBillAmountCents: number;
  /** Horas do mês já em fechamento RASCUNHO (fora de "sem fechamento"). */
  draftAmountCents: number;
  finalizedAmountCents: number;
  billedAmountCents: number;
  draftRuns: number;
  /** Finalizados ainda sem cobrança gerada. */
  finalizedAwaitingInvoice: number;
}

/** Cards do mês local corrente, de todos os clientes do espaço. */
export async function getHourlyDashboardCards(
  scope: HourlyBillingScope,
  now: Date = new Date(),
): Promise<HourlyDashboardCards> {
  const { timezone } = await getBusinessHours();
  const period = currentMonthPeriod(now, timezone);
  const filters: CollectFilters = {
    tenantId: scope.tenantId,
    space: scope.space,
    periodStart: period.periodStart,
    periodEnd: period.periodEnd,
  };
  const [timeItems, feeItems, lines, draftRuns, finalizedAwaitingInvoice] =
    await Promise.all([
      collectTimeItems(prisma, filters),
      collectFeeItems(prisma, filters),
      loadActiveLines(scope, filters),
      prisma.billingRun.count({
        where: {
          tenantId: scope.tenantId,
          space: scope.space,
          status: "DRAFT",
        },
      }),
      prisma.billingRun.count({
        where: {
          tenantId: scope.tenantId,
          space: scope.space,
          status: "FINALIZED",
        },
      }),
    ]);
  const { hours, finance } = aggregateHours({
    canSeeCost: false,
    timeItems,
    feeItems,
    lines,
  });
  return {
    periodStartDate: period.periodStartDate,
    periodEndDate: period.periodEndDate,
    totalSeconds: hours.totalSeconds,
    billableSeconds: hours.billableSeconds,
    nonBillableSeconds: hours.nonBillableSeconds,
    excludedSeconds: hours.excludedSeconds,
    awaitingCloseSeconds: hours.excluded
      .filter((e) => e.reason === "TICKET_NOT_CLOSED")
      .reduce((acc, e) => acc + e.seconds, 0),
    toBillAmountCents: finance.toBillAmountCents,
    draftAmountCents: finance.draftAmountCents,
    finalizedAmountCents: finance.finalizedAmountCents,
    billedAmountCents: finance.billedAmountCents,
    draftRuns,
    finalizedAwaitingInvoice,
  };
}
