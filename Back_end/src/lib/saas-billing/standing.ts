/**
 * Projeção da assinatura para o resolvedor de direitos (D2, D25).
 *
 * Só linhas financeiras confiáveis entram: assinatura `pending_payment` ou
 * `abandoned` nunca produz pacote pago. Os direitos seguem o tempo, não só o
 * estado gravado: um job atrasado não estende o acesso, porque o estado
 * efetivo é o mais restritivo entre o gravado e o que a régua já exige.
 *
 * Função pura. Não escreve, não lê banco e não emite cobrança.
 */

import type {
  PackageSubscription,
  PaidStanding,
  SaasProductKey,
} from "../saas-catalog/types";
import { DEFAULT_BILLING_POLICY, type BillingPolicy } from "./policy";
import {
  dayAfterPeriodEnd,
  type SubscriptionState,
  type SubscriptionStatus,
} from "./state-machine";
import type { SaasPricedPackageCode } from "./types";

export interface SubscriptionRow extends SubscriptionState {
  organizationId: string;
  offerVersionId: string;
}

export interface SubscriptionProjection {
  /** Pacote que opera (ou fica só em leitura) agora; null = nenhum. */
  paidPackage: PackageSubscription | null;
  /** D25: houve assinatura paga ativada; a promoção não volta mais. */
  promotionForfeited: boolean;
  /**
   * D2: pacote cujo direito de operar já acabou (suspenso, encerrado,
   * estornado). Seus módulos ficam em leitura e exportação, sem criar.
   */
  endedPackage: SaasPricedPackageCode | null;
}

export const NEVER_PAID_STATUSES: readonly SubscriptionStatus[] = [
  "pending_payment",
  "abandoned",
];
const RANK: Record<string, number> = {
  active: 0,
  past_due: 1,
  read_only: 2,
  suspended: 3,
};

/** Mais restritivo entre o estado gravado e o exigido pelo tempo. */
function overdueStanding(
  row: SubscriptionRow,
  now: Date,
  policy: BillingPolicy,
): "active" | "past_due" | "read_only" | "suspended" {
  const end = row.currentPeriodEnd;
  let timed: "active" | "past_due" | "read_only" | "suspended" = "active";
  if (end && now.getTime() >= end.getTime()) {
    timed = "past_due";
    if (
      now.getTime() >= dayAfterPeriodEnd(end, policy.readOnlyFromDay).getTime()
    ) {
      timed = "read_only";
    }
    if (
      now.getTime() >= dayAfterPeriodEnd(end, policy.suspendedFromDay).getTime()
    ) {
      timed = "suspended";
    }
  }
  const stored = row.status as keyof typeof RANK;
  const storedRank = RANK[stored] ?? 0;
  return storedRank > RANK[timed]
    ? (stored as "past_due" | "read_only" | "suspended")
    : timed;
}

export function projectSubscription(
  row: SubscriptionRow | null,
  productKey: SaasProductKey,
  now: Date,
  policy: BillingPolicy = DEFAULT_BILLING_POLICY,
): SubscriptionProjection {
  if (!row || NEVER_PAID_STATUSES.includes(row.status)) {
    return { paidPackage: null, promotionForfeited: false, endedPackage: null };
  }
  const base = {
    organizationId: row.organizationId,
    productKey,
    offerVersionId: row.offerVersionId,
    packageCode: row.packageCode,
  };
  const forfeited = { promotionForfeited: true };

  if (row.status === "ended" || row.status === "refunded") {
    return { paidPackage: null, ...forfeited, endedPackage: row.packageCode };
  }

  if (row.status === "cancel_at_period_end") {
    const end = row.currentPeriodEnd;
    if (end && now.getTime() < end.getTime()) {
      return {
        paidPackage: {
          ...base,
          standing: "cancel_at_period_end",
          periodEndsAt: end,
        },
        ...forfeited,
        endedPackage: null,
      };
    }
    return { paidPackage: null, ...forfeited, endedPackage: row.packageCode };
  }

  const effective = overdueStanding(row, now, policy);
  if (effective === "suspended") {
    return { paidPackage: null, ...forfeited, endedPackage: row.packageCode };
  }
  const end = row.currentPeriodEnd;
  const standing: PaidStanding = effective === "active" ? "active" : effective;
  const periodEndsAt =
    effective === "past_due" && end
      ? dayAfterPeriodEnd(end, policy.readOnlyFromDay)
      : end;
  return {
    paidPackage: { ...base, standing, periodEndsAt },
    ...forfeited,
    endedPackage: null,
  };
}
