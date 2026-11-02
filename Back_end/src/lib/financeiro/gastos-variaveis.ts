/**
 * Gastos Variáveis (Feature-007) — regra pura, sem banco.
 *
 * Cada aba é uma visão dos lançamentos de saída de UMA categoria do
 * Financeiro; nada aqui grava gasto. O orçamento vem de `FinanceBudget`
 * (`./orcamentos`), e o resumo do mês (saldo, limites, estouro) é calculado
 * aqui para a tela só exibir — o backend é a autoridade dos números.
 */

import { roundCents } from "./payment";
import type { MonthPlanning } from "./types";

/** As abas, na ordem da tela. `category` precisa existir em
 *  `SPACES.particular.categories` (trava em `gastos-variaveis.test.ts`). */
export const VARIABLE_EXPENSE_TABS = [
  {
    slug: "alimentacao",
    label: "Alimentação / Mercado",
    category: "Alimentação",
  },
  { slug: "gasolina", label: "Gasolina", category: "Gasolina" },
  { slug: "lazer", label: "Lazer", category: "Lazer" },
  { slug: "lanches", label: "Lanches", category: "Lanches" },
  {
    slug: "compras",
    label: "Marketplace / Compras",
    category: "Marketplace / Compras",
  },
  { slug: "farmacia", label: "Farmácia", category: "Farmácia" },
] as const;

export type VariableExpenseTab = (typeof VARIABLE_EXPENSE_TABS)[number];
export type VariableExpenseSlug = VariableExpenseTab["slug"];

export const VARIABLE_EXPENSE_CATEGORIES: readonly string[] =
  VARIABLE_EXPENSE_TABS.map((t) => t.category);

export function findVariableExpenseTab(
  slug: string | undefined,
): VariableExpenseTab | undefined {
  return VARIABLE_EXPENSE_TABS.find((t) => t.slug === slug);
}

/** Uma linha de orçamento já gravada (uma categoria, um mês). */
export interface BudgetRow {
  year: number;
  month: number;
  /** `null` = "sem orçamento a partir deste mês". */
  amount: number | null;
}

/** Orçamento efetivo de um mês e de onde ele veio. */
export interface ResolvedBudget {
  amount: number | null;
  /** Mês da linha que definiu o valor; `null` quando nunca houve linha. */
  source: { year: number; month: number } | null;
  /** O valor veio de um mês anterior (herdado), não do próprio mês. */
  inherited: boolean;
}

const ordinal = (year: number, month: number) => year * 12 + (month - 1);

/**
 * Mês sem linha repete a última linha anterior; uma linha com `amount` nulo
 * interrompe a repetição. Linhas de meses posteriores ao pedido são ignoradas.
 */
export function resolveBudget(
  rows: readonly BudgetRow[],
  year: number,
  month: number,
): ResolvedBudget {
  const alvo = ordinal(year, month);
  let melhor: BudgetRow | undefined;
  for (const r of rows) {
    const o = ordinal(r.year, r.month);
    if (o > alvo) continue;
    if (!melhor || o > ordinal(melhor.year, melhor.month)) melhor = r;
  }
  if (!melhor) return { amount: null, source: null, inherited: false };
  return {
    amount: melhor.amount,
    source: { year: melhor.year, month: melhor.month },
    inherited: ordinal(melhor.year, melhor.month) !== alvo,
  };
}

/** Resumo de uma aba no mês. Sem orçamento, só `spent` tem valor. */
export interface BudgetSummary {
  spent: number;
  budget: number | null;
  remaining: number | null;
  /** Gasto sobre o orçamento, em %, sem teto (passa de 100 quando estoura). */
  percent: number | null;
  over: boolean;
  /** Dias que ainda contam para o limite (hoje incluído); 0 em mês passado. */
  daysLeft: number | null;
  dailyLimit: number | null;
  weeklyLimit: number | null;
}

/**
 * - Mês atual: `daysLeft` conta de hoje ao fim do mês, hoje incluído.
 * - Mês futuro: todos os dias do mês. Mês passado: sem limite (nulos).
 * - `diário = max(saldo, 0) / daysLeft`; `semanal = diário × min(7, daysLeft)`.
 *
 * `today` usa os componentes LOCAIS (servidor e usuário em
 * America/Sao_Paulo), como `monthYearBoundsUTC` em `./dashboard`: à noite o
 * dia em UTC já virou e o mês atual seria o errado.
 */
export function computeBudgetSummary(input: {
  spent: number;
  budget: number | null;
  year: number;
  month: number;
  today: Date;
}): BudgetSummary {
  const spent = roundCents(input.spent);
  if (input.budget == null) {
    return {
      spent,
      budget: null,
      remaining: null,
      percent: null,
      over: false,
      daysLeft: null,
      dailyLimit: null,
      weeklyLimit: null,
    };
  }
  const budget = roundCents(input.budget);
  const remaining = roundCents(budget - spent);
  const percent =
    budget > 0 ? Math.round((spent / budget) * 1000) / 10 : spent > 0 ? 100 : 0;

  const diasNoMes = new Date(Date.UTC(input.year, input.month, 0)).getUTCDate();
  const pedido = ordinal(input.year, input.month);
  const atual = ordinal(input.today.getFullYear(), input.today.getMonth() + 1);
  const daysLeft =
    pedido < atual
      ? 0
      : pedido > atual
        ? diasNoMes
        : diasNoMes - input.today.getDate() + 1;

  const dailyLimit =
    daysLeft > 0 ? roundCents(Math.max(remaining, 0) / daysLeft) : null;
  const weeklyLimit =
    dailyLimit == null ? null : roundCents(dailyLimit * Math.min(7, daysLeft));

  return {
    spent,
    budget,
    remaining,
    percent,
    over: spent > budget,
    daysLeft,
    dailyLimit,
    weeklyLimit,
  };
}

/**
 * Quanto ainda resta dos orçamentos do mês (Feature-008): soma de
 * `max(orçamento − gasto, 0)` das abas com orçamento. Aba sem orçamento ou
 * estourada soma 0 — o gasto lançado já está no pago ou no a pagar.
 */
export function variableBudgetRemaining(
  summaries: readonly Pick<BudgetSummary, "remaining">[],
): number {
  return roundCents(
    summaries.reduce((s, x) => s + Math.max(x.remaining ?? 0, 0), 0),
  );
}

/**
 * Planejamento do mês (Feature-008, regras do dono em 2026-11-01):
 * - falta pagar = a pagar (com Dívida e Investimentos) + orçamento restante;
 * - planejado = total pago + falta pagar — o gasto variável lançado não conta
 *   duas vezes, e a aba estourada entra pelo gasto real;
 * - sobra = receitas do mês − planejado.
 */
export function computeMonthPlanning(input: {
  totalPago: number;
  totalAPagar: number;
  receitas: number;
  orcamentoRestante: number;
}): MonthPlanning & { faltaPagar: number } {
  const faltaPagar = roundCents(input.totalAPagar + input.orcamentoRestante);
  const planejado = roundCents(input.totalPago + faltaPagar);
  const receitas = roundCents(input.receitas);
  return {
    orcamentoRestante: roundCents(input.orcamentoRestante),
    faltaPagar,
    planejado,
    receitas,
    sobra: roundCents(receitas - planejado),
  };
}
