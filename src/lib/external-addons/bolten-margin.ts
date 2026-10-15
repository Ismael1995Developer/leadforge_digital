/**
 * Margem por cliente e plano (PR 4D.3) — funções PURAS.
 *
 * Une, por competência: receita (Invoice RECEIVABLE, autoridade financeira),
 * custo Bolten (`ExternalAddonCostAccrual`, já calculado no 4D.2 — nada é
 * recalculado aqui) e outros custos DIRETAMENTE atribuíveis ao cliente.
 *
 *   MARGEM ESTIMADA = receita prevista − Bolten previsto − outros previstos
 *   MARGEM REALIZADA = receita realizada − Bolten real − outros realizados
 *
 * A realizada só existe com a competência CONCILIADA (custo Bolten real
 * rateado). Antes disso, `marginRealized` é `null` — estimativa nunca é
 * apresentada como margem real. Receita sem fatura na competência é "não
 * apurada" (`null`), distinta de receita 0; percentual sobre receita 0 é
 * `null`, nunca divisão por zero. Tudo em centavos inteiros.
 */

import { toCents, fromCents } from "./bolten-cost-accrual";

export type MarginStatus = "EM_ANDAMENTO" | "FECHADO" | "CONCILIADO";

export const PLAN_UNKNOWN_KEY = "unknown";
export const PLAN_UNKNOWN_NAME = "Plano não identificado";
export const PLAN_MIXED_KEY = "mixed";
export const PLAN_MIXED_NAME = "Mais de um plano";

export interface PlanRef {
  /** Identificador CONGELADO na origem (proposta/serviço contratado). */
  key: string;
  /** Nome congelado no snapshot — nunca o nome atual do catálogo. */
  name: string;
}

export interface MarginInvoiceInput {
  clientId: string;
  /** Valor da fatura (receita prevista). */
  amount: number;
  /** Já pago de fato (`paidValueOf`): PAID = paidAmount ?? amount; parcial = o que entrou. */
  paidValue: number;
  plan: PlanRef | null;
}

export interface MarginCostInput {
  clientId: string;
  /** Valor da conta (custo previsto). */
  amount: number;
  /** Já pago de fato. */
  paidValue: number;
}

export interface MarginBoltenInput {
  clientId: string;
  forecastAmount: number;
  /** Rateio do real; `null` até conciliar. */
  realAmount: number | null;
}

export interface MarginRow {
  clientId: string;
  clientName: string;
  planKey: string;
  planName: string;
  /** Há ao menos uma fatura válida na competência. */
  revenueApurada: boolean;
  revenueExpected: number | null;
  revenueRealized: number | null;
  boltenForecast: number;
  /** `null` = não conciliado (nunca zero). */
  boltenReal: number | null;
  otherCostsExpected: number;
  otherCostsRealized: number;
  status: MarginStatus;
  /** `null` = receita não apurada. */
  marginEstimated: number | null;
  marginEstimatedPct: number | null;
  /** `null` até a conciliação (ou sem receita apurada). */
  marginRealized: number | null;
  marginRealizedPct: number | null;
}

export interface MarginTotals {
  revenueExpected: number;
  revenueRealized: number;
  boltenForecast: number;
  boltenReal: number | null;
  otherCostsExpected: number;
  otherCostsRealized: number;
  costExpected: number;
  costRealized: number | null;
  marginEstimated: number;
  marginEstimatedPct: number | null;
  marginRealized: number | null;
  marginRealizedPct: number | null;
  clients: number;
  clientsWithoutRevenue: number;
}

export interface MarginPlanGroup extends MarginTotals {
  planKey: string;
  planName: string;
}

/** Percentual com 1 casa; receita 0/ausente = `null` (sem divisão por zero). */
export function marginPercent(
  marginCents: number,
  revenueCents: number,
): number | null {
  if (revenueCents <= 0) return null;
  return Math.round((marginCents / revenueCents) * 1000) / 10;
}

const MIXED_PLAN: PlanRef = { key: PLAN_MIXED_KEY, name: PLAN_MIXED_NAME };

/**
 * Plano de UMA fatura a partir dos itens CONGELADOS da proposta aceita
 * (`{ kind, refId, name }`). Só `service` e `combo` são plano; `addon` não.
 * Um item → ele; vários distintos → "Mais de um plano"; nenhum → `null`.
 */
export function planFromProposalItems(items: unknown): PlanRef | null {
  if (!Array.isArray(items)) return null;
  const plans = new Map<string, PlanRef>();
  for (const raw of items) {
    if (typeof raw !== "object" || raw === null) continue;
    const item = raw as Record<string, unknown>;
    if (item.kind !== "service" && item.kind !== "combo") continue;
    if (typeof item.refId !== "string" || item.refId === "") continue;
    const name =
      typeof item.name === "string" && item.name.trim() !== ""
        ? item.name.trim()
        : null;
    if (name === null) continue;
    plans.set(`${item.kind}:${item.refId}`, {
      key: `${item.kind}:${item.refId}`,
      name,
    });
  }
  if (plans.size === 0) return null;
  return plans.size === 1 ? [...plans.values()][0] : MIXED_PLAN;
}

/** Plano a partir dos serviços contratados (nome congelado na contratação). */
export function planFromContractedServices(
  services: ReadonlyArray<{
    serviceId: string;
    serviceName: string;
    sitePackageId: string | null;
  }>,
): PlanRef | null {
  const plans = new Map<string, PlanRef>();
  for (const service of services) {
    if (!service.serviceId || !service.serviceName.trim()) continue;
    const key = `${service.sitePackageId ? "package" : "service"}:${service.serviceId}`;
    plans.set(key, { key, name: service.serviceName.trim() });
  }
  if (plans.size === 0) return null;
  return plans.size === 1 ? [...plans.values()][0] : MIXED_PLAN;
}

/**
 * Plano do cliente na competência, a partir do plano congelado de cada fatura.
 * Todas resolvidas e iguais → esse plano; várias distintas → "Mais de um
 * plano"; nenhuma ou só parte resolvida → "Plano não identificado" (não
 * inventa). Sem fatura, também desconhecido.
 */
export function resolveClientPlan(plans: Array<PlanRef | null>): PlanRef {
  const resolved = plans.filter((plan): plan is PlanRef => plan !== null);
  if (resolved.length === 0 || resolved.length !== plans.length) {
    return { key: PLAN_UNKNOWN_KEY, name: PLAN_UNKNOWN_NAME };
  }
  const distinct = new Map(resolved.map((plan) => [plan.key, plan]));
  if (distinct.size > 1) return { key: PLAN_MIXED_KEY, name: PLAN_MIXED_NAME };
  return resolved[0];
}

interface Accumulator {
  clientId: string;
  clientName: string;
  invoices: MarginInvoiceInput[];
  revenueExpected: number;
  revenueRealized: number;
  boltenForecast: number;
  boltenReal: number;
  boltenRealMissing: boolean;
  otherExpected: number;
  otherRealized: number;
}

/** Monta uma linha por cliente com qualquer fato (receita, Bolten ou custo). */
export function buildMarginRows(input: {
  status: MarginStatus;
  clientNames: ReadonlyMap<string, string>;
  invoices: readonly MarginInvoiceInput[];
  bolten: readonly MarginBoltenInput[];
  otherCosts: readonly MarginCostInput[];
}): MarginRow[] {
  const byClient = new Map<string, Accumulator>();
  const entry = (clientId: string): Accumulator => {
    let acc = byClient.get(clientId);
    if (!acc) {
      acc = {
        clientId,
        clientName: input.clientNames.get(clientId) ?? "Cliente",
        invoices: [],
        revenueExpected: 0,
        revenueRealized: 0,
        boltenForecast: 0,
        boltenReal: 0,
        boltenRealMissing: false,
        otherExpected: 0,
        otherRealized: 0,
      };
      byClient.set(clientId, acc);
    }
    return acc;
  };

  for (const invoice of input.invoices) {
    const acc = entry(invoice.clientId);
    acc.invoices.push(invoice);
    acc.revenueExpected += toCents(invoice.amount);
    acc.revenueRealized += toCents(invoice.paidValue);
  }
  for (const line of input.bolten) {
    const acc = entry(line.clientId);
    acc.boltenForecast += toCents(line.forecastAmount);
    if (line.realAmount === null) acc.boltenRealMissing = true;
    else acc.boltenReal += toCents(line.realAmount);
  }
  for (const cost of input.otherCosts) {
    const acc = entry(cost.clientId);
    acc.otherExpected += toCents(cost.amount);
    acc.otherRealized += toCents(cost.paidValue);
  }

  const conciliated = input.status === "CONCILIADO";
  const rows: MarginRow[] = [];
  for (const acc of byClient.values()) {
    const revenueApurada = acc.invoices.length > 0;
    const plan = resolveClientPlan(acc.invoices.map((i) => i.plan));
    const boltenRealKnown = conciliated && !acc.boltenRealMissing;

    const estimatedCents =
      acc.revenueExpected - acc.boltenForecast - acc.otherExpected;
    const realizedCents =
      acc.revenueRealized - acc.boltenReal - acc.otherRealized;

    rows.push({
      clientId: acc.clientId,
      clientName: acc.clientName,
      planKey: plan.key,
      planName: plan.name,
      revenueApurada,
      revenueExpected: revenueApurada ? fromCents(acc.revenueExpected) : null,
      revenueRealized: revenueApurada ? fromCents(acc.revenueRealized) : null,
      boltenForecast: fromCents(acc.boltenForecast),
      boltenReal: boltenRealKnown ? fromCents(acc.boltenReal) : null,
      otherCostsExpected: fromCents(acc.otherExpected),
      otherCostsRealized: fromCents(acc.otherRealized),
      status: input.status,
      marginEstimated: revenueApurada ? fromCents(estimatedCents) : null,
      marginEstimatedPct: revenueApurada
        ? marginPercent(estimatedCents, acc.revenueExpected)
        : null,
      marginRealized:
        revenueApurada && boltenRealKnown ? fromCents(realizedCents) : null,
      marginRealizedPct:
        revenueApurada && boltenRealKnown
          ? marginPercent(realizedCents, acc.revenueRealized)
          : null,
    });
  }

  return rows.sort(
    (a, b) =>
      a.clientName.localeCompare(b.clientName, "pt-BR") ||
      a.clientId.localeCompare(b.clientId),
  );
}

/**
 * Totais de um conjunto de linhas. Custo sem receita entra no total (é perda
 * de fato); só a CONTAGEM destaca os clientes sem receita apurada. O realizado
 * só existe se TODAS as linhas têm o custo Bolten real.
 */
export function summarizeMargin(rows: readonly MarginRow[]): MarginTotals {
  let revenueExpected = 0;
  let revenueRealized = 0;
  let boltenForecast = 0;
  let boltenReal = 0;
  let otherExpected = 0;
  let otherRealized = 0;
  let withoutRevenue = 0;
  let realKnown = rows.length > 0;

  for (const row of rows) {
    revenueExpected += toCents(row.revenueExpected ?? 0);
    revenueRealized += toCents(row.revenueRealized ?? 0);
    boltenForecast += toCents(row.boltenForecast);
    otherExpected += toCents(row.otherCostsExpected);
    otherRealized += toCents(row.otherCostsRealized);
    if (row.boltenReal === null) realKnown = false;
    else boltenReal += toCents(row.boltenReal);
    if (!row.revenueApurada) withoutRevenue += 1;
  }

  const costExpected = boltenForecast + otherExpected;
  const estimated = revenueExpected - costExpected;
  const costRealized = boltenReal + otherRealized;
  const realized = revenueRealized - costRealized;

  return {
    revenueExpected: fromCents(revenueExpected),
    revenueRealized: fromCents(revenueRealized),
    boltenForecast: fromCents(boltenForecast),
    boltenReal: realKnown ? fromCents(boltenReal) : null,
    otherCostsExpected: fromCents(otherExpected),
    otherCostsRealized: fromCents(otherRealized),
    costExpected: fromCents(costExpected),
    costRealized: realKnown ? fromCents(costRealized) : null,
    marginEstimated: fromCents(estimated),
    marginEstimatedPct: marginPercent(estimated, revenueExpected),
    marginRealized: realKnown ? fromCents(realized) : null,
    marginRealizedPct: realKnown
      ? marginPercent(realized, revenueRealized)
      : null,
    clients: rows.length,
    clientsWithoutRevenue: withoutRevenue,
  };
}

/** Agrupa por plano congelado; "não identificado" e "vários" ficam à parte. */
export function groupMarginByPlan(
  rows: readonly MarginRow[],
): MarginPlanGroup[] {
  const groups = new Map<string, MarginRow[]>();
  for (const row of rows) {
    const list = groups.get(row.planKey) ?? [];
    list.push(row);
    groups.set(row.planKey, list);
  }
  return [...groups.entries()]
    .map(([planKey, list]) => ({
      planKey,
      planName: list[0].planName,
      ...summarizeMargin(list),
    }))
    .sort((a, b) => {
      const special = (key: string) =>
        key === PLAN_UNKNOWN_KEY || key === PLAN_MIXED_KEY ? 1 : 0;
      return (
        special(a.planKey) - special(b.planKey) ||
        a.planName.localeCompare(b.planName, "pt-BR")
      );
    });
}
