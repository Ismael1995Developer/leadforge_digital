/**
 * Consolidação financeira da empresa (Feature-005) — somente leitura.
 *
 * Princípio: o consolidado é a SOMA do que cada espaço já mostra. Nada é
 * gravado, movido ou espelhado: cada lançamento continua no espaço de origem
 * (MyFamily e Ultratech seguem operando sozinhos), e esta camada só lê.
 *
 * Por que não conta nada duas vezes: o lançamento é a `Invoice`, e cada linha
 * tem UM `space`. Somar espaços distintos soma linhas distintas. `Payment`
 * (espelho do pagamento), `BillingRun` (fechamento de horas) e `Proposal`
 * nunca entram na receita — a fatura é a única fonte de dinheiro aqui.
 *
 * Três receitas, nunca somadas entre si:
 * - prevista: valor das horas faturáveis do período (Financeiro › Horas) —
 *   ainda não é receita, só o que pode vir a ser faturado;
 * - faturada: recebíveis não cancelados com vencimento no período
 *   (competência — o mesmo critério da tela Financeiro de cada espaço);
 * - recebida (caixa): faturas pagas com `paidAt` no período, sem repasse de
 *   mídia nem custo de terceiro — o critério da meta da empresa.
 *
 * Quem pode chamar: só depois de `requireConsolidatedFinance` (`./authz.ts`).
 */

import { getBusinessHours } from "@backend/lib/empresa/repository";
import {
  billableValueAdapter,
  createGoalRun,
  hoursBillableAdapter,
  revenueReceivedAdapter,
  type AdapterInput,
} from "@backend/lib/goals/adapters";
import { monthWindow, monthsWindow } from "@backend/lib/goals/periods";
import { COMPANY_GOAL_SPACE } from "@backend/lib/goals/metrics-meta";
import {
  getGoalsOverview,
  type GoalsOverview,
} from "@backend/lib/goals/overview";
import { getGoalYearView, type GoalYearViewDTO } from "@backend/lib/goals/year";
import { getTicketCalendar } from "@backend/lib/tickets/calendar-repository";
import {
  CONSOLIDATED_SPACE_IDS,
  getSpace,
  type SpaceId,
} from "@backend/lib/spaces/config";
import { roundCents } from "./payment";
import { getFinanceStats } from "./stats";
import type { FinanceStats } from "./types";

/** Mês (1–12) ou o ano inteiro, quando `month` falta. */
export interface ConsolidatedPeriod {
  year: number;
  month?: number;
}

/** Os números de UM espaço no período. Valores em reais. */
export interface ConsolidatedFigures {
  /** Prevista: valor das horas faturáveis do período. */
  receitaPrevista: number;
  /** Faturada (competência): em aberto + recebido dos recebíveis do período. */
  receitaFaturada: number;
  /** Recebido dos recebíveis com vencimento no período (competência). */
  recebido: number;
  /** Recebida pela data do pagamento (caixa) — o critério da meta. */
  recebidoCaixa: number;
  /** Saldo em aberto a receber (parcial conta só o que falta). */
  pendente: number;
  emAtrasoCount: number;
  emAtrasoTotal: number;
  /** Despesas do período: a pagar + pago. */
  despesas: number;
  aPagar: number;
  pago: number;
  /** Recebido − despesa operacional paga (o "Lucro do período" da tela). */
  resultado: number;
  saldoPrevisto: number;
  /** `null` quando quem consulta não pode ver remuneração. */
  saldoCaixa: number | null;
  /** Horas faturáveis do período, em minutos. */
  horasFaturaveisMin: number;
}

export interface ConsolidatedSpaceDTO extends ConsolidatedFigures {
  space: SpaceId;
  spaceName: string;
}

export interface ConsolidatedFinanceDTO {
  period: ConsolidatedPeriod;
  previousPeriod: ConsolidatedPeriod;
  spaces: ConsolidatedSpaceDTO[];
  total: ConsolidatedFigures;
  /** Total do período anterior, para o comparativo. */
  previousTotal: ConsolidatedFigures;
  /** Totais sem folha nem distribuição de lucro — a tela rotula. */
  partial: boolean;
}

/** Mês anterior (janeiro → dezembro do ano anterior) ou o ano anterior. */
export function previousPeriod(p: ConsolidatedPeriod): ConsolidatedPeriod {
  if (p.month == null) return { year: p.year - 1 };
  return p.month === 1
    ? { year: p.year - 1, month: 12 }
    : { year: p.year, month: p.month - 1 };
}

/**
 * Os espaços pedidos, sempre DENTRO da lista consolidada: um espaço fora dela
 * (Particular, ou um id inventado) é ignorado, nunca consultado. Sem filtro,
 * todos os consolidados.
 */
export function resolveConsolidatedSpaces(requested?: string[]): SpaceId[] {
  if (!requested?.length) return [...CONSOLIDATED_SPACE_IDS];
  return CONSOLIDATED_SPACE_IDS.filter((id) => requested.includes(id));
}

/** Converte os indicadores e as métricas de um espaço na forma consolidada. */
export function toFigures(
  stats: FinanceStats,
  extra: {
    receivedCashCents: number;
    billableValueCents: number;
    billableMinutes: number;
  },
): ConsolidatedFigures {
  return {
    receitaPrevista: roundCents(extra.billableValueCents / 100),
    receitaFaturada: roundCents(stats.aReceber + stats.recebido),
    recebido: stats.recebido,
    recebidoCaixa: roundCents(extra.receivedCashCents / 100),
    pendente: stats.aReceber,
    emAtrasoCount: stats.emAtrasoCount,
    emAtrasoTotal: stats.emAtrasoTotal,
    despesas: roundCents(stats.aPagar + stats.pago),
    aPagar: stats.aPagar,
    pago: stats.pago,
    resultado: stats.lucroPeriodo,
    saldoPrevisto: stats.saldoPrevisto,
    saldoCaixa: stats.saldoCaixa,
    horasFaturaveisMin: extra.billableMinutes,
  };
}

const EMPTY: ConsolidatedFigures = {
  receitaPrevista: 0,
  receitaFaturada: 0,
  recebido: 0,
  recebidoCaixa: 0,
  pendente: 0,
  emAtrasoCount: 0,
  emAtrasoTotal: 0,
  despesas: 0,
  aPagar: 0,
  pago: 0,
  resultado: 0,
  saldoPrevisto: 0,
  saldoCaixa: 0,
  horasFaturaveisMin: 0,
};

/**
 * Soma campo a campo. `saldoCaixa` só soma se TODOS os espaços o trouxerem:
 * um nulo (sem permissão para remuneração) torna o total nulo — somar só os
 * presentes daria um número falso apresentado como o da empresa.
 */
export function sumFigures(list: ConsolidatedFigures[]): ConsolidatedFigures {
  return list.reduce<ConsolidatedFigures>(
    (acc, f) => ({
      receitaPrevista: roundCents(acc.receitaPrevista + f.receitaPrevista),
      receitaFaturada: roundCents(acc.receitaFaturada + f.receitaFaturada),
      recebido: roundCents(acc.recebido + f.recebido),
      recebidoCaixa: roundCents(acc.recebidoCaixa + f.recebidoCaixa),
      pendente: roundCents(acc.pendente + f.pendente),
      emAtrasoCount: acc.emAtrasoCount + f.emAtrasoCount,
      emAtrasoTotal: roundCents(acc.emAtrasoTotal + f.emAtrasoTotal),
      despesas: roundCents(acc.despesas + f.despesas),
      aPagar: roundCents(acc.aPagar + f.aPagar),
      pago: roundCents(acc.pago + f.pago),
      resultado: roundCents(acc.resultado + f.resultado),
      saldoPrevisto: roundCents(acc.saldoPrevisto + f.saldoPrevisto),
      saldoCaixa:
        acc.saldoCaixa == null || f.saldoCaixa == null
          ? null
          : roundCents(acc.saldoCaixa + f.saldoCaixa),
      horasFaturaveisMin: acc.horasFaturaveisMin + f.horasFaturaveisMin,
    }),
    { ...EMPTY },
  );
}

function periodWindow(p: ConsolidatedPeriod, timeZone: string) {
  return p.month == null
    ? monthsWindow(p.year, 1, 12, timeZone)
    : monthWindow(p.year, p.month, timeZone);
}

async function loadSpace(
  space: SpaceId,
  period: ConsolidatedPeriod,
  scope: { tenantId: string; canSeeSensitive: boolean },
  timeZone: string,
): Promise<{ figures: ConsolidatedFigures; partial: boolean }> {
  const window = periodWindow(period, timeZone);
  const input: AdapterInput = {
    tenantId: scope.tenantId,
    space,
    from: window.from,
    to: window.to,
    timeZone,
  };
  // As duas métricas de horas leem a mesma coleta, memorizada no `run`.
  const run = createGoalRun();
  const [stats, receivedCashCents, billableValueCents, billableMinutes] =
    await Promise.all([
      getFinanceStats(
        {
          year: String(period.year),
          month:
            period.month == null
              ? undefined
              : String(period.month).padStart(2, "0"),
        },
        scope,
        { space },
      ),
      revenueReceivedAdapter.getRealized(input),
      billableValueAdapter.getRealized(input, run),
      hoursBillableAdapter.getRealized(input, run),
    ]);
  return {
    figures: toFigures(stats, {
      receivedCashCents,
      billableValueCents,
      billableMinutes,
    }),
    partial: stats.partial === true,
  };
}

/**
 * Os números da empresa no período: por espaço, o total e o total do período
 * anterior. `scope` vem SEMPRE do guard — o tenant nunca vem do navegador.
 */
export async function getConsolidatedFinance(
  scope: { tenantId: string; canSeeSensitive: boolean },
  input: { period: ConsolidatedPeriod; spaces?: string[] },
): Promise<ConsolidatedFinanceDTO> {
  const spaces = resolveConsolidatedSpaces(input.spaces);
  const prev = previousPeriod(input.period);
  const { timezone } = await getBusinessHours();

  const [current, previous] = await Promise.all([
    Promise.all(spaces.map((s) => loadSpace(s, input.period, scope, timezone))),
    Promise.all(spaces.map((s) => loadSpace(s, prev, scope, timezone))),
  ]);

  return {
    period: input.period,
    previousPeriod: prev,
    spaces: spaces.map((space, i) => ({
      space,
      spaceName: getSpace(space).name,
      ...current[i].figures,
    })),
    total: sumFigures(current.map((c) => c.figures)),
    previousTotal: sumFigures(previous.map((c) => c.figures)),
    partial: current.some((c) => c.partial),
  };
}

// ---------- META DA EMPRESA ----------

export interface ConsolidatedGoalsDTO {
  /** Progresso do mês corrente das metas ativas da empresa no ano. */
  overview: GoalsOverview;
  /** Visão anual da meta de receita recebida (evolução mês a mês), se houver. */
  year: GoalYearViewDTO | null;
}

/**
 * A meta da empresa (escopo `COMPANY_GOAL_SPACE`, receita recebida somada
 * dos espaços consolidados) para a tela consolidada. Só leitura; quem chama
 * já passou por `requireConsolidatedFinance` — que só deixa entrar quem vê
 * os totais em R$ da empresa, por isso `canReadFinance` é verdadeiro aqui.
 */
export async function getConsolidatedGoals(scope: {
  tenantId: string;
}): Promise<ConsolidatedGoalsDTO> {
  const goalScope = { tenantId: scope.tenantId, space: COMPANY_GOAL_SPACE };
  const calendar = await getTicketCalendar();
  const viewer = { canReadFinance: true };
  const overview = await getGoalsOverview(goalScope, { calendar, viewer });
  const revenue = overview.goals.find((g) => g.metric === "REVENUE_RECEIVED");
  const year = revenue
    ? await getGoalYearView(goalScope, revenue.goalId, { calendar, viewer })
    : null;
  return { overview, year };
}
