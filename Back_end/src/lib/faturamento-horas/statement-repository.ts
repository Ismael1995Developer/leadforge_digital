/**
 * Leitura do relatório do Client e da visão de gestão de um fechamento.
 *
 * Sempre a partir de `getBillingRun` (escopo tenant + espaço já aplicado) e
 * das linhas congeladas; nomes de projeto/chamado/tarefa são carregados em
 * lote, filtrados pelo mesmo tenant e espaço. Nada aqui grava.
 */

import { Prisma } from "@prisma/client";
import { prisma } from "@backend/lib/prisma";
import { findInternalTermLeaks } from "./internal-terms";
import { BadRequestError } from "@backend/lib/api-errors";
import { isRateActiveAt } from "@backend/lib/jornada/finance/repository";
import { valuateEntry } from "@backend/lib/jornada/finance/valuation";
import { getSpace } from "@backend/lib/spaces/config";
import { getBillingRun } from "./repository";
import {
  buildClientStatement,
  renderClientStatementHtml,
  type ClientStatement,
  type StatementMode,
} from "./statement";
import {
  summarizeRunFinance,
  type RunFinanceDTO,
  type RunFinanceLineInput,
} from "./run-finance";
import type { BillingRunDetailDTO, HourlyBillingScope } from "./types";

export interface ClientStatementResult {
  run: BillingRunDetailDTO;
  statement: ClientStatement;
  html: string;
  /** Categorias de termo interno achadas em texto livre (nunca o texto). */
  internalTermHits: string[];
}

export async function loadClientStatement(
  scope: HourlyBillingScope,
  id: string,
  mode: StatementMode,
): Promise<ClientStatementResult> {
  const run = await getBillingRun(scope, id);
  if (run.status === "CANCELLED") {
    throw new BadRequestError("Fechamento cancelado não tem relatório.");
  }
  const lines = run.lines.filter((l) => !l.released);
  const ids = (pick: (l: (typeof lines)[number]) => string | null) =>
    [...new Set(lines.map(pick).filter(Boolean))] as string[];
  const where = { tenantId: scope.tenantId, space: scope.space };
  const projectIds = ids((l) => l.projectPlanId);
  const ticketIds = ids((l) => l.ticketId);
  const taskIds = mode === "DETALHADO" ? ids((l) => l.taskId) : [];

  const [plans, tickets, tasks] = await Promise.all([
    projectIds.length
      ? prisma.projectPlan.findMany({
          where: { ...where, id: { in: projectIds } },
          select: { id: true, name: true },
        })
      : [],
    ticketIds.length
      ? prisma.ticket.findMany({
          where: { ...where, id: { in: ticketIds } },
          select: { id: true, protocol: true, code: true, subject: true },
        })
      : [],
    taskIds.length
      ? prisma.task.findMany({
          where: { ...where, id: { in: taskIds } },
          select: { id: true, title: true },
        })
      : [],
  ]);

  const statement = buildClientStatement({
    run,
    clientName: run.clientName,
    lines,
    projectNames: new Map(plans.map((p) => [p.id, p.name])),
    tickets: new Map(
      tickets.map((t) => [
        t.id,
        { protocol: t.protocol ?? t.code, subject: t.subject || null },
      ]),
    ),
    taskTitles: new Map(tasks.map((t) => [t.id, t.title])),
    mode,
  });
  const html = renderClientStatementHtml(statement, {
    brandName: getSpace(scope.space).name,
    greetingName: run.clientName,
  });

  // Texto livre que vai ao cliente: nada de IA/agente/executor. Nomes a
  // evitar = quem executou as linhas + agentes de IA do tenant.
  const agents = await prisma.user.findMany({
    where: {
      kind: "AI",
      tenantMemberships: { some: { tenantId: scope.tenantId } },
    },
    select: { name: true },
  });
  const internalTermHits = findInternalTermLeaks(
    [
      ...plans.map((p) => p.name),
      ...tickets.flatMap((t) => [t.subject ?? "", t.protocol ?? ""]),
      ...tasks.map((t) => t.title),
    ],
    [...agents.map((a) => a.name), ...lines.map((l) => l.performerName ?? "")],
  );
  return { run, statement, html, internalTermHits };
}

/** Custo de cada linha de tempo pela mesma apuração da Jornada. */
async function laborCostByEntry(
  scope: HourlyBillingScope,
  entryIds: string[],
): Promise<Map<string, number | null>> {
  if (!entryIds.length) return new Map();
  const entries = await prisma.taskTimeEntry.findMany({
    where: {
      tenantId: scope.tenantId,
      space: scope.space,
      id: { in: entryIds },
    },
    select: {
      id: true,
      seconds: true,
      regularSeconds: true,
      overtimeSeconds: true,
      startedAt: true,
      performedById: true,
    },
  });
  const performers = [
    ...new Set(entries.map((e) => e.performedById).filter(Boolean)),
  ] as string[];
  const rates = performers.length
    ? await prisma.laborCostRate.findMany({
        where: {
          tenantId: scope.tenantId,
          space: scope.space,
          userId: { in: performers },
        },
        orderBy: { effectiveFrom: "desc" },
      })
    : [];
  const out = new Map<string, number | null>();
  for (const e of entries) {
    const rate = e.performedById
      ? rates.find(
          (r) => r.userId === e.performedById && isRateActiveAt(r, e.startedAt),
        )
      : undefined;
    out.set(
      e.id,
      rate
        ? valuateEntry({
            seconds: e.seconds,
            regularSeconds: e.regularSeconds,
            overtimeSeconds: e.overtimeSeconds,
            laborRateCents: rate.costCentsPerHour,
            overtimeMultiplierBasisPoints: rate.overtimeMultiplierBasisPoints,
            billableRateCents: null,
          }).laborCostCents
        : null,
    );
  }
  return out;
}

const toCents = (amount: Prisma.Decimal) =>
  amount.mul(100).toDecimalPlaces(0).toNumber();

export async function loadBillingRunFinance(
  scope: HourlyBillingScope,
  run: BillingRunDetailDTO,
): Promise<RunFinanceDTO> {
  const lines =
    run.status === "CANCELLED" ? [] : run.lines.filter((l) => !l.released);
  const invoiceRow = await prisma.invoice.findFirst({
    where: {
      billingRunId: run.id,
      tenantId: scope.tenantId,
      space: scope.space,
      deletedAt: null,
    },
    select: {
      id: true,
      status: true,
      amount: true,
      dueDate: true,
      paidAt: true,
    },
  });
  const costs = scope.canSeeCost
    ? await laborCostByEntry(
        scope,
        lines
          .filter(
            (l) =>
              l.sourceType === "PROJECT_TIME" || l.sourceType === "TICKET_TIME",
          )
          .map((l) => l.sourceId),
      )
    : new Map<string, number | null>();
  const financeLines: RunFinanceLineInput[] = lines.map((l) => ({
    sourceType: l.sourceType,
    billable: l.billable,
    amountCents: l.amountCents,
    workedSeconds: l.workedSeconds,
    laborCostCents: costs.get(l.sourceId) ?? null,
  }));
  return summarizeRunFinance({
    status: run.status,
    totalAmountCents: run.totalAmountCents,
    lines: financeLines,
    canSeeCost: scope.canSeeCost,
    invoice: invoiceRow
      ? {
          id: invoiceRow.id,
          status: invoiceRow.status,
          amountCents: toCents(invoiceRow.amount),
          dueDate: invoiceRow.dueDate.toISOString(),
          paidAt: invoiceRow.paidAt?.toISOString() ?? null,
        }
      : null,
  });
}
