/**
 * Orçamento e visão do mês de Gastos Variáveis (Feature-007).
 *
 * `FinanceBudget` guarda só configuração (valor por mês e categoria); o gasto
 * é sempre o `Invoice` de saída da categoria — nenhuma tabela financeira é
 * duplicada. Escopo: tenant + espaço, os dois, recebidos do guard
 * (`requireFinance`) pelo chamador.
 */

import { prisma } from "@backend/lib/prisma";
import type { Prisma } from "@prisma/client";
import type { SpaceId } from "@backend/lib/spaces/config";
import { recordActivity } from "@backend/lib/auditoria/repository";
import type { AuditChange } from "@backend/lib/auditoria/events";
import type { FinanceActor } from "./repository";
import type { FinanceScope } from "./types";
import type { VariableExpenseBudgetsInput } from "./validation";
import { applySensitiveScope } from "./sensitive";
import { monthRangeUTC } from "./stats";
import {
  VARIABLE_EXPENSE_CATEGORIES,
  VARIABLE_EXPENSE_TABS,
  computeBudgetSummary,
  resolveBudget,
  type BudgetRow,
  type BudgetSummary,
  type ResolvedBudget,
  type VariableExpenseSlug,
} from "./gastos-variaveis";

export interface BudgetScope {
  tenantId: string;
  space: SpaceId;
}

export interface VariableExpenseBudget extends ResolvedBudget {
  category: string;
}

export interface VariableExpenseTabSummary {
  slug: VariableExpenseSlug;
  label: string;
  category: string;
  budget: VariableExpenseBudget;
  summary: BudgetSummary;
}

/** Linhas de orçamento das abas até o mês pedido, por categoria. */
async function loadBudgetRows(
  year: number,
  month: number,
  scope: BudgetScope,
): Promise<Map<string, BudgetRow[]>> {
  const rows = await prisma.financeBudget.findMany({
    where: {
      tenantId: scope.tenantId,
      space: scope.space,
      category: { in: [...VARIABLE_EXPENSE_CATEGORIES] },
      OR: [{ year: { lt: year } }, { year, month: { lte: month } }],
    },
    select: { year: true, month: true, category: true, amount: true },
  });
  const porCategoria = new Map<string, BudgetRow[]>();
  for (const r of rows) {
    const lista = porCategoria.get(r.category) ?? [];
    lista.push({
      year: r.year,
      month: r.month,
      amount: r.amount == null ? null : Number(r.amount),
    });
    porCategoria.set(r.category, lista);
  }
  return porCategoria;
}

/** Orçamento efetivo de cada aba no mês, com a origem (herdado ou não). */
export async function getVariableExpenseBudgets(
  year: number,
  month: number,
  scope: BudgetScope,
): Promise<VariableExpenseBudget[]> {
  const rows = await loadBudgetRows(year, month, scope);
  return VARIABLE_EXPENSE_TABS.map((t) => ({
    category: t.category,
    ...resolveBudget(rows.get(t.category) ?? [], year, month),
  }));
}

/**
 * Grava o orçamento do mês. Idempotente pela chave única
 * (tenant, espaço, ano, mês, categoria): repetir o mesmo PUT deixa o mesmo
 * estado. Tudo-ou-nada numa transação. Só o que mudou vai para a trilha.
 */
export async function setVariableExpenseBudgets(
  input: VariableExpenseBudgetsInput,
  scope: BudgetScope,
  actor: FinanceActor,
): Promise<VariableExpenseBudget[]> {
  const { year, month, items } = input;
  const antes = await getVariableExpenseBudgets(year, month, scope);

  await prisma.$transaction(
    items.map((item) => {
      const amount = item.amount;
      return prisma.financeBudget.upsert({
        where: {
          tenantId_space_year_month_category: {
            tenantId: scope.tenantId,
            space: scope.space,
            year,
            month,
            category: item.category,
          },
        },
        create: {
          tenantId: scope.tenantId,
          space: scope.space,
          year,
          month,
          category: item.category,
          amount,
          updatedById: actor.id,
        },
        update: { amount, updatedById: actor.id },
      });
    }),
  );

  const depois = await getVariableExpenseBudgets(year, month, scope);
  const changes: AuditChange[] = [];
  for (const d of depois) {
    const a = antes.find((x) => x.category === d.category);
    if (a?.amount !== d.amount) {
      changes.push({
        field: d.category,
        from: a?.amount ?? null,
        to: d.amount,
      });
    }
  }
  if (changes.length) {
    // Nunca lança: falha de auditoria vira aviso, a gravação fica.
    await recordActivity({
      tenantId: scope.tenantId,
      userId: actor.id,
      actorName: actor.name ?? null,
      space: scope.space,
      type: "SETTINGS_CHANGED",
      module: "financeiro",
      entity: "FinanceBudget",
      entityId: `${year}-${String(month).padStart(2, "0")}`,
      changes,
    });
  }
  return depois;
}

/** Saídas de Gastos Variáveis que entram no total: as do mês, sem cancelada.
 *  Mesmo critério do "Gastos por categoria" do dashboard. */
export function variableExpenseWhere(
  year: number,
  month: number,
  scope: BudgetScope & FinanceScope,
  categories: readonly string[],
): Prisma.InvoiceWhereInput {
  return applySensitiveScope(
    {
      tenantId: scope.tenantId,
      space: scope.space,
      deletedAt: null,
      type: "PAYABLE",
      status: { not: "CANCELLED" },
      category: { in: [...categories] },
      dueDate: monthRangeUTC(year, month),
    },
    scope.canSeeSensitive,
  );
}

/**
 * Resumo de todas as abas no mês: total gasto (um único `groupBy`), orçamento
 * efetivo e saldo/limites. Todas as abas vêm juntas para a tela marcar a que
 * estourou mesmo sem estar aberta.
 */
export async function getVariableExpenseTabs(
  year: number,
  month: number,
  scope: BudgetScope & FinanceScope,
  today: Date = new Date(),
): Promise<VariableExpenseTabSummary[]> {
  const [grupos, budgets] = await Promise.all([
    prisma.invoice.groupBy({
      by: ["category"],
      _sum: { amount: true },
      where: variableExpenseWhere(
        year,
        month,
        scope,
        VARIABLE_EXPENSE_CATEGORIES,
      ),
    }),
    getVariableExpenseBudgets(year, month, scope),
  ]);

  return VARIABLE_EXPENSE_TABS.map((t) => {
    const g = grupos.find((x) => x.category === t.category);
    const budget = budgets.find((b) => b.category === t.category) ?? {
      category: t.category,
      amount: null,
      source: null,
      inherited: false,
    };
    return {
      slug: t.slug,
      label: t.label,
      category: t.category,
      budget,
      summary: computeBudgetSummary({
        spent: g?._sum.amount == null ? 0 : Number(g._sum.amount),
        budget: budget.amount,
        year,
        month,
        today,
      }),
    };
  });
}
