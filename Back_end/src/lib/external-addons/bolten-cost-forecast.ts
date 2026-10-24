/**
 * Custo PREVISTO da Bolten e margem estimada (PR 4D.1) — funções puras.
 *
 * É uma estimativa do mês corrente, calculada ao vivo a partir dos
 * entitlements. Não é custo real, não vira conta a pagar e não entra no lucro
 * realizado dos sócios: o custo real é a fatura da Bolten, conciliada em etapa
 * posterior (4D.2). Sem Prisma, sem relógio implícito, sem dependência de
 * domínio — o fuso e o `now` entram por parâmetro.
 *
 * Pró-rata: `custo mensal × dias ativos ÷ dias do mês`. O dia de início conta;
 * o dia de término não. Os dias são os da OPERAÇÃO (fuso da empresa), nunca os
 * do servidor, que roda em UTC.
 *
 * Limitação conhecida: o 4B ainda não registra quando o projeto foi de fato
 * desativado na Bolten. Enquanto houver vínculo, o projeto é tratado como
 * ativo — a estimativa tende a SUPERESTIMAR o custo de quem foi desativado.
 */

import { dateKeyInTimeZone } from "@backend/lib/shared/dates";

export type BoltenForecastBillingMode =
  | "PER_UNIT_MONTHLY"
  | "PER_CLIENT_MONTHLY";

export interface ForecastMonth {
  /** "YYYY-MM" — competência do mês. */
  competencia: string;
  year: number;
  /** 1–12. */
  month: number;
  daysInMonth: number;
}

export interface ForecastEntitlementInput {
  clientId: string;
  clientName: string;
  featureKey: string;
  quantity: number;
  /** Início da vigência (o dia conta). */
  startedAt: Date;
  /** Fim da vigência (o dia NÃO conta); `null` = em vigor. */
  endedAt: Date | null;
  /** Receita mensal atribuída, congelada no contrato; `null` = não apurada. */
  attributedMonthlyPrice: number | null;
}

export interface ForecastToolInput {
  featureKey: string;
  commercialName: string;
  billingMode: BoltenForecastBillingMode;
  /** Custo de Repasse por unidade, em BRL/mês. */
  unitCostBRL: number;
}

export interface ForecastLine {
  clientId: string;
  clientName: string;
  featureKey: string;
  toolName: string;
  billingMode: BoltenForecastBillingMode;
  /** Usuários (CRM) ou 1 (ferramenta por projeto, contada uma vez). */
  units: number;
  unitCostBRL: number;
  activeDays: number;
  daysInMonth: number;
  forecastCostBRL: number;
  /** `null` quando nenhuma origem tem receita apurada. */
  forecastRevenueBRL: number | null;
  /** Alguma origem sem receita apurada — a receita da linha está incompleta. */
  revenueIncomplete: boolean;
}

export interface MarginEstimate {
  revenueBRL: number | null;
  boltenCostBRL: number;
  otherKnownCostsBRL: number;
  /** `null` quando a receita não foi apurada. */
  marginBRL: number | null;
  /** `null` sem receita ou com receita zero (sem divisão por zero). */
  marginPercent: number | null;
}

export interface ForecastClientRow extends MarginEstimate {
  clientId: string;
  clientName: string;
  lines: ForecastLine[];
  revenueIncomplete: boolean;
}

export interface ForecastTotals {
  /** Só clientes com receita completa. */
  revenueBRL: number;
  /** Todos os clientes. */
  boltenCostBRL: number;
  /** Margem só dos clientes com receita completa. */
  marginBRL: number;
  clientsWithoutRevenue: number;
}

export interface BoltenCostForecast {
  month: ForecastMonth;
  clients: ForecastClientRow[];
  totals: ForecastTotals;
}

function round2(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

function pad2(value: number): string {
  return String(value).padStart(2, "0");
}

/** Dias do mês civil (`month` 1–12) — fevereiro 28/29 pelo calendário. */
export function daysInCalendarMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/** Competência (mês civil) em que `now` cai no fuso da operação. */
export function forecastMonthFor(now: Date, timeZone: string): ForecastMonth {
  const [year, month] = dateKeyInTimeZone(now, timeZone).split("-").map(Number);
  return {
    competencia: `${year}-${pad2(month)}`,
    year,
    month,
    daysInMonth: daysInCalendarMonth(year, month),
  };
}

/**
 * Dias (1..N) do mês em que a vigência esteve ativa, no fuso da operação.
 * Início inclusivo, término exclusivo. Vigência que termina antes de começar
 * (ou fora do mês) devolve vazio.
 */
export function activeDaysOfMonth(
  window: { startedAt: Date; endedAt: Date | null },
  month: ForecastMonth,
  timeZone: string,
): number[] {
  const startKey = dateKeyInTimeZone(window.startedAt, timeZone);
  const endKey = window.endedAt
    ? dateKeyInTimeZone(window.endedAt, timeZone)
    : null;
  const days: number[] = [];
  for (let day = 1; day <= month.daysInMonth; day += 1) {
    const key = `${month.competencia}-${pad2(day)}`;
    if (key < startKey) continue;
    if (endKey !== null && key >= endKey) continue;
    days.push(day);
  }
  return days;
}

/** `mensal × diasAtivos ÷ diasDoMês`, em reais com 2 casas. */
export function prorateMonthlyAmount(
  monthlyBRL: number,
  activeDays: number,
  daysInMonth: number,
): number {
  if (!Number.isFinite(monthlyBRL) || monthlyBRL <= 0) return 0;
  if (daysInMonth <= 0 || activeDays <= 0) return 0;
  return round2((monthlyBRL * Math.min(activeDays, daysInMonth)) / daysInMonth);
}

/**
 * Margem estimada: `receita − custo Bolten − outros custos conhecidos`.
 * Taxa do Mercado Pago NÃO entra (não é calculada nesta etapa). Receita
 * `null` (não apurada) não vira zero: a margem fica `null`.
 */
export function estimateMargin(input: {
  revenueBRL: number | null;
  boltenCostBRL: number;
  otherKnownCostsBRL?: number;
}): MarginEstimate {
  const other = input.otherKnownCostsBRL ?? 0;
  const revenue = input.revenueBRL;
  if (revenue === null) {
    return {
      revenueBRL: null,
      boltenCostBRL: round2(input.boltenCostBRL),
      otherKnownCostsBRL: round2(other),
      marginBRL: null,
      marginPercent: null,
    };
  }
  const marginBRL = round2(revenue - input.boltenCostBRL - other);
  return {
    revenueBRL: round2(revenue),
    boltenCostBRL: round2(input.boltenCostBRL),
    otherKnownCostsBRL: round2(other),
    marginBRL,
    marginPercent: revenue > 0 ? round2((marginBRL / revenue) * 100) : null,
  };
}

/**
 * Previsto do mês por cliente × ferramenta.
 *
 * - CRM (por usuário): cada entitlement contribui `quantity × custo × dias ÷
 *   dias do mês`; as quantidades de origens diferentes somam.
 * - Por projeto: o cliente conta UMA vez por ferramenta, mesmo com várias
 *   origens do entitlement; os dias são a UNIÃO das vigências, para que
 *   origens sobrepostas não cobrem o mesmo dia duas vezes.
 * - Receita: soma do preço atribuído de cada origem, também em pró-rata.
 *
 * Entitlement de ferramenta fora de `tools` é ignorado (não é Bolten).
 */
export function computeBoltenCostForecast(input: {
  month: ForecastMonth;
  timeZone: string;
  tools: readonly ForecastToolInput[];
  entitlements: readonly ForecastEntitlementInput[];
  /** Outros custos conhecidos por cliente (default: 0). */
  otherKnownCostsByClient?: ReadonlyMap<string, number>;
}): BoltenCostForecast {
  const { month, timeZone } = input;
  const toolByKey = new Map(input.tools.map((tool) => [tool.featureKey, tool]));

  const groups = new Map<string, ForecastEntitlementInput[]>();
  for (const entitlement of input.entitlements) {
    if (!toolByKey.has(entitlement.featureKey)) continue;
    const key = `${entitlement.clientId}\u0000${entitlement.featureKey}`;
    const group = groups.get(key);
    if (group) group.push(entitlement);
    else groups.set(key, [entitlement]);
  }

  const linesByClient = new Map<string, ForecastLine[]>();
  for (const group of groups.values()) {
    const tool = toolByKey.get(group[0].featureKey)!;
    const perEntitlementDays = group.map((entitlement) =>
      activeDaysOfMonth(entitlement, month, timeZone),
    );
    if (perEntitlementDays.every((days) => days.length === 0)) continue;

    const unionDays = new Set(perEntitlementDays.flat());
    let units = 0;
    let cost = 0;
    let revenue: number | null = null;
    let revenueIncomplete = false;

    group.forEach((entitlement, index) => {
      const days = perEntitlementDays[index].length;
      if (days === 0) return;
      if (tool.billingMode === "PER_UNIT_MONTHLY") {
        const quantity = Math.max(0, entitlement.quantity);
        units += quantity;
        cost += prorateMonthlyAmount(
          tool.unitCostBRL * quantity,
          days,
          month.daysInMonth,
        );
      }
      if (entitlement.attributedMonthlyPrice === null) {
        revenueIncomplete = true;
      } else {
        revenue =
          (revenue ?? 0) +
          prorateMonthlyAmount(
            entitlement.attributedMonthlyPrice,
            days,
            month.daysInMonth,
          );
      }
    });

    let activeDays = unionDays.size;
    if (tool.billingMode === "PER_CLIENT_MONTHLY") {
      units = 1;
      cost = prorateMonthlyAmount(
        tool.unitCostBRL,
        unionDays.size,
        month.daysInMonth,
      );
    } else {
      // Por usuário, os dias exibidos são os da vigência mais longa.
      activeDays = Math.max(...perEntitlementDays.map((days) => days.length));
    }

    const line: ForecastLine = {
      clientId: group[0].clientId,
      clientName: group[0].clientName,
      featureKey: tool.featureKey,
      toolName: tool.commercialName,
      billingMode: tool.billingMode,
      units,
      unitCostBRL: tool.unitCostBRL,
      activeDays,
      daysInMonth: month.daysInMonth,
      forecastCostBRL: round2(cost),
      forecastRevenueBRL: revenue === null ? null : round2(revenue),
      revenueIncomplete,
    };
    const lines = linesByClient.get(line.clientId) ?? [];
    lines.push(line);
    linesByClient.set(line.clientId, lines);
  }

  const clients: ForecastClientRow[] = [...linesByClient.entries()]
    .map(([clientId, lines]) => {
      lines.sort((a, b) => a.toolName.localeCompare(b.toolName, "pt-BR"));
      const revenueIncomplete = lines.some(
        (line) => line.revenueIncomplete || line.forecastRevenueBRL === null,
      );
      const knownRevenue = lines.reduce<number | null>(
        (total, line) =>
          line.forecastRevenueBRL === null
            ? total
            : (total ?? 0) + line.forecastRevenueBRL,
        null,
      );
      const cost = lines.reduce(
        (total, line) => total + line.forecastCostBRL,
        0,
      );
      // Receita parcial não gera margem: ela subestimaria o resultado.
      const margin = estimateMargin({
        revenueBRL: revenueIncomplete ? null : knownRevenue,
        boltenCostBRL: cost,
        otherKnownCostsBRL: input.otherKnownCostsByClient?.get(clientId) ?? 0,
      });
      return {
        ...margin,
        clientId,
        clientName: lines[0].clientName,
        lines,
        revenueIncomplete,
      };
    })
    .sort((a, b) => a.clientName.localeCompare(b.clientName, "pt-BR"));

  const withRevenue = clients.filter((client) => client.marginBRL !== null);
  return {
    month,
    clients,
    totals: {
      revenueBRL: round2(
        withRevenue.reduce(
          (total, client) => total + (client.revenueBRL ?? 0),
          0,
        ),
      ),
      boltenCostBRL: round2(
        clients.reduce((total, client) => total + client.boltenCostBRL, 0),
      ),
      marginBRL: round2(
        withRevenue.reduce(
          (total, client) => total + (client.marginBRL ?? 0),
          0,
        ),
      ),
      clientsWithoutRevenue: clients.length - withRevenue.length,
    },
  };
}
