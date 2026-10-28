/**
 * Agregação financeira pro Dashboard do espaço Particular (visão de
 * receita/despesa do mês e ano, saldo de categorias especiais, gastos por
 * categoria). Arquivo separado de `repository.ts` — mesmo espírito de
 * `dashboard/kpis.ts` existir fora do resto (agregação analítica multi-query,
 * não CRUD).
 */

import { prisma } from "@backend/lib/prisma";
import type { Prisma } from "@prisma/client";
import { getActiveSpaceId } from "@backend/lib/spaces/server";
import { monthLabel } from "./dateGroups";
import { requireFinance } from "./authz";
import { excludeSensitiveWhere } from "./sensitive";
import { getCashBalance } from "./stats";

// Precisam bater EXATAMENTE com as strings em SPACES.particular.categories
// (Back_end/src/lib/spaces/config.ts). Se renomear lá, atualize aqui também.
const RESERVE_CATEGORY = "Fundo de Reserva";
const INVESTMENT_CATEGORY = "Investimentos";

export interface PersonalFinanceDashboard {
  /** `true` quando os números abaixo excluem remuneração — a tela rotula em
   *  vez de apresentar um parcial como se fosse o total do espaço. */
  partial: boolean;
  receitaMes: number;
  receitaAno: number;
  despesaMes: number;
  despesaAno: number;
  saldoFundoReserva: number;
  saldoInvestimentos: number;
  /** Saldo de caixa acumulado (`getCashBalance`), o mesmo do Financeiro.
   *  `null` para quem não pode ver remuneração: o número embute a folha. */
  saldoCaixa: number | null;
  /**
   * Top 10 categorias por gasto (PAYABLE somado por categoria, maior
   * primeiro) no período escolhido — um mês específico ou o ano inteiro.
   */
  gastosPorCategoria: { category: string; total: number }[];
  /** Rótulo do período de `gastosPorCategoria`, ex.: "Julho de 2026" ou "2026". */
  periodoLabel: string;
  /** Anos com algum lançamento no espaço, pro seletor (sempre inclui o ano atual). */
  availableYears: string[];
}

/**
 * Limites de mês/ano ancorados em UTC-meia-noite exata (bate com `dueDate`,
 * sempre salvo como UTC-meia-noite de uma data YYYY-MM-DD). Usa os
 * componentes LOCAIS de `now` (servidor e usuário em America/Sao_Paulo) — não
 * `now.getUTC*()`, senão à noite (depois das ~21h em BRT) o dia civil já
 * rolou pro dia seguinte em UTC. Não usa `new Date(y, m, 1)` puro porque isso
 * cria meia-noite LOCAL, que em UTC tem +3h de desvio. Mesmo princípio de
 * `toUtcDate()` em Back_end/src/lib/campanhas/repository.ts.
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

export async function getPersonalFinanceDashboard(
  filters: { month?: string; year?: string } = {},
): Promise<PersonalFinanceDashboard> {
  // Esta visão soma despesa POR CATEGORIA — e "Folha de pagamento" é uma
  // categoria. Enquanto a rota tinha só `requireAuth`, o total da folha do
  // espaço saía por aqui para qualquer pessoa autenticada, ainda que a tela
  // do Financeiro já o escondesse.
  //
  // MUDANÇA DE COMPORTAMENTO: passa a exigir a mesma capacidade do resto do
  // Financeiro. Um dashboard que soma receita e despesa É Financeiro, e a
  // regra vigente é que colaborador não entra nele. Quem opera o caixa
  // (admin, dono, Master) segue vendo; o corte de remuneração continua
  // valendo por cima, então o admin vê o operacional sem a folha.
  const acesso = await requireFinance("read");
  const space = await getActiveSpaceId();
  const now = new Date();
  const { startOfMonth, startOfNextMonth, startOfYear, startOfNextYear } =
    monthYearBoundsUTC(now);

  const base: Prisma.InvoiceWhereInput = {
    tenantId: acesso.tenantId,
    space,
    deletedAt: null,
    status: { not: "CANCELLED" },
    ...(acesso.sensitive ? {} : excludeSensitiveWhere()),
  };
  const n = (v: Prisma.Decimal | null | undefined) =>
    v == null ? 0 : Number(v);

  // Período do ranking de categorias: ano+mês exatos se `month` vier
  // preenchido, senão o ano inteiro. `year` sempre vem do frontend (o
  // seletor não tem opção "todos os anos" — ver FinanceDashboard.tsx).
  const periodYear = Number(filters.year) || now.getFullYear();
  const periodMonth = filters.month ? Number(filters.month) : undefined;
  const periodRange = periodMonth
    ? {
        gte: new Date(Date.UTC(periodYear, periodMonth - 1, 1)),
        lt: new Date(Date.UTC(periodYear, periodMonth, 1)),
      }
    : {
        gte: new Date(Date.UTC(periodYear, 0, 1)),
        lt: new Date(Date.UTC(periodYear + 1, 0, 1)),
      };
  const periodoLabel = periodMonth
    ? monthLabel(`${periodYear}-${String(periodMonth).padStart(2, "0")}`)
    : String(periodYear);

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
    dueDateRange,
    saldoCaixa,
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
        dueDate: periodRange,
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
    prisma.invoice.aggregate({
      _min: { dueDate: true },
      _max: { dueDate: true },
      where: base,
    }),
    // Saiu do Financeiro Pessoal para cá (pedido do dono, 2026-10-28).
    acesso.sensitive
      ? getCashBalance(space, acesso.tenantId)
      : Promise.resolve(null),
  ]);

  const currentYear = now.getFullYear();
  const minYear = dueDateRange._min.dueDate?.getUTCFullYear() ?? currentYear;
  const maxYear = Math.max(
    dueDateRange._max.dueDate?.getUTCFullYear() ?? currentYear,
    currentYear,
  );
  const availableYears = Array.from({ length: maxYear - minYear + 1 }, (_, i) =>
    String(minYear + i),
  );

  return {
    partial: !acesso.sensitive,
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
    saldoCaixa,
    gastosPorCategoria: categoriaGroups
      .filter((g): g is typeof g & { category: string } => g.category != null)
      .map((g) => ({ category: g.category, total: n(g._sum.amount) }))
      .sort((a, b) => b.total - a.total)
      .slice(0, 10),
    periodoLabel,
    availableYears,
  };
}
