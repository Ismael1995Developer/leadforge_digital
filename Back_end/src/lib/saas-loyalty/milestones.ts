/**
 * Marcos da fidelidade (Feature-056). Regra pura: dado o histórico de cobranças
 * PAGAS de uma organização num produto, quantos meses seguidos em dia ou quantas
 * renovações pagas ela tem.
 *
 * Premissas (decisão conservadora para dinheiro; o dono pode mudar):
 * - só conta cobrança `paid` confirmada (reembolso e chargeback saem da conta);
 * - "mês em dia" = pago até o vencimento (`paidAt <= dueAt`); pagamento atrasado
 *   QUEBRA a sequência (o mês continua pago, mas a sequência recomeça nele);
 * - períodos precisam ser contíguos (o início de um é o fim do anterior, com
 *   tolerância de 1 dia); um buraco quebra a sequência;
 * - cobrança anual vale 12 meses;
 * - "renovação paga" = toda cobrança paga depois da primeira.
 */

const DAY_MS = 24 * 60 * 60 * 1000;
const CONTIGUOUS_TOLERANCE_MS = DAY_MS;

export interface PaidCharge {
  id: string;
  periodStart: Date;
  periodEnd: Date;
  dueAt: Date;
  paidAt: Date;
  billingCycle: "monthly" | "yearly";
}

export const MILESTONE_TYPES = ["CONSECUTIVE_MONTHS", "PAID_RENEWALS"] as const;
export type MilestoneType = (typeof MILESTONE_TYPES)[number];

const monthsOf = (c: PaidCharge) => (c.billingCycle === "yearly" ? 12 : 1);

const onTime = (c: PaidCharge) => c.paidAt.getTime() <= c.dueAt.getTime();

/** Meses pagos em dia, seguidos, terminando na cobrança mais recente. */
export function consecutiveMonths(charges: readonly PaidCharge[]): number {
  const sorted = [...charges].sort(
    (a, b) => a.periodStart.getTime() - b.periodStart.getTime(),
  );
  let streak = 0;
  for (let i = sorted.length - 1; i >= 0; i -= 1) {
    const current = sorted[i]!;
    if (!onTime(current)) {
      // O mês atrasado fecha a sequência: nada além dele conta.
      break;
    }
    const next = sorted[i + 1];
    if (
      next &&
      Math.abs(next.periodStart.getTime() - current.periodEnd.getTime()) >
        CONTIGUOUS_TOLERANCE_MS
    ) {
      break;
    }
    streak += monthsOf(current);
  }
  return streak;
}

/** Cobranças pagas depois da primeira. */
export function paidRenewals(charges: readonly PaidCharge[]): number {
  return Math.max(0, charges.length - 1);
}

export function metricOf(
  type: MilestoneType,
  charges: readonly PaidCharge[],
): number {
  return type === "CONSECUTIVE_MONTHS"
    ? consecutiveMonths(charges)
    : paidRenewals(charges);
}

/** Quantos marcos de `value` cabem na métrica. */
export function milestonesIn(metric: number, value: number): number {
  return value > 0 ? Math.floor(metric / value) : 0;
}

/**
 * Marcos que ESTA cobrança fechou: os que a métrica com ela alcança e a métrica
 * sem ela não alcançava. Quem já tinha o marco antes (ou antes de o programa
 * existir) não o recebe de novo nem retroativamente. Limitado ao máximo por
 * organização.
 */
export function newlyReached(input: {
  type: MilestoneType;
  value: number;
  max: number;
  all: readonly PaidCharge[];
  currentChargeId: string;
}): number[] {
  const before = input.all.filter((c) => c.id !== input.currentChargeId);
  const now = milestonesIn(metricOf(input.type, input.all), input.value);
  const prev = milestonesIn(metricOf(input.type, before), input.value);
  const out: number[] = [];
  for (let n = prev + 1; n <= now && n <= input.max; n += 1) out.push(n);
  return out;
}
