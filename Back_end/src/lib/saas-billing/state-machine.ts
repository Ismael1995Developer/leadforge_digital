/**
 * Máquina de estados da assinatura SaaS (Feature-015.2). Pura: sem banco, sem
 * relógio global e sem provedor. Quem persiste (`repository.ts`) chama
 * `transition` sob trava e grava o resultado; o banco confere de novo as
 * transições legais (migration `…saas_subscription_state_machine`).
 *
 * Garantias:
 * - só `PAYMENT_CONFIRMED` põe a assinatura em `active`; assinatura pendente
 *   nunca concede Plus/Premium;
 * - D25: ativar pagando devolve o efeito `promotion_forfeited`; nenhum outro
 *   caminho encerra a promoção;
 * - estados terminais (`ended`, `refunded`, `abandoned`) nunca reabrem;
 * - estorno é só um evento: a janela e o valor (D4) são decisão de quem chama;
 * - D21: mudança de plano (upgrade ou downgrade entre Plus e Premium) é só
 *   agendada e vale no próximo período, sem proporcionalidade; os direitos do
 *   destino só chegam com a cobrança do destino paga.
 */

import { addCivilDays, commercialDate, commercialMidnight } from "./calendar";
import { DEFAULT_BILLING_POLICY, type BillingPolicy } from "./policy";
import type { SaasPricedPackageCode } from "./types";

export const SUBSCRIPTION_STATUSES = [
  "pending_payment",
  "active",
  "past_due",
  "cancel_at_period_end",
  "read_only",
  "suspended",
  "ended",
  "refunded",
  "abandoned",
] as const;

export type SubscriptionStatus = (typeof SUBSCRIPTION_STATUSES)[number];

export const TERMINAL_STATUSES: readonly SubscriptionStatus[] = [
  "ended",
  "refunded",
  "abandoned",
];

/** Estados em que já houve pagamento confirmado. */
export const PAID_STATUSES: readonly SubscriptionStatus[] = [
  "active",
  "past_due",
  "cancel_at_period_end",
  "read_only",
  "suspended",
];

export const LIVE_STATUSES: readonly SubscriptionStatus[] = [
  "pending_payment",
  ...PAID_STATUSES,
];

export function isTerminal(status: SubscriptionStatus): boolean {
  return TERMINAL_STATUSES.includes(status);
}

/**
 * Por que está suspensa. Só `delinquency` encerra sozinha e reativa com
 * pagamento; `chargeback` e `admin` esperam decisão humana (`ADMIN_REINSTATE`
 * ou estorno). Prioridade: chargeback > admin > delinquency.
 */
export type SuspensionReason = "delinquency" | "chargeback" | "admin";

export interface SubscriptionState {
  status: SubscriptionStatus;
  suspensionReason: SuspensionReason | null;
  packageCode: SaasPricedPackageCode;
  pendingPackageCode: SaasPricedPackageCode | null;
  currentPeriodStart: Date | null;
  currentPeriodEnd: Date | null;
}

/** Cobrança que o evento de pagamento confirma. */
export interface ConfirmedCharge {
  packageCode: SaasPricedPackageCode;
  periodStart: Date;
  periodEnd: Date;
}

export type SubscriptionEvent =
  | { type: "PAYMENT_CONFIRMED"; charge: ConfirmedCharge }
  | { type: "CHARGE_EXPIRED" }
  | { type: "PERIOD_ENDED_UNPAID" }
  | { type: "GRACE_ELAPSED" }
  | { type: "READ_ONLY_ELAPSED" }
  | { type: "SUSPENSION_ELAPSED" }
  | { type: "CANCEL_REQUESTED" }
  | { type: "CANCEL_REVOKED" }
  | { type: "PERIOD_END_REACHED" }
  | { type: "PLAN_CHANGE_SCHEDULED"; to: SaasPricedPackageCode }
  | { type: "PLAN_CHANGE_CLEARED" }
  | { type: "REFUND_CONFIRMED" }
  | { type: "CHARGEBACK" }
  | { type: "ADMIN_SUSPEND" }
  | { type: "ADMIN_REINSTATE" }
  /**
   * Feature-048.7: o Master isenta quem paga e a assinatura encerra na hora.
   * O banco só permite ativa -> cancelamento agendado -> encerrada e atraso ->
   * suspensa -> encerrada; a máquina dá o 1º passo e o repositório encadeia o
   * 2º na MESMA transação. Suspensão por chargeback ou administrativa fica com
   * decisão humana.
   */
  | { type: "ADMIN_END" };

export type SubscriptionEventType = SubscriptionEvent["type"];

/** Efeito de direitos/trilha que o chamador grava junto da transição. */
export type TransitionEffect =
  | "package_activated"
  | "package_renewed"
  | "package_changed"
  | "package_ended"
  | "promotion_forfeited";

export type RejectReason =
  | "terminal"
  | "invalid_transition"
  | "cancellation_pending"
  | "period_already_elapsed"
  | "charge_already_applied"
  | "charge_not_next_period"
  | "charge_package_mismatch"
  | "not_due_yet"
  | "nothing_paid"
  | "already_suspended"
  | "suspension_requires_review"
  | "manual_review_required"
  | "not_a_change"
  | "already_scheduled"
  | "nothing_scheduled";

export type TransitionResult =
  | {
      outcome: "applied";
      next: SubscriptionState;
      effects: TransitionEffect[];
    }
  | { outcome: "rejected"; reason: RejectReason };

function rejected(reason: RejectReason): TransitionResult {
  return { outcome: "rejected", reason };
}

function applied(
  state: SubscriptionState,
  patch: Partial<SubscriptionState>,
  effects: TransitionEffect[] = [],
): TransitionResult {
  return { outcome: "applied", next: { ...state, ...patch }, effects };
}

/** Meia-noite comercial de D+n, sendo D o dia em que o período pago termina. */
export function dayAfterPeriodEnd(periodEnd: Date, days: number): Date {
  return commercialMidnight(addCivilDays(commercialDate(periodEnd), days));
}

/** Início da janela em que a cobrança de renovação passa a existir. */
export function renewalWindowStart(
  periodEnd: Date,
  policy: BillingPolicy = DEFAULT_BILLING_POLICY,
): Date {
  return dayAfterPeriodEnd(periodEnd, -policy.renewalLeadDays);
}

const REFUNDABLE: readonly SubscriptionStatus[] = PAID_STATUSES;

export function transition(
  state: SubscriptionState,
  event: SubscriptionEvent,
  now: Date,
  policy: BillingPolicy = DEFAULT_BILLING_POLICY,
): TransitionResult {
  if (isTerminal(state.status)) return rejected("terminal");
  const end = state.currentPeriodEnd;

  switch (event.type) {
    case "PAYMENT_CONFIRMED": {
      const charge = event.charge;
      if (state.status === "cancel_at_period_end") {
        return rejected("cancellation_pending");
      }
      // Pagamento não levanta chargeback nem suspensão administrativa.
      if (
        state.status === "suspended" &&
        state.suspensionReason !== "delinquency"
      ) {
        return rejected("suspension_requires_review");
      }
      if (charge.periodEnd.getTime() <= now.getTime()) {
        return rejected("period_already_elapsed");
      }
      if (state.status === "pending_payment") {
        return applied(
          state,
          {
            status: "active",
            suspensionReason: null,
            packageCode: charge.packageCode,
            pendingPackageCode: null,
            currentPeriodStart: charge.periodStart,
            currentPeriodEnd: charge.periodEnd,
          },
          ["package_activated", "promotion_forfeited"],
        );
      }
      if (!end || !state.currentPeriodStart)
        return rejected("invalid_transition");
      if (charge.periodStart.getTime() <= state.currentPeriodStart.getTime()) {
        return rejected("charge_already_applied");
      }
      if (charge.periodStart.getTime() !== end.getTime()) {
        return rejected("charge_not_next_period");
      }
      const changes =
        state.pendingPackageCode !== null &&
        charge.packageCode === state.pendingPackageCode;
      if (!changes && charge.packageCode !== state.packageCode) {
        return rejected("charge_package_mismatch");
      }
      return applied(
        state,
        {
          status: "active",
          suspensionReason: null,
          packageCode: charge.packageCode,
          pendingPackageCode: changes ? null : state.pendingPackageCode,
          currentPeriodStart: charge.periodStart,
          currentPeriodEnd: charge.periodEnd,
        },
        changes ? ["package_renewed", "package_changed"] : ["package_renewed"],
      );
    }

    case "CHARGE_EXPIRED":
      return state.status === "pending_payment"
        ? applied(state, { status: "abandoned" })
        : rejected("invalid_transition");

    case "PERIOD_ENDED_UNPAID":
      if (state.status !== "active" || !end)
        return rejected("invalid_transition");
      return now.getTime() >= end.getTime()
        ? applied(state, { status: "past_due" })
        : rejected("not_due_yet");

    case "GRACE_ELAPSED":
      if (state.status !== "past_due" || !end)
        return rejected("invalid_transition");
      return now.getTime() >=
        dayAfterPeriodEnd(end, policy.readOnlyFromDay).getTime()
        ? applied(state, { status: "read_only" })
        : rejected("not_due_yet");

    case "READ_ONLY_ELAPSED":
      if (state.status !== "read_only" || !end)
        return rejected("invalid_transition");
      return now.getTime() >=
        dayAfterPeriodEnd(end, policy.suspendedFromDay).getTime()
        ? applied(state, {
            status: "suspended",
            suspensionReason: "delinquency",
          })
        : rejected("not_due_yet");

    case "SUSPENSION_ELAPSED":
      if (state.status !== "suspended" || !end)
        return rejected("invalid_transition");
      // Chargeback e suspensão administrativa nunca encerram sozinhos.
      if (state.suspensionReason !== "delinquency") {
        return rejected("manual_review_required");
      }
      return now.getTime() >=
        dayAfterPeriodEnd(
          end,
          policy.suspendedFromDay + policy.endAfterSuspensionDays,
        ).getTime()
        ? applied(
            state,
            {
              status: "ended",
              suspensionReason: null,
              pendingPackageCode: null,
            },
            ["package_ended"],
          )
        : rejected("not_due_yet");

    case "CANCEL_REQUESTED":
      if (state.status === "pending_payment") {
        return applied(state, { status: "abandoned" });
      }
      if (state.status === "active") {
        return applied(state, {
          status: "cancel_at_period_end",
          pendingPackageCode: null,
        });
      }
      // Em atraso (Feature-048.4): não há período pago a preservar. O banco só
      // permite atraso -> suspensa -> encerrada; a máquina dá o primeiro passo
      // e o repositório encadeia o segundo na MESMA transação.
      if (state.status === "past_due" || state.status === "read_only") {
        return applied(state, {
          status: "suspended",
          suspensionReason: "delinquency",
          pendingPackageCode: null,
        });
      }
      // Já suspensa por inadimplência: encerra. Chargeback e suspensão
      // administrativa continuam com decisão humana.
      if (
        state.status === "suspended" &&
        state.suspensionReason === "delinquency"
      ) {
        return applied(
          state,
          {
            status: "ended",
            suspensionReason: null,
            pendingPackageCode: null,
          },
          ["package_ended"],
        );
      }
      return rejected("invalid_transition");

    case "CANCEL_REVOKED":
      if (state.status !== "cancel_at_period_end" || !end) {
        return rejected("invalid_transition");
      }
      return now.getTime() < end.getTime()
        ? applied(state, { status: "active" })
        : rejected("period_already_elapsed");

    case "PERIOD_END_REACHED":
      if (state.status !== "cancel_at_period_end" || !end) {
        return rejected("invalid_transition");
      }
      return now.getTime() >= end.getTime()
        ? applied(state, { status: "ended", pendingPackageCode: null }, [
            "package_ended",
          ])
        : rejected("not_due_yet");

    case "PLAN_CHANGE_SCHEDULED": {
      if (state.status !== "active") return rejected("invalid_transition");
      if (event.to === state.packageCode) return rejected("not_a_change");
      if (state.pendingPackageCode === event.to) {
        return rejected("already_scheduled");
      }
      // Vale para a cobrança do próximo período; um agendamento diferente
      // substitui o anterior (o histórico fica no registro da mudança).
      return applied(state, { pendingPackageCode: event.to });
    }

    case "PLAN_CHANGE_CLEARED":
      return state.pendingPackageCode === null
        ? rejected("nothing_scheduled")
        : applied(state, { pendingPackageCode: null });

    case "REFUND_CONFIRMED":
      if (state.status === "pending_payment") return rejected("nothing_paid");
      return REFUNDABLE.includes(state.status)
        ? applied(
            state,
            {
              status: "refunded",
              suspensionReason: null,
              pendingPackageCode: null,
            },
            ["package_ended"],
          )
        : rejected("invalid_transition");

    case "CHARGEBACK":
      if (state.status === "pending_payment") return rejected("nothing_paid");
      // Chargeback manda sobre qualquer outro motivo de suspensão.
      if (state.status === "suspended") {
        return state.suspensionReason === "chargeback"
          ? rejected("already_suspended")
          : applied(state, { suspensionReason: "chargeback" });
      }
      return PAID_STATUSES.includes(state.status)
        ? applied(state, {
            status: "suspended",
            suspensionReason: "chargeback",
          })
        : rejected("invalid_transition");

    case "ADMIN_SUSPEND":
      if (state.status === "suspended") {
        return state.suspensionReason === "delinquency"
          ? applied(state, { suspensionReason: "admin" })
          : rejected("already_suspended");
      }
      return [
        "active",
        "past_due",
        "read_only",
        "cancel_at_period_end",
      ].includes(state.status)
        ? applied(state, { status: "suspended", suspensionReason: "admin" })
        : rejected("invalid_transition");

    case "ADMIN_END":
      switch (state.status) {
        case "active":
          return applied(state, {
            status: "cancel_at_period_end",
            pendingPackageCode: null,
          });
        case "cancel_at_period_end":
          return applied(state, { status: "ended", pendingPackageCode: null }, [
            "package_ended",
          ]);
        case "past_due":
        case "read_only":
          return applied(state, {
            status: "suspended",
            suspensionReason: "delinquency",
            pendingPackageCode: null,
          });
        case "suspended":
          return state.suspensionReason === "delinquency"
            ? applied(
                state,
                {
                  status: "ended",
                  suspensionReason: null,
                  pendingPackageCode: null,
                },
                ["package_ended"],
              )
            : rejected("manual_review_required");
        default:
          return rejected("invalid_transition");
      }

    case "ADMIN_REINSTATE":
      // Decisão humana: levanta chargeback ou suspensão administrativa. Se o
      // período já acabou, o relógio devolve a assinatura à régua.
      return state.status === "suspended" &&
        state.suspensionReason !== "delinquency"
        ? applied(state, { status: "active", suspensionReason: null })
        : rejected("invalid_transition");
  }
}

/**
 * Próximo evento que o tempo, sozinho, tornou devido. O job aplica um por vez
 * (cada um com a sua chave) até não sobrar nenhum: um job atrasado alcança a
 * régua inteira sem pular etapa.
 */
export function nextDueEvent(
  state: SubscriptionState,
  now: Date,
  policy: BillingPolicy = DEFAULT_BILLING_POLICY,
): SubscriptionEvent | null {
  const candidates: Partial<Record<SubscriptionStatus, SubscriptionEvent>> = {
    active: { type: "PERIOD_ENDED_UNPAID" },
    past_due: { type: "GRACE_ELAPSED" },
    read_only: { type: "READ_ONLY_ELAPSED" },
    suspended: { type: "SUSPENSION_ELAPSED" },
    cancel_at_period_end: { type: "PERIOD_END_REACHED" },
  };
  const candidate = candidates[state.status];
  if (!candidate) return null;
  // Suspensão por chargeback ou administrativa não tem prazo automático.
  if (
    state.status === "suspended" &&
    state.suspensionReason !== "delinquency"
  ) {
    return null;
  }
  const result = transition(state, candidate, now, policy);
  return result.outcome === "applied" ? candidate : null;
}

/** Eventos de tempo devidos agora, em ordem, com o estado depois de cada um. */
export function settleDueEvents(
  state: SubscriptionState,
  now: Date,
  policy: BillingPolicy = DEFAULT_BILLING_POLICY,
): { events: SubscriptionEvent[]; final: SubscriptionState } {
  const events: SubscriptionEvent[] = [];
  let current = state;
  for (let i = 0; i < SUBSCRIPTION_STATUSES.length; i += 1) {
    const event = nextDueEvent(current, now, policy);
    if (!event) break;
    const result = transition(current, event, now, policy);
    if (result.outcome !== "applied") break;
    events.push(event);
    current = result.next;
  }
  return { events, final: current };
}

/**
 * Há cobrança de renovação a criar? Só para quem ainda pode pagar o próximo
 * período: ativo (dentro da janela), em atraso, leitura ou suspenso. Quem
 * cancelou, encerrou ou nem pagou o primeiro período não recebe renovação.
 */
export function renewalChargeDue(
  state: SubscriptionState,
  now: Date,
  hasOpenCharge: boolean,
  policy: BillingPolicy = DEFAULT_BILLING_POLICY,
): boolean {
  if (hasOpenCharge || !state.currentPeriodEnd) return false;
  if (
    !["active", "past_due", "read_only", "suspended"].includes(state.status)
  ) {
    return false;
  }
  return (
    now.getTime() >=
    renewalWindowStart(state.currentPeriodEnd, policy).getTime()
  );
}
