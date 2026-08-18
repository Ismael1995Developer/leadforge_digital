/**
 * Relatórios/KPIs do módulo Financeiro — leitura pura sobre Invoice (nenhuma
 * escrita aqui). Extraído de `repository.ts` (Fase 5.1): separa consultas de
 * relatório das operações transacionais (CRUD, materialização recorrente).
 * `repository.ts` reexporta os símbolos públicos abaixo — consumidores atuais
 * de "@/lib/financeiro/repository" não precisam mudar o import.
 *
 * `TENANT_ID` vem de `./shared` (nunca de `./repository`) — Fase 5.3 removeu
 * o ciclo `repository.ts → stats.ts → repository.ts` que a Fase 5.2 tinha
 * introduzido. `startOfDay` vem de `@/lib/shared/dates` (Fase 6.1) — mesma
 * função pura reaproveitada por outros módulos, não exclusiva do Financeiro.
 */

import { prisma } from "@/lib/prisma";
import type { Prisma } from "@prisma/client";
import { getActiveSpaceId } from "@/lib/spaces/server";
import type { SpaceId } from "@/lib/spaces/config";
import type { FinanceStats } from "./types";
import { TENANT_ID } from "./shared";
import { startOfDay as startOfToday } from "@/lib/shared/dates";

function monthRangeUTC(year: number, month: number) {
  return {
    gte: new Date(Date.UTC(year, month - 1, 1)),
    lt: new Date(Date.UTC(year, month, 1)),
  };
}

function yearRangeUTC(year: number) {
  return {
    gte: new Date(Date.UTC(year, 0, 1)),
    lt: new Date(Date.UTC(year + 1, 0, 1)),
  };
}

/**
 * Filtro extra de `dueDate` a partir de month ("01".."12")/year ("AAAA")
 * opcionais, espelhando o filtro client-side de FinanceiroPanel
 * (groupByMonth + filtro pela chave "AAAA-MM"): com os dois, mês exato daquele
 * ano; só ano, o ano inteiro; só mês (qualquer ano), OR do mesmo mês em cada
 * ano que tiver lançamento no espaço (não dá pra fazer "mês de qualquer ano"
 * num único filtro de range, por isso o OR).
 */
async function dueDateRangeFilter(
  base: Prisma.InvoiceWhereInput,
  month?: string,
  year?: string,
): Promise<Prisma.InvoiceWhereInput> {
  if (!month && !year) return {};
  if (year && month)
    return { dueDate: monthRangeUTC(Number(year), Number(month)) };
  if (year) return { dueDate: yearRangeUTC(Number(year)) };

  const range = await prisma.invoice.aggregate({
    _min: { dueDate: true },
    _max: { dueDate: true },
    where: base,
  });
  if (!range._min.dueDate || !range._max.dueDate) return {};
  const minYear = range._min.dueDate.getUTCFullYear();
  const maxYear = range._max.dueDate.getUTCFullYear();
  const monthNum = Number(month);
  return {
    OR: Array.from({ length: maxYear - minYear + 1 }, (_, i) => ({
      dueDate: monthRangeUTC(minYear + i, monthNum),
    })),
  };
}

export async function getFinanceStats(
  filters: { category?: string; month?: string; year?: string } = {},
): Promise<FinanceStats> {
  const space = await getActiveSpaceId();
  const base: Prisma.InvoiceWhereInput = {
    tenantId: TENANT_ID,
    space,
    deletedAt: null,
    ...(filters.category ? { category: filters.category } : {}),
  };
  const today = startOfToday();
  const dateFilter = await dueDateRangeFilter(
    base,
    filters.month,
    filters.year,
  );

  const [
    aReceber,
    recebido,
    aPagar,
    pago,
    despesaOperPaga,
    emAtraso,
    saldoCaixa,
    lucroAcumulado,
  ] = await Promise.all([
    prisma.invoice.aggregate({
      _sum: { amount: true },
      where: {
        AND: [base, dateFilter, { type: "RECEIVABLE", status: "PENDING" }],
      },
    }),
    prisma.invoice.aggregate({
      _sum: { amount: true },
      where: {
        AND: [base, dateFilter, { type: "RECEIVABLE", status: "PAID" }],
      },
    }),
    prisma.invoice.aggregate({
      _sum: { amount: true },
      where: {
        AND: [base, dateFilter, { type: "PAYABLE", status: "PENDING" }],
      },
    }),
    prisma.invoice.aggregate({
      _sum: { amount: true },
      where: {
        AND: [base, dateFilter, { type: "PAYABLE", status: "PAID" }],
      },
    }),
    // Despesa OPERACIONAL paga no período (exclui distribuições de lucro) — pro
    // cálculo do lucro do período, que não deve descontar o pagamento a sócio.
    prisma.invoice.aggregate({
      _sum: { amount: true },
      where: {
        AND: [
          base,
          dateFilter,
          { type: "PAYABLE", status: "PAID" },
          NOT_PAYOUT,
        ],
      },
    }),
    prisma.invoice.aggregate({
      _sum: { amount: true },
      _count: { _all: true },
      where: {
        AND: [base, dateFilter, { status: "PENDING", dueDate: { lt: today } }],
      },
    }),
    getCashBalance(space),
    getDistributableProfit(space),
  ]);

  const n = (v: Prisma.Decimal | null) => (v == null ? 0 : Number(v));
  const aReceberV = n(aReceber._sum.amount);
  const aPagarV = n(aPagar._sum.amount);
  const recebidoV = n(recebido._sum.amount);

  return {
    aReceber: aReceberV,
    recebido: recebidoV,
    aPagar: aPagarV,
    pago: n(pago._sum.amount),
    emAtrasoCount: emAtraso._count._all,
    emAtrasoTotal: n(emAtraso._sum.amount),
    saldoPrevisto: aReceberV - aPagarV,
    saldoCaixa,
    lucroPeriodo: recebidoV - n(despesaOperPaga._sum.amount),
    lucroAcumulado,
  };
}

/**
 * Saldo de caixa acumulado (todo o histórico, sem filtro de período): soma de
 * TODAS as receitas já pagas menos TODAS as despesas já pagas — inclui as
 * distribuições de lucro já pagas aos sócios (diferente de
 * `getRealizedProfit`, que as exclui de propósito pra não gerar um cálculo
 * circular no lucro operacional do mês). Representa o dinheiro que realmente
 * ficou "dentro" da empresa.
 */
export async function getCashBalance(space: SpaceId): Promise<number> {
  const [receitas, despesas] = await Promise.all([
    prisma.invoice.aggregate({
      _sum: { amount: true },
      where: {
        tenantId: TENANT_ID,
        space,
        deletedAt: null,
        type: "RECEIVABLE",
        status: "PAID",
      },
    }),
    prisma.invoice.aggregate({
      _sum: { amount: true },
      where: {
        tenantId: TENANT_ID,
        space,
        deletedAt: null,
        type: "PAYABLE",
        status: "PAID",
      },
    }),
  ]);
  const n = (v: Prisma.Decimal | null) => (v == null ? 0 : Number(v));
  return n(receitas._sum.amount) - n(despesas._sum.amount);
}

/** Categoria usada nos lançamentos de distribuição de lucro — excluída do
 *  cálculo do lucro pra não subtrair a própria distribuição já feita. */
export const PARTNER_PAYOUT_CATEGORY = "Distribuição de lucro";

/** Filtro Prisma "não é distribuição de lucro" (cobre category NULL, que o
 *  `not` sozinho excluiria pela lógica de 3 valores do SQL). */
const NOT_PAYOUT: Prisma.InvoiceWhereInput = {
  OR: [{ category: null }, { category: { not: PARTNER_PAYOUT_CATEGORY } }],
};

/**
 * Lucro acumulado DISPONÍVEL pra distribuir aos sócios (todo o histórico):
 * (receitas pagas − despesas operacionais pagas, excluindo as próprias
 * distribuições) menos TUDO que já foi comprometido aos sócios (distribuições
 * lançadas, pagas ou pendentes). É o "fundo de caixa" distribuível — o lucro
 * que a empresa gerou e ainda não repassou aos sócios. Pode ser distribuído
 * mesmo que o mês corrente não tenha lucro isolado.
 */
export async function getDistributableProfit(space: SpaceId): Promise<number> {
  const n = (v: Prisma.Decimal | null) => (v == null ? 0 : Number(v));
  const [receitas, despesasOper, payouts] = await Promise.all([
    prisma.invoice.aggregate({
      _sum: { amount: true },
      where: {
        tenantId: TENANT_ID,
        space,
        deletedAt: null,
        type: "RECEIVABLE",
        status: "PAID",
      },
    }),
    prisma.invoice.aggregate({
      _sum: { amount: true },
      where: {
        tenantId: TENANT_ID,
        space,
        deletedAt: null,
        type: "PAYABLE",
        status: "PAID",
        ...NOT_PAYOUT,
      },
    }),
    // Tudo que já foi comprometido aos sócios (pago ou pendente).
    prisma.invoice.aggregate({
      _sum: { amount: true },
      where: {
        tenantId: TENANT_ID,
        space,
        deletedAt: null,
        type: "PAYABLE",
        category: PARTNER_PAYOUT_CATEGORY,
      },
    }),
  ]);
  return (
    n(receitas._sum.amount) -
    n(despesasOper._sum.amount) -
    n(payouts._sum.amount)
  );
}

/**
 * Lucro REALIZADO de um espaço no mês/ano informado: receitas já pagas menos
 * despesas já pagas (excluindo as próprias distribuições de lucro já
 * lançadas, senão um mês recalculado depois passaria a descontar o que já
 * foi distribuído aos sócios). Usada pelo cron de distribuição de lucro —
 * por isso recebe `space` explícito (sem cookie/sessão de espaço ativo).
 */
export async function getRealizedProfit({
  space,
  month,
  year,
}: {
  space: SpaceId;
  month: number;
  year: number;
}): Promise<number> {
  const range = monthRangeUTC(year, month);
  const [receitas, despesas] = await Promise.all([
    prisma.invoice.aggregate({
      _sum: { amount: true },
      where: {
        tenantId: TENANT_ID,
        space,
        deletedAt: null,
        type: "RECEIVABLE",
        status: "PAID",
        dueDate: range,
      },
    }),
    prisma.invoice.aggregate({
      _sum: { amount: true },
      where: {
        tenantId: TENANT_ID,
        space,
        deletedAt: null,
        type: "PAYABLE",
        status: "PAID",
        dueDate: range,
        // `category: { not: X }` no Prisma/SQL exclui linhas com category
        // NULL (lógica de 3 valores do SQL) — a maioria das despesas não tem
        // categoria, então precisa do OR explícito pra não zerar a despesa.
        OR: [
          { category: null },
          { category: { not: PARTNER_PAYOUT_CATEGORY } },
        ],
      },
    }),
  ]);
  const n = (v: Prisma.Decimal | null) => (v == null ? 0 : Number(v));
  return n(receitas._sum.amount) - n(despesas._sum.amount);
}
