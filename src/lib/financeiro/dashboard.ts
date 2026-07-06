/**
 * Agregação financeira pro Dashboard do espaço Particular (visão de
 * receita/despesa do mês e ano, saldo de categorias especiais, gastos por
 * categoria). Arquivo separado de `repository.ts` — mesmo espírito de
 * `dashboard/kpis.ts` existir fora do resto (agregação analítica multi-query,
 * não CRUD).
 */

import { prisma } from "@/lib/prisma";
import type { Prisma } from "@prisma/client";
import { getActiveSpaceId } from "@/lib/spaces/server";

const TENANT_ID = "leadforge";

// Precisam bater EXATAMENTE com as strings em SPACES.particular.categories
// (src/lib/spaces/config.ts). Se renomear lá, atualize aqui também.
const RESERVE_CATEGORY = "Fundo de Reserva";
const INVESTMENT_CATEGORY = "Investimentos";

export interface ExpenseRankItem {
  id: string;
  description: string;
  category: string | null;
  amount: number;
  dueDate: string;
}

export interface PersonalFinanceDashboard {
  receitaMes: number;
  receitaAno: number;
  despesaMes: number;
  despesaAno: number;
  saldoFundoReserva: number;
  saldoInvestimentos: number;
  /** Despesas do mês atual agrupadas por categoria, maior primeiro. */
  gastosPorCategoria: { category: string; total: number }[];
  maioresGastosMes: ExpenseRankItem[];
  maioresGastosAno: ExpenseRankItem[];
}

/**
 * Limites de mês/ano ancorados em UTC-meia-noite exata (bate com `dueDate`,
 * sempre salvo como UTC-meia-noite de uma data YYYY-MM-DD). Usa os
 * componentes LOCAIS de `now` (servidor e usuário em America/Sao_Paulo) — não
 * `now.getUTC*()`, senão à noite (depois das ~21h em BRT) o dia civil já
 * rolou pro dia seguinte em UTC. Não usa `new Date(y, m, 1)` puro porque isso
 * cria meia-noite LOCAL, que em UTC tem +3h de desvio. Mesmo princípio de
 * `toUtcDate()` em src/lib/campanhas/repository.ts.
 */
function monthYearBoundsUTC(now: Date) {
  const y = now.getFullYear();
  const m = now.getMonth();
  return {
    startOfMonth: new Date(Date.UTC(y, m, 1)),
    startOfNextMonth: new Date(Date.UTC(y, m + 1, 1)),
    startOfYear: new Date(Date.UTC(y, 0, 1)),
    startOfNextYear: new Date(Date.UTC(y + 1, 0, 1)),
  };
}

export async function getPersonalFinanceDashboard(): Promise<PersonalFinanceDashboard> {
  const space = await getActiveSpaceId();
  const { startOfMonth, startOfNextMonth, startOfYear, startOfNextYear } =
    monthYearBoundsUTC(new Date());

  const base: Prisma.InvoiceWhereInput = {
    tenantId: TENANT_ID,
    space,
    deletedAt: null,
    status: { not: "CANCELLED" },
  };
  const n = (v: Prisma.Decimal | null | undefined) =>
    v == null ? 0 : Number(v);

  const [
    receitaMesAgg,
    receitaAnoAgg,
    despesaMesAgg,
    despesaAnoAgg,
    categoriaGroups,
    reservaPaga,
    reservaResgatada,
    investPago,
    investResgatado,
    maioresGastosMes,
    maioresGastosAno,
  ] = await Promise.all([
    prisma.invoice.aggregate({
      _sum: { amount: true },
      where: {
        ...base,
        type: "RECEIVABLE",
        dueDate: { gte: startOfMonth, lt: startOfNextMonth },
      },
    }),
    prisma.invoice.aggregate({
      _sum: { amount: true },
      where: {
        ...base,
        type: "RECEIVABLE",
        dueDate: { gte: startOfYear, lt: startOfNextYear },
      },
    }),
    prisma.invoice.aggregate({
      _sum: { amount: true },
      where: {
        ...base,
        type: "PAYABLE",
        dueDate: { gte: startOfMonth, lt: startOfNextMonth },
      },
    }),
    prisma.invoice.aggregate({
      _sum: { amount: true },
      where: {
        ...base,
        type: "PAYABLE",
        dueDate: { gte: startOfYear, lt: startOfNextYear },
      },
    }),
    prisma.invoice.groupBy({
      by: ["category"],
      _sum: { amount: true },
      where: {
        ...base,
        type: "PAYABLE",
        dueDate: { gte: startOfMonth, lt: startOfNextMonth },
      },
    }),
    prisma.invoice.aggregate({
      _sum: { amount: true },
      where: {
        ...base,
        type: "PAYABLE",
        status: "PAID",
        category: RESERVE_CATEGORY,
      },
    }),
    prisma.invoice.aggregate({
      _sum: { amount: true },
      where: {
        ...base,
        type: "RECEIVABLE",
        status: "PAID",
        category: RESERVE_CATEGORY,
      },
    }),
    prisma.invoice.aggregate({
      _sum: { amount: true },
      where: {
        ...base,
        type: "PAYABLE",
        status: "PAID",
        category: INVESTMENT_CATEGORY,
      },
    }),
    prisma.invoice.aggregate({
      _sum: { amount: true },
      where: {
        ...base,
        type: "RECEIVABLE",
        status: "PAID",
        category: INVESTMENT_CATEGORY,
      },
    }),
    prisma.invoice.findMany({
      where: {
        ...base,
        type: "PAYABLE",
        dueDate: { gte: startOfMonth, lt: startOfNextMonth },
      },
      orderBy: { amount: "desc" },
      take: 10,
      select: {
        id: true,
        description: true,
        category: true,
        amount: true,
        dueDate: true,
      },
    }),
    prisma.invoice.findMany({
      where: {
        ...base,
        type: "PAYABLE",
        dueDate: { gte: startOfYear, lt: startOfNextYear },
      },
      orderBy: { amount: "desc" },
      take: 10,
      select: {
        id: true,
        description: true,
        category: true,
        amount: true,
        dueDate: true,
      },
    }),
  ]);

  const rank = (items: typeof maioresGastosMes): ExpenseRankItem[] =>
    items.map((item) => ({
      id: item.id,
      description: item.description,
      category: item.category,
      amount: n(item.amount),
      dueDate: item.dueDate.toISOString(),
    }));

  return {
    receitaMes: n(receitaMesAgg._sum.amount),
    receitaAno: n(receitaAnoAgg._sum.amount),
    despesaMes: n(despesaMesAgg._sum.amount),
    despesaAno: n(despesaAnoAgg._sum.amount),
    // Aporte (dinheiro saindo da conta corrente pra guardar) = PAYABLE, soma
    // o saldo guardado. Resgate (dinheiro voltando pra conta corrente) =
    // RECEIVABLE, desconta.
    saldoFundoReserva:
      n(reservaPaga._sum.amount) - n(reservaResgatada._sum.amount),
    saldoInvestimentos:
      n(investPago._sum.amount) - n(investResgatado._sum.amount),
    gastosPorCategoria: categoriaGroups
      .filter((g): g is typeof g & { category: string } => g.category != null)
      .map((g) => ({ category: g.category, total: n(g._sum.amount) }))
      .sort((a, b) => b.total - a.total),
    maioresGastosMes: rank(maioresGastosMes),
    maioresGastosAno: rank(maioresGastosAno),
  };
}
