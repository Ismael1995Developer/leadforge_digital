/**
 * Apuração mensal do custo Bolten (PR 4D.2) — funções PURAS.
 *
 * Reaproveita a matemática de pró-rata do 4D.1 (`bolten-cost-forecast.ts`):
 * dias da OPERAÇÃO (fuso da empresa), início inclusivo, término exclusivo. A
 * diferença para o previsto ao vivo é que aqui o dia só conta quando a
 * ferramenta estava, ao mesmo tempo:
 *
 *   vigente (entitlement)  ∩  vinculada (ClientIntegration Bolten)
 *                          ∖  projeto DESLIGADO na Bolten
 *
 * Períodos OFF vêm das ações manuais confirmadas (`BoltenProjectAction`
 * APPLIED, via `listBoltenOffPeriods`): o dia do `DEACTIVATE.appliedAt` já é
 * OFF; o do `REACTIVATE.appliedAt` volta a ser ativo — exatamente o
 * início-inclusivo/término-exclusivo de `activeDaysOfMonth`.
 *
 * Nada aqui é contábil: a apuração é analítica. O custo real é a Invoice
 * PAYABLE da competência; `allocateRealCost` só distribui esse total.
 */

import {
  activeDaysOfMonth,
  daysInCalendarMonth,
  forecastMonthFor,
  prorateMonthlyAmount,
  type ForecastMonth,
} from "./bolten-cost-forecast";

export type AccrualBillingMode = "PER_UNIT_MONTHLY" | "PER_CLIENT_MONTHLY";

export interface AccrualWindow {
  /** Início (o dia conta). */
  startedAt: Date;
  /** Fim (o dia NÃO conta); `null` = em aberto. */
  endedAt: Date | null;
  /** Projeto a que a janela pertence (vínculo ou desligamento); opcional. */
  projectId?: string | null;
  /** A janela vem de estimativa (sem evento registrado). */
  estimated?: boolean;
}

export interface AccrualToolInput {
  externalAddonId: string;
  featureKey: string;
  commercialName: string;
  billingMode: AccrualBillingMode;
  /** Custo mensal por unidade em BRL — o valor que será CONGELADO. */
  unitCostBRL: number;
}

export interface AccrualEntitlementInput extends AccrualWindow {
  clientId: string;
  clientName: string;
  featureKey: string;
  quantity: number;
}

export interface AccrualLine {
  clientId: string;
  clientName: string;
  externalAddonId: string;
  featureKey: string;
  toolName: string;
  billingMode: AccrualBillingMode;
  /** CRM: Σ usuários por dia ativo; por projeto: dias ativos. */
  unitDays: number;
  activeDays: number;
  /** Dias vigentes e vinculados em que o projeto estava desligado. */
  offDays: number;
  daysInMonth: number;
  unitCostSnapshot: number;
  forecastAmount: number;
  /** Algum dia contado depende de vínculo estimado (sem evento registrado). */
  linkEstimated: boolean;
}

const COMPETENCE_PATTERN = /^(\d{4})-(0[1-9]|1[0-2])$/;

export function isValidCompetence(value: unknown): value is string {
  return typeof value === "string" && COMPETENCE_PATTERN.test(value);
}

/** Mês civil de uma competência "YYYY-MM". */
export function monthOfCompetence(competence: string): ForecastMonth {
  const match = COMPETENCE_PATTERN.exec(competence);
  if (!match) throw new Error(`Competência inválida: ${competence}`);
  const year = Number(match[1]);
  const month = Number(match[2]);
  return {
    competencia: competence,
    year,
    month,
    daysInMonth: daysInCalendarMonth(year, month),
  };
}

/**
 * Competência a fechar em `now`: o mês ANTERIOR ao de `now` no fuso da
 * operação. Em 01/11/2026 (qualquer hora do dia 1º local) → "2026-10".
 */
export function competenceToClose(now: Date, timeZone: string): string {
  const current = forecastMonthFor(now, timeZone);
  const year = current.month === 1 ? current.year - 1 : current.year;
  const month = current.month === 1 ? 12 : current.month - 1;
  return `${year}-${String(month).padStart(2, "0")}`;
}

function round2(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

/**
 * Apuração do mês: uma linha por cliente × ferramenta com presença no mês.
 *
 * - CRM (por usuário): `unitDays` soma a quantidade de cada entitlement por
 *   dia; origens diferentes somam.
 * - Por projeto: o cliente conta UMA vez por ferramenta, mesmo com várias
 *   origens (combo + avulso) — `unitDays` são os dias da UNIÃO das vigências.
 * - Sem vínculo Bolten no dia, não há custo. Dia OFF não é cobrado, mas é
 *   contado em `offDays` para a tela explicar a diferença.
 */
export function computeBoltenAccruals(input: {
  month: ForecastMonth;
  timeZone: string;
  tools: readonly AccrualToolInput[];
  entitlements: readonly AccrualEntitlementInput[];
  /** Janelas em que o cliente teve vínculo com um projeto Bolten. */
  linkWindowsByClient: ReadonlyMap<string, readonly AccrualWindow[]>;
  /** Janelas em que o projeto do cliente esteve DESLIGADO. */
  offWindowsByClient: ReadonlyMap<string, readonly AccrualWindow[]>;
}): AccrualLine[] {
  const { month, timeZone } = input;
  const toolByKey = new Map(input.tools.map((tool) => [tool.featureKey, tool]));

  const groups = new Map<string, AccrualEntitlementInput[]>();
  for (const entitlement of input.entitlements) {
    if (!toolByKey.has(entitlement.featureKey)) continue;
    const key = `${entitlement.clientId}\u0000${entitlement.featureKey}`;
    const group = groups.get(key);
    if (group) group.push(entitlement);
    else groups.set(key, [entitlement]);
  }

  const lines: AccrualLine[] = [];
  for (const group of groups.values()) {
    const tool = toolByKey.get(group[0].featureKey)!;
    const clientId = group[0].clientId;
    const links = (input.linkWindowsByClient.get(clientId) ?? []).map(
      (window) => ({
        window,
        days: new Set(activeDaysOfMonth(window, month, timeZone)),
      }),
    );
    if (links.every((link) => link.days.size === 0)) continue;
    const offs = (input.offWindowsByClient.get(clientId) ?? []).map(
      (window) => ({
        window,
        days: new Set(activeDaysOfMonth(window, month, timeZone)),
      }),
    );
    // Um desligamento vale para o PROJETO dele; sem projeto informado (dado
    // antigo), vale para qualquer vínculo do cliente.
    const isOff = (projectId: string | null | undefined, day: number) =>
      offs.some(
        (off) =>
          off.days.has(day) &&
          (!off.window.projectId ||
            !projectId ||
            off.window.projectId === projectId),
      );

    const entitledDays = group.map(
      (entitlement) => new Set(activeDaysOfMonth(entitlement, month, timeZone)),
    );

    let activeDays = 0;
    let offDays = 0;
    let unitDays = 0;
    let linkEstimated = false;
    for (let day = 1; day <= month.daysInMonth; day += 1) {
      let units = 0;
      let entitled = false;
      group.forEach((entitlement, index) => {
        if (!entitledDays[index].has(day)) return;
        entitled = true;
        units += Math.max(0, entitlement.quantity);
      });
      const covering = links.filter((link) => link.days.has(day));
      if (!entitled || covering.length === 0) continue;
      const live = covering.filter(
        (link) => !isOff(link.window.projectId, day),
      );
      if (live.length === 0) {
        offDays += 1;
        continue;
      }
      activeDays += 1;
      unitDays += tool.billingMode === "PER_UNIT_MONTHLY" ? units : 1;
      // Só é estimado se NENHUM evento registrado sustenta o dia.
      if (live.every((link) => link.window.estimated)) linkEstimated = true;
    }
    if (activeDays === 0 && offDays === 0) continue;

    lines.push({
      clientId,
      clientName: group[0].clientName,
      externalAddonId: tool.externalAddonId,
      featureKey: tool.featureKey,
      toolName: tool.commercialName,
      billingMode: tool.billingMode,
      unitDays: round2(unitDays),
      activeDays,
      offDays,
      daysInMonth: month.daysInMonth,
      unitCostSnapshot: round2(tool.unitCostBRL),
      forecastAmount: prorateMonthlyAmount(
        tool.unitCostBRL * unitDays,
        1,
        month.daysInMonth,
      ),
      linkEstimated,
    });
  }

  return lines.sort(
    (a, b) =>
      a.clientName.localeCompare(b.clientName, "pt-BR") ||
      a.toolName.localeCompare(b.toolName, "pt-BR") ||
      a.externalAddonId.localeCompare(b.externalAddonId),
  );
}

/** Reais → centavos inteiros (sem erro de ponto flutuante). */
export function toCents(value: number): number {
  return Math.round((value + Number.EPSILON) * 100);
}

export function fromCents(cents: number): number {
  return cents / 100;
}

/**
 * Distribui `totalCents` (o custo REAL da Bolten) entre as linhas, em
 * proporção ao previsto de cada uma, em centavos INTEIROS, de forma que a
 * soma bata EXATAMENTE com o total.
 *
 * Método dos maiores restos: cada linha recebe `⌊total × peso ÷ Σpesos⌋` e os
 * centavos que sobram vão, um a um, para as linhas de maior resto; empate
 * resolvido pela chave em ordem crescente (determinístico). Com Σpesos = 0
 * (previsto zerado), divide por igual entre as linhas pelo mesmo método.
 * Sem linhas, devolve vazio — não há onde alocar.
 */
export function allocateRealCost(
  totalCents: number,
  weights: readonly { key: string; weightCents: number }[],
): Map<string, number> {
  const result = new Map<string, number>();
  if (weights.length === 0) return result;
  if (!Number.isSafeInteger(totalCents) || totalCents < 0) {
    throw new Error("Total real inválido para rateio.");
  }

  let effective = weights.map((w) => ({
    key: w.key,
    weight: Math.max(0, Math.round(w.weightCents)),
  }));
  let sum = effective.reduce((acc, w) => acc + w.weight, 0);
  if (sum === 0) {
    effective = effective.map((w) => ({ key: w.key, weight: 1 }));
    sum = effective.length;
  }
  // Inteiros exatos: o produto total × peso tem de caber em 2^53. Para valores
  // de uma conta mensal (centenas de milhares de reais) sobra ordem de grandeza.
  const maxWeight = Math.max(...effective.map((w) => w.weight));
  if (totalCents * maxWeight > Number.MAX_SAFE_INTEGER) {
    throw new Error("Valores grandes demais para o rateio exato.");
  }

  const parts = effective.map((w) => {
    const numerator = totalCents * w.weight;
    return {
      key: w.key,
      base: Math.floor(numerator / sum),
      remainder: numerator % sum,
    };
  });
  let leftover = totalCents - parts.reduce((acc, p) => acc + p.base, 0);
  const order = [...parts].sort((a, b) =>
    a.remainder === b.remainder
      ? a.key.localeCompare(b.key)
      : b.remainder - a.remainder,
  );
  const extra = new Map<string, number>();
  for (const part of order) {
    if (leftover <= 0) break;
    extra.set(part.key, 1);
    leftover -= 1;
  }
  for (const part of parts) {
    result.set(part.key, part.base + (extra.get(part.key) ?? 0));
  }
  return result;
}

export interface CompetenceComparison {
  forecastBRL: number;
  /** `null` = NÃO conciliado — nunca zero. */
  realBRL: number | null;
  differenceBRL: number | null;
  /** `null` sem real ou com previsto zero (sem divisão por zero). */
  differencePercent: number | null;
}

/** Previsto × real da competência. Sem real conciliado, real é `null`. */
export function compareForecastToReal(
  forecastBRL: number,
  realBRL: number | null,
): CompetenceComparison {
  if (realBRL === null) {
    return {
      forecastBRL: round2(forecastBRL),
      realBRL: null,
      differenceBRL: null,
      differencePercent: null,
    };
  }
  const difference = round2(realBRL - forecastBRL);
  return {
    forecastBRL: round2(forecastBRL),
    realBRL: round2(realBRL),
    differenceBRL: difference,
    differencePercent:
      forecastBRL > 0 ? round2((difference / forecastBRL) * 100) : null,
  };
}
