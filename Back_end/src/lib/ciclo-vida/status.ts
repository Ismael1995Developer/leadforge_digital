/**
 * Estado do ciclo de vida do cliente — função PURA, sem banco nem relógio.
 * Recebe os fatos (teste, faturas, cliente, negócio, contratos) e o `now`
 * injetado; devolve o estado que a LeadForge deve aplicar. É a única regra:
 * o job, o webhook de pagamento e a correção do CRM chamam esta função.
 */

import { dateKeyInTimeZone } from "@backend/lib/shared/dates";
import {
  DEFAULT_LIFECYCLE_TIMEZONE,
  LIFECYCLE_POLICY,
  LIFECYCLE_STAGE_SLUG,
  type CustomerLifecycleState,
} from "./types";

const DAY_MS = 86_400_000;

export interface LifecycleInvoiceFact {
  status: "PENDING" | "PAID" | "CANCELLED";
  /** Data de vencimento como gravada pelo Financeiro (meia-noite UTC do dia). */
  dueDate: Date;
  paidAt: Date | null;
}

export interface CustomerLifecycleInput {
  now: Date;
  /** Fuso da operação para "que dia é hoje" (CompanyInfo.timezone). */
  timeZone?: string;
  trialEndsAt: Date | null;
  /** Cliente marcado como cancelado ou excluído. */
  clientCancelled: boolean;
  /** Teve contrato e todos estão cancelados (ou expirados). */
  contractsCancelled: boolean;
  /** `lostAt` do negócio quando ele está numa etapa de perda; senão null. */
  dealLostAt: Date | null;
  /** Faturas a receber do cliente, sem as excluídas. */
  invoices: readonly LifecycleInvoiceFact[];
}

function keyToUtcMs(key: string): number {
  const [y, m, d] = key.split("-").map(Number);
  return Date.UTC(y, m - 1, d);
}

/** Soma dias a uma data "YYYY-MM-DD" (aritmética de calendário, sem fuso). */
export function addDaysToDateKey(key: string, days: number): string {
  return new Date(keyToUtcMs(key) + days * DAY_MS).toISOString().slice(0, 10);
}

/**
 * Dias corridos desde o vencimento: 0 no próprio dia, 1 no dia seguinte,
 * negativo antes. O vencimento é a data gravada (UTC); "hoje" é o dia no fuso
 * da operação — o cliente não fica em atraso às 21h do dia do vencimento só
 * porque o servidor já virou o dia em UTC.
 */
export function calendarDaysPastDue(
  dueDate: Date,
  now: Date,
  timeZone: string = DEFAULT_LIFECYCLE_TIMEZONE,
): number {
  const dueKey = dueDate.toISOString().slice(0, 10);
  const todayKey = dateKeyInTimeZone(now, timeZone);
  return Math.round((keyToUtcMs(todayKey) - keyToUtcMs(dueKey)) / DAY_MS);
}

export function computeCustomerLifecycleState(
  input: CustomerLifecycleInput,
): CustomerLifecycleState | null {
  const timeZone = input.timeZone ?? DEFAULT_LIFECYCLE_TIMEZONE;
  const paid = input.invoices.filter((inv) => inv.status === "PAID");
  const pending = input.invoices.filter((inv) => inv.status === "PENDING");

  // Encerrado fica encerrado — exceto se o negócio perdido for pago DEPOIS
  // da perda: pagamento confirmado prevalece. Cliente cancelado no cadastro
  // só volta pela reativação do cadastro (decisão humana).
  const paidAfterLoss =
    input.dealLostAt !== null &&
    paid.some((inv) => inv.paidAt !== null && inv.paidAt > input.dealLostAt!);
  if (
    input.clientCancelled ||
    input.contractsCancelled ||
    (input.dealLostAt !== null && !paidAfterLoss)
  ) {
    return "CANCELLED";
  }

  const worstDaysPastDue = pending.reduce(
    (worst, inv) =>
      Math.max(worst, calendarDaysPastDue(inv.dueDate, input.now, timeZone)),
    Number.NEGATIVE_INFINITY,
  );

  if (paid.length === 0) {
    if (input.trialEndsAt && input.now < input.trialEndsAt) return "TRIAL";
    // Sem cobrança emitida não há o que atrasar: nunca escala sozinho para
    // somente leitura/suspenso sem uma fatura real vencida.
    if (pending.length === 0) {
      return input.trialEndsAt ? "AWAITING_PAYMENT" : null;
    }
    const policy = LIFECYCLE_POLICY.newCustomer;
    if (worstDaysPastDue >= policy.suspendedFromDay) return "SUSPENDED";
    if (worstDaysPastDue >= policy.readOnlyFromDay) return "READ_ONLY";
    return "AWAITING_PAYMENT";
  }

  const policy = LIFECYCLE_POLICY.activeCustomer;
  if (worstDaysPastDue >= policy.suspendedFromDay) return "SUSPENDED";
  if (worstDaysPastDue >= policy.readOnlyFromDay) return "READ_ONLY";
  if (worstDaysPastDue >= policy.graceFromDay) return "GRACE_PERIOD";
  return "ACTIVE";
}

const STATE_BY_SLUG = new Map<string, CustomerLifecycleState>(
  (
    Object.entries(LIFECYCLE_STAGE_SLUG) as [CustomerLifecycleState, string][]
  ).map(([state, slug]) => [slug, state]),
);

/** Estado aplicado hoje, lido da etapa do Deal; `null` fora do ciclo. */
export function lifecycleStateFromStageSlug(
  slug: string | null | undefined,
): CustomerLifecycleState | null {
  return slug ? (STATE_BY_SLUG.get(slug) ?? null) : null;
}

/** Etapas que só o ciclo move (entrar ou sair arrastando é recusado). */
export function isLifecycleManagedSlug(
  slug: string | null | undefined,
): boolean {
  return lifecycleStateFromStageSlug(slug) !== null;
}
