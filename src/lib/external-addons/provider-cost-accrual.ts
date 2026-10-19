/**
 * Apuração mensal do custo de QUALQUER provider (5B.2.2) — funções PURAS.
 *
 * Generaliza a apuração do Bolten (4D.2, `computeBoltenAccruals`, que agora é
 * só um caso deste motor e tem de dar o MESMO centavo — ver o golden). Mesma
 * matemática de pró-rata: dias da OPERAÇÃO (fuso da empresa), início
 * inclusivo, término exclusivo, `custo × unidades·dia ÷ dias do mês`.
 *
 * Um dia conta quando o cliente tinha, ao mesmo tempo, direito ao recurso
 * (entitlement OU teste grátis) e conta vinculada no provider. Dia com a conta
 * DESLIGADA só conta se o perfil do provider disser (`offDaysBillable`).
 *
 * Modos de cobrança:
 *  - PER_UNIT_MONTHLY: Σ unidades × dia (CRM do Bolten: usuários);
 *  - PER_CLIENT_MONTHLY: 1 por dia ativo (ferramenta por projeto);
 *  - MONTHLY_FIXED_WITH_CAPACITY: o cliente paga só a capacidade que USOU
 *    (unidades × dia × plano ÷ teto); a capacidade ociosa fica como OVERHEAD do
 *    provider, nunca rateada entre os clientes;
 *  - MONTHLY_FIXED: 100% overhead — nunca rateado por cliente.
 *
 * Teste grátis (decisão do proprietário): o custo do provider durante o teste
 * ENTRA na apuração e é marcado (`trialDays`, `trialAmount`) — nunca escondido.
 * Sem entitlement no dia, as unidades vêm do add-on congelado na compra; com
 * entitlement, valem as do entitlement (nada é contado duas vezes).
 *
 * Nada aqui é contábil: overhead e linhas são analíticos. O custo real é a
 * conta a pagar da competência; `allocateRealCost` só o distribui.
 */

import type { AccrualLine, AccrualWindow } from "./bolten-cost-accrual";
import {
  activeDaysOfMonth,
  prorateMonthlyAmount,
  type ForecastMonth,
} from "./bolten-cost-forecast";

export type ProviderAccrualBillingMode =
  | "PER_UNIT_MONTHLY"
  | "PER_CLIENT_MONTHLY"
  | "MONTHLY_FIXED_WITH_CAPACITY"
  | "MONTHLY_FIXED";

export const PROVIDER_ACCRUAL_BILLING_MODES: readonly ProviderAccrualBillingMode[] =
  [
    "PER_UNIT_MONTHLY",
    "PER_CLIENT_MONTHLY",
    "MONTHLY_FIXED_WITH_CAPACITY",
    "MONTHLY_FIXED",
  ];

export function isProviderAccrualBillingMode(
  value: string,
): value is ProviderAccrualBillingMode {
  return (PROVIDER_ACCRUAL_BILLING_MODES as readonly string[]).includes(value);
}

export interface ProviderAccrualTool {
  externalAddonId: string;
  featureKey: string;
  commercialName: string;
  billingMode: ProviderAccrualBillingMode;
  /**
   * Custo mensal de UMA unidade em BRL — o valor CONGELADO. Capacidade: plano
   * ÷ teto (`externalAddonUnitCost`); fixo: o plano inteiro.
   */
  unitCostBRL: number;
  /** Plano mensal inteiro em BRL (capacidade e fixo): base do overhead. */
  planMonthlyBRL?: number | null;
  /** Teto do plano (só capacidade). */
  capacityUnits?: number | null;
  /** Add-on ativo no catálogo: plano sem nenhum uso só vira overhead se ativo. */
  active?: boolean;
}

export interface ProviderEntitlementInput extends AccrualWindow {
  clientId: string;
  clientName: string;
  featureKey: string;
  quantity: number;
}

/** Janela do teste grátis com o add-on congelado na compra (`purchase.addons`). */
export type ProviderTrialInput = ProviderEntitlementInput;

export interface ProviderAccrualLine extends Omit<AccrualLine, "billingMode"> {
  billingMode: ProviderAccrualBillingMode;
  /** Dias COBRADOS dentro do teste grátis do cliente. */
  trialDays: number;
  /** Parte do previsto ocorrida no teste grátis, em reais. */
  trialAmount: number;
  /** Teto do plano congelado (capacidade); `null` nos outros modos. */
  capacityUnits: number | null;
}

export interface ProviderOverheadLine {
  externalAddonId: string;
  featureKey: string;
  toolName: string;
  billingMode: Extract<
    ProviderAccrualBillingMode,
    "MONTHLY_FIXED_WITH_CAPACITY" | "MONTHLY_FIXED"
  >;
  /** IDLE_CAPACITY: parte ociosa do plano; FIXED: o plano fixo inteiro. */
  reason: "IDLE_CAPACITY" | "FIXED";
  amount: number;
  /** O uso rateado passou do plano: não sobra ociosidade (overhead zero). */
  overCapacity: boolean;
}

export interface ProviderAccrualResult {
  lines: ProviderAccrualLine[];
  overhead: ProviderOverheadLine[];
}

function round2(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

function cents(value: number): number {
  return Math.round((value + Number.EPSILON) * 100);
}

/** Modos em que a unidade conta (o resto conta 1 por dia). */
function countsUnits(mode: ProviderAccrualBillingMode): boolean {
  return mode === "PER_UNIT_MONTHLY" || mode === "MONTHLY_FIXED_WITH_CAPACITY";
}

export function computeProviderAccruals(input: {
  month: ForecastMonth;
  timeZone: string;
  tools: readonly ProviderAccrualTool[];
  entitlements: readonly ProviderEntitlementInput[];
  /** Testes grátis do mês (sem entitlement ainda). */
  trials?: readonly ProviderTrialInput[];
  /** Janelas em que o cliente teve conta vinculada no provider. */
  linkWindowsByClient: ReadonlyMap<string, readonly AccrualWindow[]>;
  /** Janelas em que a conta do cliente esteve DESLIGADA. */
  offWindowsByClient: ReadonlyMap<string, readonly AccrualWindow[]>;
  /** Do perfil do provider: dia desligado continua custando? */
  offDaysBillable: boolean;
}): ProviderAccrualResult {
  const { month, timeZone } = input;
  const toolByKey = new Map(input.tools.map((tool) => [tool.featureKey, tool]));

  interface Group {
    clientId: string;
    clientName: string;
    featureKey: string;
    entitlements: ProviderEntitlementInput[];
    trials: ProviderTrialInput[];
  }
  const groups = new Map<string, Group>();
  const groupOf = (row: ProviderEntitlementInput): Group | null => {
    const tool = toolByKey.get(row.featureKey);
    if (!tool || tool.billingMode === "MONTHLY_FIXED") return null;
    const key = `${row.clientId}\u0000${row.featureKey}`;
    let group = groups.get(key);
    if (!group) {
      group = {
        clientId: row.clientId,
        clientName: row.clientName,
        featureKey: row.featureKey,
        entitlements: [],
        trials: [],
      };
      groups.set(key, group);
    }
    return group;
  };
  for (const entitlement of input.entitlements) {
    groupOf(entitlement)?.entitlements.push(entitlement);
  }
  for (const trial of input.trials ?? []) groupOf(trial)?.trials.push(trial);

  const lines: ProviderAccrualLine[] = [];
  for (const group of groups.values()) {
    const tool = toolByKey.get(group.featureKey)!;
    const clientId = group.clientId;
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
    // Um desligamento vale para a CONTA dele; sem conta informada (dado
    // antigo), vale para qualquer vínculo do cliente.
    const isOff = (projectId: string | null | undefined, day: number) =>
      offs.some(
        (off) =>
          off.days.has(day) &&
          (!off.window.projectId ||
            !projectId ||
            off.window.projectId === projectId),
      );

    const entitledDays = group.entitlements.map(
      (entitlement) => new Set(activeDaysOfMonth(entitlement, month, timeZone)),
    );
    const trialDaysOf = group.trials.map(
      (trial) => new Set(activeDaysOfMonth(trial, month, timeZone)),
    );

    let activeDays = 0;
    let offDays = 0;
    let unitDays = 0;
    let trialDays = 0;
    let trialUnitDays = 0;
    let linkEstimated = false;
    for (let day = 1; day <= month.daysInMonth; day += 1) {
      let units = 0;
      let entitled = false;
      group.entitlements.forEach((entitlement, index) => {
        if (!entitledDays[index].has(day)) return;
        entitled = true;
        units += Math.max(0, entitlement.quantity);
      });
      let inTrial = false;
      let trialUnits = 0;
      group.trials.forEach((trial, index) => {
        if (!trialDaysOf[index].has(day)) return;
        inTrial = true;
        trialUnits += Math.max(0, trial.quantity);
      });
      // Sem entitlement no dia, o teste grátis dá o direito (e as unidades).
      if (!entitled && inTrial) {
        entitled = true;
        units = trialUnits;
      }
      const covering = links.filter((link) => link.days.has(day));
      if (!entitled || covering.length === 0) continue;
      const live = covering.filter(
        (link) => !isOff(link.window.projectId, day),
      );
      if (live.length === 0) {
        offDays += 1;
        if (!input.offDaysBillable) continue;
      }
      const billing = live.length > 0 ? live : covering;
      const dayUnits = countsUnits(tool.billingMode) ? units : 1;
      activeDays += 1;
      unitDays += dayUnits;
      if (inTrial) {
        trialDays += 1;
        trialUnitDays += dayUnits;
      }
      // Só é estimado se NENHUM evento registrado sustenta o dia.
      if (billing.every((link) => link.window.estimated)) linkEstimated = true;
    }
    if (activeDays === 0 && offDays === 0) continue;

    lines.push({
      clientId,
      clientName: group.clientName,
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
      trialDays,
      trialAmount: prorateMonthlyAmount(
        tool.unitCostBRL * trialUnitDays,
        1,
        month.daysInMonth,
      ),
      capacityUnits:
        tool.billingMode === "MONTHLY_FIXED_WITH_CAPACITY"
          ? (tool.capacityUnits ?? null)
          : null,
    });
  }

  lines.sort(
    (a, b) =>
      a.clientName.localeCompare(b.clientName, "pt-BR") ||
      a.toolName.localeCompare(b.toolName, "pt-BR") ||
      a.externalAddonId.localeCompare(b.externalAddonId),
  );

  return { lines, overhead: computeOverhead(input, lines) };
}

/** Parte do custo do provider que NÃO é de cliente nenhum. */
function computeOverhead(
  input: {
    month: ForecastMonth;
    timeZone: string;
    tools: readonly ProviderAccrualTool[];
    entitlements: readonly ProviderEntitlementInput[];
    trials?: readonly ProviderTrialInput[];
  },
  lines: readonly ProviderAccrualLine[],
): ProviderOverheadLine[] {
  const used = (tool: ProviderAccrualTool) =>
    [...input.entitlements, ...(input.trials ?? [])].some(
      (row) =>
        row.featureKey === tool.featureKey &&
        activeDaysOfMonth(row, input.month, input.timeZone).length > 0,
    );
  const out: ProviderOverheadLine[] = [];
  for (const tool of input.tools) {
    if (tool.billingMode === "MONTHLY_FIXED") {
      if (!tool.active && !used(tool)) continue;
      out.push({
        externalAddonId: tool.externalAddonId,
        featureKey: tool.featureKey,
        toolName: tool.commercialName,
        billingMode: "MONTHLY_FIXED",
        reason: "FIXED",
        amount: round2(tool.planMonthlyBRL ?? tool.unitCostBRL),
        overCapacity: false,
      });
      continue;
    }
    if (tool.billingMode !== "MONTHLY_FIXED_WITH_CAPACITY") continue;
    const own = lines.filter(
      (line) => line.externalAddonId === tool.externalAddonId,
    );
    if (!tool.active && own.length === 0) continue;
    const planCents = cents(
      tool.planMonthlyBRL ?? tool.unitCostBRL * (tool.capacityUnits ?? 0),
    );
    const allocated = own.reduce(
      (sum, line) => sum + cents(line.forecastAmount),
      0,
    );
    out.push({
      externalAddonId: tool.externalAddonId,
      featureKey: tool.featureKey,
      toolName: tool.commercialName,
      billingMode: "MONTHLY_FIXED_WITH_CAPACITY",
      reason: "IDLE_CAPACITY",
      amount: Math.max(0, planCents - allocated) / 100,
      overCapacity: allocated > planCents,
    });
  }
  return out.sort(
    (a, b) =>
      a.toolName.localeCompare(b.toolName, "pt-BR") ||
      a.externalAddonId.localeCompare(b.externalAddonId),
  );
}
