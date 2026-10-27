/**
 * Adaptadores oficiais de REALIZADO das metas (GOALS.3 — `docs/metas.md`).
 *
 * Um por métrica, todos com o mesmo contrato: tenant, espaço, janela
 * `[from, to)` em instantes (montada por `./periods.ts` no fuso da empresa) →
 * realizado na unidade-base da meta. Cada um LÊ a fonte aprovada; nenhum
 * recalcula preço, competência ou regra de envio por conta própria. Consultas
 * só pelo Prisma com campos fixos: nenhuma string da requisição vira query.
 */

import type { InvoiceLineType, Prisma } from "@prisma/client";
import { prisma } from "@backend/lib/prisma";
import { countProposalsFirstSentInRange } from "@backend/lib/comercial/proposals-sent";
import {
  collectFeeItems,
  collectTimeItems,
} from "@backend/lib/faturamento-horas/collect";
import { aggregateHours } from "@backend/lib/faturamento-horas/reports";
import { startOfOperationDayUtc } from "@backend/lib/shared/dates";

export interface AdapterInput {
  tenantId: string;
  space: string;
  from: Date;
  to: Date;
  /** Fuso da empresa — para fonte com data pura (ex.: vencimento). */
  timeZone: string;
}

/**
 * Uma execução (uma requisição): memoriza o que mais de uma métrica lê — a
 * coleta de horas serve HOURS_BILLABLE e BILLABLE_VALUE na mesma janela.
 */
export interface GoalRun {
  shared: Map<string, Promise<unknown>>;
}

export function createGoalRun(): GoalRun {
  return { shared: new Map() };
}

export interface MetricAdapter {
  getRealized(input: AdapterInput, run?: GoalRun): Promise<number>;
}

export interface PortfolioInput {
  tenantId: string;
  space: string;
  now: Date;
  /** Primeiro e último dia ("AAAA-MM-DD") do período da meta. */
  periodStartKey: string;
  periodEndKey: string;
  timeZone: string;
}

export interface PortfolioAdapter {
  /** Saldo a receber até o fim do período e o vencido, na unidade-base. */
  getPortfolio(
    input: PortfolioInput,
  ): Promise<{ openDueUntilPeriodEnd: number; overdue: number }>;
}

/** Uma leitura por chave dentro da execução; sem execução, lê direto. */
export function memo<T>(
  run: GoalRun | undefined,
  key: string,
  load: () => Promise<T>,
): Promise<T> {
  if (!run) return load();
  const hit = run.shared.get(key) as Promise<T> | undefined;
  if (hit) return hit;
  const pending = load();
  run.shared.set(key, pending);
  return pending;
}

function windowKey(input: AdapterInput): string {
  return `${input.tenantId}|${input.space}|${input.from.toISOString()}|${input.to.toISOString()}`;
}

/** Decimal(10,2) do Prisma → centavos inteiros, sem float. */
function toCents(value: Prisma.Decimal | null): number {
  return value ? value.mul(100).toDecimalPlaces(0).toNumber() : 0;
}

// ---------------------------------------------------------------------------
// REVENUE_RECEIVED — D1, D2
// ---------------------------------------------------------------------------

/** Repasse e custo de terceiro não são receita da LeadForge (D2). */
export const PASS_THROUGH_LINE_TYPES: readonly InvoiceLineType[] = [
  "MEDIA_BUDGET",
  "THIRD_PARTY_COST",
];

/**
 * Recebível próprio, vivo. `lineType` é NULÁVEL: `notIn` sozinho descartaria
 * as linhas sem tipo (NULL no SQL) — o `OR lineType IS NULL` as mantém.
 */
function ownReceivable(
  tenantId: string,
  space: string,
): Prisma.InvoiceWhereInput {
  return {
    tenantId,
    space,
    type: "RECEIVABLE",
    deletedAt: null,
    OR: [
      { lineType: null },
      { lineType: { notIn: [...PASS_THROUGH_LINE_TYPES] } },
    ],
  };
}

/**
 * Receita recebida pela DATA DO PAGAMENTO. O `InvoiceReceipt` (recebimento
 * por parcela, release 2) ainda não existe na `main`: até lá vale a fatura
 * `PAID` com `paidAt` na janela, pelo `COALESCE(paidAmount, amount)`. Parcial
 * (`PENDING` com `paidAmount`) não tem data por parcela e fica de fora —
 * parciais por data ficam incompletos até o release 2. `PAID` sem `paidAt`
 * não cai em janela nenhuma; `CANCELLED` não é `PAID`. Quando o release 2
 * entrar, só esta função muda.
 */
async function revenueReceivedFromPaidInvoices(
  input: AdapterInput,
): Promise<number> {
  const where: Prisma.InvoiceWhereInput = {
    AND: [
      ownReceivable(input.tenantId, input.space),
      { status: "PAID", paidAt: { gte: input.from, lt: input.to } },
    ],
  };
  const [withPaidAmount, withoutPaidAmount] = await Promise.all([
    prisma.invoice.aggregate({
      where: { AND: [where, { paidAmount: { not: null } }] },
      _sum: { paidAmount: true },
    }),
    prisma.invoice.aggregate({
      where: { AND: [where, { paidAmount: null }] },
      _sum: { amount: true },
    }),
  ]);
  return (
    toCents(withPaidAmount._sum.paidAmount) +
    toCents(withoutPaidAmount._sum.amount)
  );
}

export const revenueReceivedAdapter: MetricAdapter & PortfolioAdapter = {
  getRealized: (input) => revenueReceivedFromPaidInvoices(input),

  /**
   * Carteira: saldo (valor − já pago) dos recebíveis próprios `PENDING` que
   * vencem de hoje (ou do início do período, se ele ainda não começou) até o
   * fim do período; e o vencido até hoje, só quando o período contém hoje.
   * `dueDate` é data pura (meia-noite UTC), comparada como dia — mesma régua
   * de `startOfOperationDayUtc`.
   */
  async getPortfolio(input) {
    const today = startOfOperationDayUtc(input.now, input.timeZone);
    const periodStart = new Date(`${input.periodStartKey}T00:00:00Z`);
    const periodEnd = new Date(`${input.periodEndKey}T00:00:00Z`);
    const dueFrom = periodStart > today ? periodStart : today;
    const pending: Prisma.InvoiceWhereInput = {
      AND: [ownReceivable(input.tenantId, input.space), { status: "PENDING" }],
    };
    const balance = async (dueDate: Prisma.DateTimeFilter) => {
      const agg = await prisma.invoice.aggregate({
        where: { AND: [pending, { dueDate }] },
        _sum: { amount: true, paidAmount: true },
      });
      return Math.max(
        0,
        toCents(agg._sum.amount) - toCents(agg._sum.paidAmount),
      );
    };
    const containsToday = periodStart <= today && today <= periodEnd;
    const [openDueUntilPeriodEnd, overdue] = await Promise.all([
      periodEnd < dueFrom
        ? Promise.resolve(0)
        : balance({ gte: dueFrom, lte: periodEnd }),
      containsToday ? balance({ lt: today }) : Promise.resolve(0),
    ]);
    return { openDueUntilPeriodEnd, overdue };
  },
};

// ---------------------------------------------------------------------------
// CRM — D3 e fontes de contagem
// ---------------------------------------------------------------------------

/**
 * Venda = negócio WON com `wonAt` na janela, uma vez por negócio. Aceite,
 * contrato e pagamento são etapas, não vendas. Reaberto e ganho de novo:
 * `wonAt` avança e a venda conta no período da nova vitória.
 */
export const salesCountAdapter: MetricAdapter = {
  getRealized: (input) =>
    prisma.deal.count({
      where: {
        tenantId: input.tenantId,
        space: input.space,
        deletedAt: null,
        stage: "WON",
        wonAt: { gte: input.from, lt: input.to },
      },
    }),
};

/** Lead = negócio criado na janela (qualquer pipeline e origem). */
export const newLeadsAdapter: MetricAdapter = {
  getRealized: (input) =>
    prisma.deal.count({
      where: {
        tenantId: input.tenantId,
        space: input.space,
        deletedAt: null,
        createdAt: { gte: input.from, lt: input.to },
      },
    }),
};

/** Proposta pelo PRIMEIRO envio — por proposta, não por negócio. */
export const proposalsSentAdapter: MetricAdapter = {
  getRealized: (input) =>
    countProposalsFirstSentInRange({
      tenantId: input.tenantId,
      space: input.space,
      start: input.from,
      end: input.to,
    }),
};

// ---------------------------------------------------------------------------
// Horas — D5, D7
// ---------------------------------------------------------------------------

interface HourlyRealized {
  billableSeconds: number;
  billableAmountCents: number;
}

/**
 * A MESMA coleta dos cards de Financeiro › Horas (`collectTimeItems` +
 * `collectFeeItems` + `aggregateHours`) na janela pedida. As linhas de
 * fechamento não entram: faturável e valor faturável não dependem delas.
 * Memorizada por janela — as duas métricas de horas leem o mesmo resultado.
 */
function hourlyRealized(
  input: AdapterInput,
  run?: GoalRun,
): Promise<HourlyRealized> {
  return memo(run, `hourly|${windowKey(input)}`, async () => {
    const filters = {
      tenantId: input.tenantId,
      space: input.space,
      periodStart: input.from,
      periodEnd: input.to,
    };
    const [timeItems, feeItems] = await Promise.all([
      collectTimeItems(prisma, filters),
      collectFeeItems(prisma, filters),
    ]);
    const { hours, finance } = aggregateHours({
      canSeeCost: false,
      timeItems,
      feeItems,
      lines: [],
    });
    return {
      billableSeconds: hours.billableSeconds,
      billableAmountCents: finance.billableAmountCents,
    };
  });
}

/**
 * Horas faturáveis em MINUTOS, por truncamento: o realizado nunca passa da
 * fonte. Aguardando encerramento e estimativa não entram.
 */
export const hoursBillableAdapter: MetricAdapter = {
  async getRealized(input, run) {
    const { billableSeconds } = await hourlyRealized(input, run);
    return Math.floor(billableSeconds / 60);
  },
};

/** Valor faturável do período, o mesmo número de Financeiro › Horas. */
export const billableValueAdapter: MetricAdapter = {
  async getRealized(input, run) {
    return (await hourlyRealized(input, run)).billableAmountCents;
  },
};
