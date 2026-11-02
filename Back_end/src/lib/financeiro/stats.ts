/**
 * Relatórios/KPIs do módulo Financeiro — leitura pura sobre Invoice (nenhuma
 * escrita aqui). Extraído de `repository.ts` (Fase 5.1): separa consultas de
 * relatório das operações transacionais (CRUD, materialização recorrente).
 * `repository.ts` reexporta os símbolos públicos abaixo — consumidores atuais
 * de "@backend/lib/financeiro/repository" não precisam mudar o import.
 *
 * O tenant vem de `./tenant` (resolvido e conferido por requisição, nunca uma
 * constante) — Fase 5.3 removeu
 * o ciclo `repository.ts → stats.ts → repository.ts` que a Fase 5.2 tinha
 * introduzido. `startOfDay` vem de `@backend/lib/shared/dates` (Fase 6.1) — mesma
 * função pura reaproveitada por outros módulos, não exclusiva do Financeiro.
 */

import { prisma } from "@backend/lib/prisma";
import type { Prisma } from "@prisma/client";
import { getActiveSpaceId } from "@backend/lib/spaces/server";
import { getSpace, type SpaceId } from "@backend/lib/spaces/config";
import {
  SEPARATE_INDICATOR_CATEGORIES,
  type FinanceStats,
  type FinanceScope,
  type InvoiceType,
} from "./types";
import { applySensitiveScope } from "./sensitive";
import {
  combinePaymentTotals,
  roundCents,
  type PaymentTotals,
} from "./payment";
import { startOfDay as startOfToday } from "@backend/lib/shared/dates";
import {
  computeMonthPlanning,
  variableBudgetRemaining,
} from "./gastos-variaveis";

export function monthRangeUTC(year: number, month: number) {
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
export async function dueDateRangeFilter(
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

const toNumber = (v: Prisma.Decimal | null) => (v == null ? 0 : Number(v));

/**
 * Saldo em aberto e valor pago DE FATO, por tipo, sob `where` — a mesma
 * leitura do DTO (`./payment.ts`): parcial conta o que falta em "a pagar" e
 * o que entrou em "pago"; PAID sem `paidAmount` vale o valor integral;
 * CANCELLED não conta. Dois agrupamentos porque o pago de um PAID é
 * `COALESCE(paidAmount, amount)` linha a linha, e o Prisma não soma expressão.
 */
async function paymentTotals(
  where: Prisma.InvoiceWhereInput,
): Promise<Record<InvoiceType, PaymentTotals>> {
  const [groups, withPaid] = await Promise.all([
    prisma.invoice.groupBy({
      by: ["type", "status"],
      where,
      _sum: { amount: true, paidAmount: true },
    }),
    prisma.invoice.groupBy({
      by: ["type", "status"],
      where: { AND: [where, { paidAmount: { not: null } }] },
      _sum: { amount: true },
    }),
  ]);
  return combinePaymentTotals(
    groups.map((g) => ({
      type: g.type,
      status: g.status,
      amount: toNumber(g._sum.amount),
      paidAmount: toNumber(g._sum.paidAmount),
    })),
    withPaid.map((g) => ({
      type: g.type,
      status: g.status,
      amount: toNumber(g._sum.amount),
    })),
  );
}

/**
 * Indicadores do Financeiro.
 *
 * `canSeeSensitive` corta a remuneração de TODOS os agregados, não só da
 * lista. É o ponto que mais importa: com o total cheio e a lista sem a folha,
 * bastaria subtrair para achar o valor da folha — a proteção da lista seria
 * decorativa.
 *
 * Havendo corte, `partial` volta `true` para a tela rotular o número como
 * parcial em vez de apresentá-lo como o total da empresa.
 *
 * Dívida e Investimentos (`SEPARATE_INDICATOR_CATEGORIES`, decisão do dono em
 * 2026-10-09) saem de a receber, recebido, a pagar, pago e saldo previsto e
 * ganham indicador próprio; `totalPago` soma tudo. Em atraso, saldo de caixa
 * e lucro seguem com todas as categorias: atraso é atraso, e o caixa é o
 * dinheiro que de fato saiu.
 *
 * `opts.space` existe só para a consolidação da empresa (Feature-005), que
 * lê cada espaço sem trocar o cookie — e só depois de
 * `requireConsolidatedFinance`. Sem ele, vale o espaço ativo, como sempre.
 */
export async function getFinanceStats(
  filters: { category?: string; month?: string; year?: string } = {},
  scope: FinanceScope,
  opts: { space?: SpaceId } = {},
): Promise<FinanceStats> {
  const space = opts.space ?? (await getActiveSpaceId());
  const { tenantId } = scope;
  const base: Prisma.InvoiceWhereInput = applySensitiveScope(
    {
      tenantId,
      space,
      deletedAt: null,
      ...(filters.category ? { category: filters.category } : {}),
    },
    scope.canSeeSensitive,
  );
  const today = startOfToday();
  const dateFilter = await dueDateRangeFilter(
    base,
    filters.month,
    filters.year,
  );

  const vencidos: Prisma.InvoiceWhereInput = {
    AND: [base, dateFilter, { status: "PENDING", dueDate: { lt: today } }],
  };
  // Dívida e Investimentos têm indicador próprio — só onde o espaço tem a
  // categoria; nos demais nada muda.
  const spaceCategories = getSpace(space).categories ?? [];
  const separadas: string[] = SEPARATE_INDICATOR_CATEGORIES.filter((c) =>
    spaceCategories.includes(c),
  );
  // `notIn` sozinho descartaria os lançamentos sem categoria (NULL no SQL).
  const semSeparadas: Prisma.InvoiceWhereInput = separadas.length
    ? { OR: [{ category: null }, { category: { notIn: separadas } }] }
    : {};
  const [
    geral,
    operacional,
    emAtraso,
    emAtrasoCount,
    saldoCaixa,
    lucroAcumulado,
    restante,
    ...porCategoria
  ] = await Promise.all([
    paymentTotals({ AND: [base, dateFilter, semSeparadas] }),
    // Despesa OPERACIONAL paga no período (exclui distribuições de lucro) — pro
    // cálculo do lucro do período, que não deve descontar o pagamento a sócio.
    paymentTotals({ AND: [base, dateFilter, { type: "PAYABLE" }, NOT_PAYOUT] }),
    // Em atraso conta o SALDO vencido: a parte já paga de um parcial não está
    // atrasada.
    paymentTotals(vencidos),
    prisma.invoice.count({ where: vencidos }),
    getCashBalance(space, tenantId),
    getDistributableProfit(space, tenantId),
    variableBudgetRemainingFor(space, filters, scope),
    ...separadas.map((category) =>
      paymentTotals({ AND: [base, dateFilter, { category }] }),
    ),
  ]);

  const aReceberV = geral.RECEIVABLE.open;
  const aPagarV = geral.PAYABLE.open;
  const recebidoV = geral.RECEIVABLE.paid;
  const categoriasSeparadas = separadas.map((category, i) => ({
    category,
    aPagar: porCategoria[i].PAYABLE.open,
    pago: porCategoria[i].PAYABLE.paid,
    aReceber: porCategoria[i].RECEIVABLE.open,
    recebido: porCategoria[i].RECEIVABLE.paid,
  }));

  const totalPago = roundCents(
    categoriasSeparadas.reduce((s, c) => s + c.pago, geral.PAYABLE.paid),
  );
  // Espelho de `totalPago`: o que ainda falta pagar no período, somando as
  // categorias separadas (Dívida e Investimentos) ao a pagar comum.
  const totalAPagar = roundCents(
    categoriasSeparadas.reduce((s, c) => s + c.aPagar, aPagarV),
  );
  const planejamento =
    restante == null
      ? null
      : computeMonthPlanning({
          totalPago,
          totalAPagar,
          receitas: categoriasSeparadas.reduce(
            (s, c) => s + c.recebido + c.aReceber,
            recebidoV + aReceberV,
          ),
          orcamentoRestante: restante,
        });

  return {
    // Sinaliza que os números acima excluem remuneração — a tela rotula,
    // em vez de apresentar um parcial como se fosse o total da empresa.
    partial: !scope.canSeeSensitive,
    aReceber: aReceberV,
    recebido: recebidoV,
    aPagar: aPagarV,
    pago: geral.PAYABLE.paid,
    emAtrasoCount,
    emAtrasoTotal: roundCents(emAtraso.RECEIVABLE.open + emAtraso.PAYABLE.open),
    saldoPrevisto: roundCents(aReceberV - aPagarV),
    // Saldo de caixa e lucro acumulado embutem remuneração por definição:
    // devolvê-los a quem não pode vê-la deixaria deduzir a folha por
    // diferença — foi assim que o payout vazou em `lucroAcumulado`. Sem
    // permissão eles vêm NULOS, não zerados: zero seria uma informação
    // falsa.
    saldoCaixa: scope.canSeeSensitive ? saldoCaixa : null,
    lucroPeriodo: roundCents(recebidoV - operacional.PAYABLE.paid),
    lucroAcumulado: scope.canSeeSensitive ? lucroAcumulado : null,
    categoriasSeparadas,
    totalPago,
    // Com mês selecionado no espaço de Gastos Variáveis, o que resta dos
    // orçamentos também "falta pagar" (Feature-008).
    totalAPagar: planejamento?.faltaPagar ?? totalAPagar,
    planejamentoMes: planejamento && {
      orcamentoRestante: planejamento.orcamentoRestante,
      planejado: planejamento.planejado,
      receitas: planejamento.receitas,
      sobra: planejamento.sobra,
    },
  };
}

/**
 * Restante dos orçamentos de Gastos Variáveis no mês do filtro (Feature-008).
 * `null` fora do espaço com a seção ou sem mês e ano — aí nada muda. Com
 * filtro de categoria, só a aba dela conta.
 */
async function variableBudgetRemainingFor(
  space: SpaceId,
  filters: { category?: string; month?: string; year?: string },
  scope: FinanceScope,
): Promise<number | null> {
  if (!getSpace(space).showVariableExpenses) return null;
  if (!filters.month || !filters.year) return null;
  const year = Number(filters.year);
  const month = Number(filters.month);
  if (!Number.isInteger(year) || !Number.isInteger(month)) return null;
  if (month < 1 || month > 12) return null;
  // Import dinâmico: `./orcamentos` importa `monthRangeUTC` deste arquivo.
  const { getVariableExpenseTabs } = await import("./orcamentos");
  const tabs = await getVariableExpenseTabs(year, month, { ...scope, space });
  return variableBudgetRemaining(
    tabs
      .filter((t) => !filters.category || t.category === filters.category)
      .map((t) => t.summary),
  );
}

/**
 * Saldo de caixa acumulado (todo o histórico, sem filtro de período): soma de
 * TODAS as receitas já pagas menos TODAS as despesas já pagas — inclui as
 * distribuições de lucro já pagas aos sócios (diferente de
 * `getRealizedProfit`, que as exclui de propósito pra não gerar um cálculo
 * circular no lucro operacional do mês). Representa o dinheiro que realmente
 * ficou "dentro" da empresa — por isso soma o valor efetivamente pago,
 * inclusive a parte já paga de um parcial.
 */
export async function getCashBalance(
  space: SpaceId,
  tenantId: string,
): Promise<number> {
  const t = await paymentTotals({ tenantId, space, deletedAt: null });
  return roundCents(t.RECEIVABLE.paid - t.PAYABLE.paid);
}

/** Categoria usada nos lançamentos de distribuição de lucro — excluída do
 *  cálculo do lucro pra não subtrair a própria distribuição já feita. */
// O nome vive em `./sensitive.ts` (fronteira de segurança); aqui só se
// reexporta para não quebrar quem já importava daqui.
export { PARTNER_PAYOUT_CATEGORY } from "./sensitive";
import { PARTNER_PAYOUT_CATEGORY } from "./sensitive";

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
export async function getDistributableProfit(
  space: SpaceId,
  tenantId: string,
): Promise<number> {
  const [receitas, despesasOper, payouts] = await Promise.all([
    paymentTotals({ tenantId, space, deletedAt: null, type: "RECEIVABLE" }),
    paymentTotals({
      tenantId,
      space,
      deletedAt: null,
      type: "PAYABLE",
      ...NOT_PAYOUT,
    }),
    // Tudo que já foi comprometido aos sócios (pago ou pendente).
    prisma.invoice.aggregate({
      _sum: { amount: true },
      where: {
        tenantId,
        space,
        deletedAt: null,
        type: "PAYABLE",
        category: PARTNER_PAYOUT_CATEGORY,
      },
    }),
  ]);
  return roundCents(
    receitas.RECEIVABLE.paid -
      despesasOper.PAYABLE.paid -
      toNumber(payouts._sum.amount),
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
  tenantId,
}: {
  space: SpaceId;
  month: number;
  year: number;
  tenantId: string;
}): Promise<number> {
  const range = monthRangeUTC(year, month);
  const [receitas, despesas] = await Promise.all([
    paymentTotals({
      tenantId,
      space,
      deletedAt: null,
      type: "RECEIVABLE",
      dueDate: range,
    }),
    paymentTotals({
      tenantId,
      space,
      deletedAt: null,
      type: "PAYABLE",
      dueDate: range,
      // `category: { not: X }` no Prisma/SQL exclui linhas com category
      // NULL (lógica de 3 valores do SQL) — a maioria das despesas não tem
      // categoria, então precisa do OR explícito pra não zerar a despesa.
      OR: [{ category: null }, { category: { not: PARTNER_PAYOUT_CATEGORY } }],
    }),
  ]);
  return roundCents(receitas.RECEIVABLE.paid - despesas.PAYABLE.paid);
}
