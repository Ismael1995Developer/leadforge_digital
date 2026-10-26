/**
 * Relatórios do Help Desk (Tickets, 2E): visão geral, SLA, horas/financeiro,
 * encerramentos, avaliações, por Cliente e por responsável.
 *
 * Reaproveita, sem refazer:
 *  - escopo e SLA de triagem de `tickets-report.ts` (`ticketScope`, `loadSla`);
 *  - prazos JÁ calculados pelo calendário da empresa (`slaStartDueAt`,
 *    `reopenSlaDueAt`) e `businessMinutesBetween` só para exibição;
 *  - horas e valores do fechamento por horas (`getHourlyReport` com
 *    `source: "TICKETS"`) — mesma coleta, mesmo snapshot, nenhum 2º cálculo.
 *
 * Períodos (cada número diz qual data usa):
 *  - chamados e SLA de início: abertos no período (`createdAt`);
 *  - horas: apontamentos HUMANOS iniciados no período;
 *  - encerramentos/contestações/avaliações: o fato aconteceu no período.
 *
 * Escopo: tenant dos Tickets (constante) + espaço ativo; toda consulta leva
 * os dois. Valores só com Financeiro/read; custo e margem só com sensível.
 */

import { Prisma } from "@prisma/client";
import { prisma } from "@backend/lib/prisma";
import { ForbiddenError } from "@backend/lib/api";
import {
  getHourlyReport,
  type HourlyReport,
} from "@backend/lib/faturamento-horas/reports";
import type {
  ExclusionReason,
  HourlyBillingScope,
} from "@backend/lib/faturamento-horas/types";
import { getTicketCalendar } from "@backend/lib/tickets/calendar-repository";
import { businessMinutesBetween } from "@backend/lib/tickets/business-calendar";
import { displayProtocol } from "@backend/lib/tickets/protocol";
import type { ReportContext, ReportFilters } from "./context";
import { reportPeriodBounds } from "./period";
import { sqlAnd, sqlTs } from "./sql";
import { TICKET_ENDED_STATUSES } from "./indicators";
import { loadSla, ticketScope } from "./tickets-report";
import type { TicketsSlaDTO } from "./types";
import type { HelpdeskSection } from "./validation";
import {
  avgAndMedian,
  isOutsideSla,
  reopenSlaOutcome,
  startSlaOutcome,
  summarizeClosures,
  summarizeRatings,
  summarizeSla,
  type ClosureSummary,
  type RatingSummary,
  type ReopenSlaOutcome,
  type SlaOutcome,
  type SlaSummary,
} from "./helpdesk-metrics";

/** Listas detalhadas (contestações, comentários, estouros): só as últimas. */
const LIST_LIMIT = 50;
/** Teto de linhas por Cliente/responsável. */
const ROW_LIMIT = 200;
/** Teto de chamados lidos para medir SLA de início num período. */
const SLA_TICKET_LIMIT = 5000;

export interface HelpdeskAccess {
  /** `null` = sem Financeiro/read: nenhum valor é carregado. */
  finance: HourlyBillingScope | null;
}

// ------------------------------------------------------------ filtros

interface TicketAttrs {
  where: Prisma.TicketWhereInput;
  /** Mesmo filtro em SQL, com o alias `t` para "Ticket". */
  sql: Prisma.Sql;
}

/** Ids das Tasks principais do responsável — mesma regra de `ticketScope`. */
async function assigneeTaskIds(
  ctx: ReportContext,
  userId: string | undefined,
): Promise<string[] | undefined> {
  if (!userId) return undefined;
  const tasks = await prisma.task.findMany({
    where: {
      tenantId: ctx.tenantId,
      space: ctx.space.id,
      assigneeId: userId,
      ticketId: { not: null },
      deletedAt: null,
    },
    select: { id: true },
  });
  return tasks.map((t) => t.id);
}

/** Atributos do chamado SEM data — para fatos datados de outra tabela. */
async function ticketAttrs(
  ctx: ReportContext,
  f: ReportFilters,
  opts: { byAssignee: boolean },
): Promise<TicketAttrs> {
  const taskIds = opts.byAssignee
    ? await assigneeTaskIds(ctx, f.userId)
    : undefined;
  const where: Prisma.TicketWhereInput = {
    tenantId: ctx.tenantId,
    space: ctx.space.id,
    deletedAt: null,
    ...(f.projectPlanId ? { projectPlanId: f.projectPlanId } : {}),
    ...(f.clientId ? { clientId: f.clientId } : {}),
    ...(taskIds ? { taskId: { in: taskIds } } : {}),
  };
  const parts: Prisma.Sql[] = [
    Prisma.sql`t."tenantId" = ${ctx.tenantId}`,
    Prisma.sql`t."space" = ${ctx.space.id}`,
    Prisma.sql`t."deletedAt" IS NULL`,
  ];
  if (f.projectPlanId)
    parts.push(Prisma.sql`t."projectPlanId" = ${f.projectPlanId}`);
  if (f.clientId) parts.push(Prisma.sql`t."clientId" = ${f.clientId}`);
  if (taskIds) {
    parts.push(
      taskIds.length
        ? Prisma.sql`t."taskId" IN (${Prisma.join(taskIds)})`
        : Prisma.sql`FALSE`,
    );
  }
  return { where, sql: sqlAnd(parts) };
}

function periodOf(f: ReportFilters) {
  return reportPeriodBounds(f.from, f.to);
}

// --------------------------------------------------- blocos reutilizados

interface StartSlaRow {
  ticketId: string;
  clientId: string | null;
  protocol: string;
  subject: string;
  dueAt: Date | null;
  startedAt: Date | null;
  outcome: SlaOutcome;
}

/** SLA de início dos chamados abertos no período (uma ida por tabela). */
async function loadStartSla(
  ctx: ReportContext,
  f: ReportFilters,
): Promise<StartSlaRow[]> {
  const scope = await ticketScope(ctx, f);
  const tickets = await prisma.ticket.findMany({
    where: scope.where,
    orderBy: { createdAt: "desc" },
    take: SLA_TICKET_LIMIT,
    select: {
      id: true,
      code: true,
      protocol: true,
      subject: true,
      clientId: true,
      status: true,
      taskId: true,
      slaStartDueAt: true,
    },
  });
  const taskIds = tickets
    .map((t) => t.taskId)
    .filter((id): id is string => Boolean(id));
  const tasks = taskIds.length
    ? await prisma.task.findMany({
        where: {
          id: { in: taskIds },
          tenantId: ctx.tenantId,
          space: ctx.space.id,
        },
        select: { id: true, startedAt: true },
      })
    : [];
  const startedAt = new Map(tasks.map((t) => [t.id, t.startedAt]));
  return tickets.map((t) => {
    const started = t.taskId ? (startedAt.get(t.taskId) ?? null) : null;
    return {
      ticketId: t.id,
      clientId: t.clientId,
      protocol: displayProtocol(t),
      subject: t.subject ?? "",
      dueAt: t.slaStartDueAt,
      startedAt: started,
      outcome: startSlaOutcome(
        {
          slaStartDueAt: t.slaStartDueAt,
          startedAt: started,
          ended: TICKET_ENDED_STATUSES.includes(t.status),
        },
        ctx.now,
      ),
    };
  });
}

/** Segundos HUMANOS em Tasks de chamado, agrupados pela chave pedida. */
async function humanSecondsBy(
  ctx: ReportContext,
  f: ReportFilters,
  groupBy: "none" | "client" | "performer",
): Promise<Array<{ key: string | null; seconds: number }>> {
  const { gte, lt } = periodOf(f);
  const attrs = await ticketAttrs(ctx, f, { byAssignee: false });
  const keyCol =
    groupBy === "client"
      ? Prisma.sql`t."clientId"`
      : groupBy === "performer"
        ? Prisma.sql`e."performedById"`
        : Prisma.sql`NULL::text`;
  const rows = await prisma.$queryRaw<
    Array<{ key: string | null; seconds: number }>
  >(Prisma.sql`
    SELECT ${keyCol} AS key, COALESCE(sum(e."seconds"), 0)::int AS seconds
    FROM "TaskTimeEntry" e
    JOIN "Task" k ON k."id" = e."taskId"
    JOIN "Ticket" t ON t."id" = k."ticketId"
    WHERE e."tenantId" = ${ctx.tenantId}
      AND e."space" = ${ctx.space.id}
      AND k."tenantId" = ${ctx.tenantId}
      AND k."space" = ${ctx.space.id}
      AND e."executor" = 'HUMAN'
      AND e."startedAt" >= ${sqlTs(gte)}
      AND e."startedAt" < ${sqlTs(lt)}
      ${f.userId ? Prisma.sql`AND e."performedById" = ${f.userId}` : Prisma.empty}
      AND ${attrs.sql}
    GROUP BY 1
  `);
  return rows.map((r) => ({ key: r.key, seconds: Number(r.seconds) }));
}

async function hourlyForTickets(
  access: HelpdeskAccess,
  f: ReportFilters,
): Promise<HourlyReport | null> {
  if (!access.finance) return null;
  return getHourlyReport(access.finance, {
    startDate: f.from,
    endDate: f.to,
    clientId: f.clientId,
    projectPlanId: f.projectPlanId,
    userId: f.userId,
    source: "TICKETS",
  });
}

// ------------------------------------------------------------ seções

export interface HelpdeskFinanceCards {
  billableSeconds: number;
  nonBillableSeconds: number;
  /**
   * Hora de chamado que o fechamento NÃO cobra nem conta como não faturável
   * (sem cliente vinculado, triagem sem decisão, sem valor/hora…) — com o
   * motivo. Sem isto ela sumia calada: entrava em "Horas trabalhadas" e em
   * nenhum dos dois cards ao lado.
   */
  excludedSeconds: number;
  excluded: Array<{ reason: ExclusionReason; seconds: number; count: number }>;
  toBillAmountCents: number;
  finalizedAmountCents: number;
  billedAmountCents: number;
  /** `null` sem permissão sensível (owner/Master). */
  laborCostCents: number | null;
  marginCents: number | null;
}

export interface HelpdeskOverviewDTO {
  tickets: {
    created: number;
    open: number;
    inProgress: number;
    resolved: number;
    closed: number;
    cancelled: number;
  };
  outsideSla: number;
  humanSeconds: number;
  ratings: { count: number; average: number | null };
  finance: HelpdeskFinanceCards | null;
}

function financeCards(r: HourlyReport): HelpdeskFinanceCards {
  return {
    billableSeconds: r.hours.billableSeconds,
    nonBillableSeconds: r.hours.nonBillableSeconds,
    excludedSeconds: r.hours.excludedSeconds,
    excluded: r.hours.excluded,
    toBillAmountCents: r.finance.toBillAmountCents,
    finalizedAmountCents: r.finance.finalizedAmountCents,
    billedAmountCents: r.finance.billedAmountCents,
    laborCostCents: r.canSeeCost ? r.finance.laborCostCents : null,
    marginCents: r.canSeeCost ? r.finance.marginCents : null,
  };
}

export async function getHelpdeskOverview(
  ctx: ReportContext,
  f: ReportFilters,
  access: HelpdeskAccess,
): Promise<HelpdeskOverviewDTO> {
  const scope = await ticketScope(ctx, f);
  const { gte, lt } = periodOf(f);
  const attrs = await ticketAttrs(ctx, f, { byAssignee: true });
  const [groups, startSla, hours, ratings, hourly] = await Promise.all([
    prisma.ticket.groupBy({
      by: ["status"],
      where: scope.where,
      _count: { _all: true },
    }),
    loadStartSla(ctx, f),
    humanSecondsBy(ctx, f, "none"),
    prisma.ticketClosureCycle.findMany({
      where: {
        tenantId: ctx.tenantId,
        space: ctx.space.id,
        feedbackAt: { gte, lt },
        feedbackRating: { not: null },
        ticket: attrs.where,
      },
      select: { feedbackRating: true },
    }),
    hourlyForTickets(access, f),
  ]);
  const tickets = {
    created: 0,
    open: 0,
    inProgress: 0,
    resolved: 0,
    closed: 0,
    cancelled: 0,
  };
  for (const g of groups) {
    const n = g._count._all;
    tickets.created += n;
    if (g.status === "OPEN") tickets.open += n;
    else if (
      g.status === "IN_QUEUE" ||
      g.status === "IN_PROGRESS" ||
      g.status === "WAITING"
    )
      tickets.inProgress += n;
    else if (g.status === "RESOLVED") tickets.resolved += n;
    else if (g.status === "CLOSED") tickets.closed += n;
    else if (g.status === "CANCELLED") tickets.cancelled += n;
  }
  const r = summarizeRatings(ratings.map((x) => x.feedbackRating));
  return {
    tickets,
    outsideSla: startSla.filter((s) => isOutsideSla(s.outcome)).length,
    humanSeconds: hours[0]?.seconds ?? 0,
    ratings: { count: r.count, average: r.average },
    finance: hourly ? financeCards(hourly) : null,
  };
}

export interface SlaBreachRow {
  ticketId: string;
  protocol: string;
  subject: string;
  kind: "START" | "REOPEN";
  dueAt: string;
  actualAt: string | null;
  outcome: ReopenSlaOutcome;
}

export interface HelpdeskSlaDTO {
  triage: TicketsSlaDTO;
  start: SlaSummary;
  reopen: SlaSummary;
  timeToReport: {
    measured: number;
    withoutReport: number;
    averageBusinessMinutes: number | null;
    medianBusinessMinutes: number | null;
  };
  breaches: SlaBreachRow[];
}

export async function getHelpdeskSla(
  ctx: ReportContext,
  f: ReportFilters,
): Promise<HelpdeskSlaDTO> {
  const scope = await ticketScope(ctx, f);
  const { gte, lt } = periodOf(f);
  const attrs = await ticketAttrs(ctx, f, { byAssignee: true });

  const [triage, startRows, firstCycles, queueTickets, contested, calendar] =
    await Promise.all([
      loadSla(scope, ctx.now),
      loadStartSla(ctx, f),
      prisma.ticketClosureCycle.findMany({
        where: {
          tenantId: ctx.tenantId,
          space: ctx.space.id,
          cycle: 1,
          ticket: scope.where,
        },
        select: { ticketId: true, requestedAt: true },
      }),
      prisma.ticket.findMany({
        where: { ...scope.where, queueEnteredAt: { not: null } },
        take: SLA_TICKET_LIMIT,
        select: { id: true, queueEnteredAt: true },
      }),
      prisma.ticketClosureCycle.findMany({
        where: {
          tenantId: ctx.tenantId,
          space: ctx.space.id,
          contestReason: { not: null },
          respondedAt: { gte, lt },
          ticket: attrs.where,
        },
        orderBy: { respondedAt: "desc" },
        select: {
          ticketId: true,
          cycle: true,
          reopenSlaDueAt: true,
          managerDecision: true,
          ticket: { select: { code: true, protocol: true, subject: true } },
        },
      }),
      getTicketCalendar(),
    ]);

  // Novo parecer = o pedido de confirmação do ciclo SEGUINTE.
  const contestedTicketIds = [...new Set(contested.map((c) => c.ticketId))];
  const laterCycles = contestedTicketIds.length
    ? await prisma.ticketClosureCycle.findMany({
        where: {
          tenantId: ctx.tenantId,
          space: ctx.space.id,
          ticketId: { in: contestedTicketIds },
        },
        select: { ticketId: true, cycle: true, requestedAt: true },
      })
    : [];
  const requestedAtOf = new Map(
    laterCycles.map((c) => [`${c.ticketId}:${c.cycle}`, c.requestedAt]),
  );
  const reopenRows = contested.map((c) => {
    const next = requestedAtOf.get(`${c.ticketId}:${c.cycle + 1}`) ?? null;
    return { c, next, outcome: reopenSlaOutcome(c, next, ctx.now) };
  });

  const firstRequested = new Map(
    firstCycles.map((c) => [c.ticketId, c.requestedAt]),
  );
  const minutes: number[] = [];
  let withoutReport = 0;
  for (const t of queueTickets) {
    const req = firstRequested.get(t.id);
    if (!req || !t.queueEnteredAt) {
      withoutReport += 1;
      continue;
    }
    minutes.push(
      Math.max(
        0,
        businessMinutesBetween(
          t.queueEnteredAt,
          req,
          calendar.window,
          calendar.exceptions,
        ),
      ),
    );
  }
  const ttr = avgAndMedian(minutes);

  const breaches: SlaBreachRow[] = [
    ...startRows
      .filter((s) => isOutsideSla(s.outcome) && s.dueAt)
      .map((s) => ({
        ticketId: s.ticketId,
        protocol: s.protocol,
        subject: s.subject,
        kind: "START" as const,
        dueAt: (s.dueAt as Date).toISOString(),
        actualAt: s.startedAt?.toISOString() ?? null,
        outcome: s.outcome,
      })),
    ...reopenRows
      .filter((r) => isOutsideSla(r.outcome) && r.c.reopenSlaDueAt)
      .map((r) => ({
        ticketId: r.c.ticketId,
        protocol: displayProtocol(r.c.ticket),
        subject: r.c.ticket.subject ?? "",
        kind: "REOPEN" as const,
        dueAt: (r.c.reopenSlaDueAt as Date).toISOString(),
        actualAt: r.next?.toISOString() ?? null,
        outcome: r.outcome,
      })),
  ]
    .sort((a, b) => b.dueAt.localeCompare(a.dueAt))
    .slice(0, LIST_LIMIT);

  return {
    triage,
    start: summarizeSla(startRows.map((s) => s.outcome)),
    reopen: summarizeSla(reopenRows.map((r) => r.outcome)),
    timeToReport: {
      measured: minutes.length,
      withoutReport,
      averageBusinessMinutes: ttr.average,
      medianBusinessMinutes: ttr.median,
    },
    breaches,
  };
}

export interface HelpdeskFinanceDTO {
  cards: HelpdeskFinanceCards;
  canSeeCost: boolean;
  tickets: Array<{
    ticketId: string;
    label: string;
    clientName: string | null;
    billingKind: string;
    actualSeconds: number;
    billableSeconds: number;
    hourlyRateCents: number | null;
    amountCents: number;
  }>;
  clients: Array<{
    clientId: string;
    name: string;
    ticketSeconds: number;
    nonBillableSeconds: number;
    toBillAmountCents: number;
    finalizedAmountCents: number;
    billedAmountCents: number;
  }>;
}

export async function getHelpdeskFinance(
  f: ReportFilters,
  finance: HourlyBillingScope,
): Promise<HelpdeskFinanceDTO> {
  const r = (await hourlyForTickets({ finance }, f)) as HourlyReport;
  return {
    cards: financeCards(r),
    canSeeCost: r.canSeeCost,
    tickets: r.byTicket.slice(0, ROW_LIMIT).map((t) => ({
      ticketId: t.ticketId,
      label: t.label,
      clientName: t.clientName,
      billingKind: t.billingKind,
      actualSeconds: t.actualSeconds,
      billableSeconds: t.billableSeconds,
      hourlyRateCents: t.hourlyRateCents,
      amountCents: t.amountCents,
    })),
    clients: r.byClient.slice(0, ROW_LIMIT).map((c) => ({
      clientId: c.clientId,
      name: c.name,
      ticketSeconds: c.ticketSeconds,
      nonBillableSeconds: c.nonBillableSeconds,
      toBillAmountCents: c.toBillAmountCents,
      finalizedAmountCents: c.finalizedAmountCents,
      billedAmountCents: c.billedAmountCents,
    })),
  };
}

export interface ContestationRow {
  ticketId: string;
  protocol: string;
  subject: string;
  cycle: number;
  respondedAt: string;
  /** Texto livre do solicitante, como foi escrito (a tela escapa). */
  reason: string;
  managerDecision: string | null;
}

export interface HelpdeskClosuresDTO {
  summary: ClosureSummary;
  contestations: ContestationRow[];
}

export async function getHelpdeskClosures(
  ctx: ReportContext,
  f: ReportFilters,
): Promise<HelpdeskClosuresDTO> {
  const { gte, lt } = periodOf(f);
  const attrs = await ticketAttrs(ctx, f, { byAssignee: true });
  const base = {
    tenantId: ctx.tenantId,
    space: ctx.space.id,
    ticket: attrs.where,
  };
  const [cycles, contested] = await Promise.all([
    prisma.ticketClosureCycle.findMany({
      where: {
        ...base,
        OR: [
          { closedAt: { gte, lt } },
          { respondedAt: { gte, lt } },
          { managerDecisionAt: { gte, lt } },
        ],
      },
      select: {
        closedAt: true,
        closureReason: true,
        respondedAt: true,
        contestReason: true,
        managerDecision: true,
        managerDecisionAt: true,
      },
    }),
    prisma.ticketClosureCycle.findMany({
      where: {
        ...base,
        contestReason: { not: null },
        respondedAt: { gte, lt },
      },
      orderBy: { respondedAt: "desc" },
      take: LIST_LIMIT,
      select: {
        ticketId: true,
        cycle: true,
        respondedAt: true,
        contestReason: true,
        managerDecision: true,
        ticket: { select: { code: true, protocol: true, subject: true } },
      },
    }),
  ]);
  return {
    summary: summarizeClosures(cycles, { gte, lt }),
    contestations: contested.map((c) => ({
      ticketId: c.ticketId,
      protocol: displayProtocol(c.ticket),
      subject: c.ticket.subject ?? "",
      cycle: c.cycle,
      respondedAt: (c.respondedAt as Date).toISOString(),
      reason: c.contestReason ?? "",
      managerDecision: c.managerDecision,
    })),
  };
}

export interface HelpdeskRatingsDTO {
  summary: RatingSummary;
  /** Encerrados no período sem avaliação — contados, nunca como nota. */
  withoutRating: number;
  comments: Array<{
    ticketId: string;
    protocol: string;
    rating: number;
    comment: string;
    at: string;
  }>;
}

export async function getHelpdeskRatings(
  ctx: ReportContext,
  f: ReportFilters,
): Promise<HelpdeskRatingsDTO> {
  const { gte, lt } = periodOf(f);
  const attrs = await ticketAttrs(ctx, f, { byAssignee: true });
  const base = {
    tenantId: ctx.tenantId,
    space: ctx.space.id,
    ticket: attrs.where,
  };
  const [rated, withoutRating, comments] = await Promise.all([
    prisma.ticketClosureCycle.findMany({
      where: {
        ...base,
        feedbackAt: { gte, lt },
        feedbackRating: { not: null },
      },
      select: { feedbackRating: true },
    }),
    prisma.ticketClosureCycle.count({
      where: {
        ...base,
        closedAt: { gte, lt },
        closureReason: { not: null },
        feedbackRating: null,
      },
    }),
    prisma.ticketClosureCycle.findMany({
      where: {
        ...base,
        feedbackAt: { gte, lt },
        feedbackRating: { not: null },
        feedbackComment: { not: null },
      },
      orderBy: { feedbackAt: "desc" },
      take: LIST_LIMIT,
      select: {
        ticketId: true,
        feedbackRating: true,
        feedbackComment: true,
        feedbackAt: true,
        ticket: { select: { code: true, protocol: true } },
      },
    }),
  ]);
  return {
    summary: summarizeRatings(rated.map((r) => r.feedbackRating)),
    withoutRating,
    comments: comments
      .filter((c) => (c.feedbackComment ?? "").trim() !== "")
      .map((c) => ({
        ticketId: c.ticketId,
        protocol: displayProtocol(c.ticket),
        rating: c.feedbackRating as number,
        comment: c.feedbackComment as string,
        at: (c.feedbackAt as Date).toISOString(),
      })),
  };
}

export interface HelpdeskClientRow {
  clientId: string | null;
  name: string;
  created: number;
  open: number;
  closed: number;
  outsideSla: number;
  humanSeconds: number;
  ratingCount: number;
  ratingAverage: number | null;
  /** Só com Financeiro/read. */
  toBillAmountCents?: number;
  finalizedAmountCents?: number;
  billedAmountCents?: number;
}

export async function getHelpdeskByClient(
  ctx: ReportContext,
  f: ReportFilters,
  access: HelpdeskAccess,
): Promise<{ rows: HelpdeskClientRow[] }> {
  const scope = await ticketScope(ctx, f);
  const { gte, lt } = periodOf(f);
  const attrs = await ticketAttrs(ctx, f, { byAssignee: true });
  const [groups, startSla, hours, ratings, hourly] = await Promise.all([
    prisma.ticket.groupBy({
      by: ["clientId", "status"],
      where: scope.where,
      _count: { _all: true },
    }),
    loadStartSla(ctx, f),
    humanSecondsBy(ctx, f, "client"),
    prisma.ticketClosureCycle.findMany({
      where: {
        tenantId: ctx.tenantId,
        space: ctx.space.id,
        feedbackAt: { gte, lt },
        feedbackRating: { not: null },
        ticket: attrs.where,
      },
      select: { feedbackRating: true, ticket: { select: { clientId: true } } },
    }),
    hourlyForTickets(access, f),
  ]);

  const rows = new Map<string, HelpdeskClientRow>();
  const keyOf = (id: string | null) => id ?? "";
  const row = (id: string | null): HelpdeskClientRow => {
    const k = keyOf(id);
    let r = rows.get(k);
    if (!r) {
      r = {
        clientId: id,
        name: "",
        created: 0,
        open: 0,
        closed: 0,
        outsideSla: 0,
        humanSeconds: 0,
        ratingCount: 0,
        ratingAverage: null,
        ...(access.finance
          ? {
              toBillAmountCents: 0,
              finalizedAmountCents: 0,
              billedAmountCents: 0,
            }
          : {}),
      };
      rows.set(k, r);
    }
    return r;
  };
  for (const g of groups) {
    const r = row(g.clientId);
    r.created += g._count._all;
    if (g.status === "CLOSED") r.closed += g._count._all;
    else if (!TICKET_ENDED_STATUSES.includes(g.status)) r.open += g._count._all;
  }
  for (const s of startSla)
    if (isOutsideSla(s.outcome)) row(s.clientId).outsideSla += 1;
  for (const h of hours) row(h.key).humanSeconds += h.seconds;
  const ratingsByClient = new Map<string, (number | null)[]>();
  for (const x of ratings) {
    const k = keyOf(x.ticket.clientId);
    row(x.ticket.clientId);
    ratingsByClient.set(k, [
      ...(ratingsByClient.get(k) ?? []),
      x.feedbackRating,
    ]);
  }
  for (const [k, list] of ratingsByClient) {
    const s = summarizeRatings(list);
    const r = rows.get(k);
    if (r) {
      r.ratingCount = s.count;
      r.ratingAverage = s.average;
    }
  }
  if (hourly) {
    for (const c of hourly.byClient) {
      const r = row(c.clientId);
      r.toBillAmountCents = c.toBillAmountCents;
      r.finalizedAmountCents = c.finalizedAmountCents;
      r.billedAmountCents = c.billedAmountCents;
    }
  }

  const ids = [...rows.values()]
    .map((r) => r.clientId)
    .filter((id): id is string => Boolean(id));
  const clients = ids.length
    ? await prisma.client.findMany({
        where: { id: { in: ids }, tenantId: ctx.tenantId, space: ctx.space.id },
        select: { id: true, companyName: true },
      })
    : [];
  const names = new Map(clients.map((c) => [c.id, c.companyName]));
  const out = [...rows.values()]
    // Cliente de outro escopo nunca vira linha (nome ausente = fora do escopo).
    .filter((r) => r.clientId === null || names.has(r.clientId))
    .map((r) => ({
      ...r,
      name: r.clientId
        ? (names.get(r.clientId) as string)
        : "Sem cliente vinculado",
    }))
    .sort((a, b) => a.name.localeCompare(b.name, "pt-BR"))
    .slice(0, ROW_LIMIT);
  return { rows: out };
}

export interface HelpdeskAssigneeRow {
  userId: string | null;
  name: string;
  /** Chamados abertos no período cuja Task principal é dele. */
  assigned: number;
  open: number;
  closed: number;
  /** Tasks de chamado concluídas no período. */
  tasksCompleted: number;
  /** Horas HUMANAS apontadas por ele em chamados. */
  humanSeconds: number;
}

export type HelpdeskSectionData =
  | { secao: "geral"; data: HelpdeskOverviewDTO }
  | { secao: "sla"; data: HelpdeskSlaDTO }
  | { secao: "financeiro"; data: HelpdeskFinanceDTO }
  | { secao: "encerramentos"; data: HelpdeskClosuresDTO }
  | { secao: "avaliacoes"; data: HelpdeskRatingsDTO }
  | { secao: "clientes"; data: { rows: HelpdeskClientRow[] } }
  | { secao: "responsaveis"; data: { rows: HelpdeskAssigneeRow[] } };

/**
 * Uma seção por chamada — a aba só consulta o que mostra. "financeiro"
 * exige `access.finance` (o guard da rota já recusou quem não tem).
 */
export async function loadHelpdeskSection(
  secao: HelpdeskSection,
  ctx: ReportContext,
  f: ReportFilters,
  access: HelpdeskAccess,
): Promise<HelpdeskSectionData> {
  switch (secao) {
    case "geral":
      return { secao, data: await getHelpdeskOverview(ctx, f, access) };
    case "sla":
      return { secao, data: await getHelpdeskSla(ctx, f) };
    case "financeiro":
      if (!access.finance)
        throw new ForbiddenError(
          "Você não tem acesso ao Financeiro deste espaço.",
        );
      return { secao, data: await getHelpdeskFinance(f, access.finance) };
    case "encerramentos":
      return { secao, data: await getHelpdeskClosures(ctx, f) };
    case "avaliacoes":
      return { secao, data: await getHelpdeskRatings(ctx, f) };
    case "clientes":
      return { secao, data: await getHelpdeskByClient(ctx, f, access) };
    case "responsaveis":
      return { secao, data: await getHelpdeskByAssignee(ctx, f) };
  }
}

/** Produtividade por responsável — ordem alfabética, sem ranking. */
export async function getHelpdeskByAssignee(
  ctx: ReportContext,
  f: ReportFilters,
): Promise<{ rows: HelpdeskAssigneeRow[] }> {
  const scope = await ticketScope(ctx, f);
  const { gte, lt } = periodOf(f);
  const attrs = await ticketAttrs(ctx, f, { byAssignee: false });
  const [tickets, hours, completed] = await Promise.all([
    prisma.ticket.findMany({
      where: scope.where,
      take: SLA_TICKET_LIMIT,
      select: { status: true, taskId: true },
    }),
    humanSecondsBy(ctx, f, "performer"),
    prisma.$queryRaw<Array<{ key: string | null; n: number }>>(Prisma.sql`
      SELECT k."assigneeId" AS key, count(*)::int AS n
      FROM "Task" k
      JOIN "Ticket" t ON t."id" = k."ticketId"
      WHERE k."tenantId" = ${ctx.tenantId}
        AND k."space" = ${ctx.space.id}
        AND k."deletedAt" IS NULL
        AND k."completedAt" >= ${sqlTs(gte)}
        AND k."completedAt" < ${sqlTs(lt)}
        ${f.userId ? Prisma.sql`AND k."assigneeId" = ${f.userId}` : Prisma.empty}
        AND ${attrs.sql}
      GROUP BY 1
    `),
  ]);
  const taskIds = tickets
    .map((t) => t.taskId)
    .filter((id): id is string => Boolean(id));
  const tasks = taskIds.length
    ? await prisma.task.findMany({
        where: {
          id: { in: taskIds },
          tenantId: ctx.tenantId,
          space: ctx.space.id,
        },
        select: { id: true, assigneeId: true },
      })
    : [];
  const assigneeOf = new Map(tasks.map((t) => [t.id, t.assigneeId]));

  const rows = new Map<string, HelpdeskAssigneeRow>();
  const row = (id: string | null): HelpdeskAssigneeRow => {
    const k = id ?? "";
    let r = rows.get(k);
    if (!r) {
      r = {
        userId: id,
        name: "",
        assigned: 0,
        open: 0,
        closed: 0,
        tasksCompleted: 0,
        humanSeconds: 0,
      };
      rows.set(k, r);
    }
    return r;
  };
  for (const t of tickets) {
    const r = row(t.taskId ? (assigneeOf.get(t.taskId) ?? null) : null);
    r.assigned += 1;
    if (t.status === "CLOSED") r.closed += 1;
    else if (!TICKET_ENDED_STATUSES.includes(t.status)) r.open += 1;
  }
  for (const h of hours) row(h.key).humanSeconds += h.seconds;
  for (const c of completed) row(c.key).tasksCompleted += Number(c.n);

  const ids = [...rows.values()]
    .map((r) => r.userId)
    .filter((id): id is string => Boolean(id));
  const users = ids.length
    ? await prisma.user.findMany({
        where: { id: { in: ids } },
        select: { id: true, name: true },
      })
    : [];
  const names = new Map(users.map((u) => [u.id, u.name]));
  return {
    rows: [...rows.values()]
      .map((r) => ({
        ...r,
        name: r.userId
          ? (names.get(r.userId) ?? "Usuário removido")
          : "Sem responsável",
      }))
      .sort((a, b) => a.name.localeCompare(b.name, "pt-BR"))
      .slice(0, ROW_LIMIT),
  };
}
