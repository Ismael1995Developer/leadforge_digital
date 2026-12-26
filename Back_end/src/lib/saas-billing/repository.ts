/**
 * Persistência das assinaturas SaaS (Feature-015.2).
 *
 * Tudo roda em transação do chamador, sob `pg_advisory_xact_lock` por
 * assinatura: o estado é relido depois da trava, cada evento tem chave de
 * deduplicação e o banco confere de novo as transições legais, o preço do
 * snapshot e a imutabilidade do que já foi cobrado. Não chama provedor, não
 * cria Invoice/Payment e não concede direito: a leitura dos direitos
 * (`loadEffectiveRights`) é quem projeta a assinatura. Falha de uma etapa
 * secundária nunca desfaz a ação principal do cliente.
 */

import { onLoyaltyChargePaid } from "../saas-loyalty/repository";
import { createHash } from "node:crypto";
import type { Prisma, PrismaClient } from "@prisma/client";
import { parseOfferSnapshot } from "../saas-catalog/publication";
import type { AuthorizedOrganizationScope } from "../saas-catalog/scope";
import type { SaasProductKey } from "../saas-catalog/types";
import { onChargePaid, onChargeReversed } from "../saas-referral/hooks";
import {
  applyChargeAdjustments,
  newChargeId,
  restoreChargeAdjustments,
} from "./adjustments";
import { assertNotExempt } from "./exemption-guard";
import { lockSubscription } from "./locks";
import { effectiveSaasBillingMode, type SaasBillingMode } from "./mode";
import { anchorFromFirstStart, firstPeriod, nextPeriod } from "./periods";
import { DEFAULT_BILLING_POLICY, type BillingPolicy } from "./policy";
import {
  addonKeysForRenewal,
  cancelScheduledPlanChange,
  closeChangesOnTerminal,
  endUncoveredAddons,
  settleChangesOnPayment,
} from "./change-hooks";
import {
  assertChargeConsistent,
  priceCharge,
  priceChargeWithAddons,
} from "./pricing";
import {
  isTerminal,
  LIVE_STATUSES,
  nextDueEvent,
  renewalChargeDue,
  transition,
  type RejectReason,
  type SubscriptionEvent,
  type SubscriptionState,
  type TransitionEffect,
} from "./state-machine";
import {
  SaasBillingError,
  type SaasBillingCycle,
  type SaasPricedPackageCode,
} from "./types";
import type { SubscribeInput } from "./validation";
import {
  applyTransitionIfDue,
  evaluateTransitionForRenewal,
  expireLostTransitions,
  expireTransition,
  linkTransitionCharge,
  safeCause,
} from "./version-apply";
import { saasTransaction } from "./transaction";

type Tx = Prisma.TransactionClient;
type EventSource = "provider_webhook" | "job" | "customer" | "admin";

const sha256 = (text: string) =>
  createHash("sha256").update(text).digest("hex");

export { lockSubscription };

function toState(row: {
  status: SubscriptionState["status"];
  suspensionReason: SubscriptionState["suspensionReason"];
  packageCode: SaasPricedPackageCode;
  pendingPackageCode: SaasPricedPackageCode | null;
  currentPeriodStart: Date | null;
  currentPeriodEnd: Date | null;
}): SubscriptionState {
  return {
    status: row.status,
    suspensionReason: row.suspensionReason,
    packageCode: row.packageCode,
    pendingPackageCode: row.pendingPackageCode,
    currentPeriodStart: row.currentPeriodStart,
    currentPeriodEnd: row.currentPeriodEnd,
  };
}

// ---------------------------------------------------------------------------
// Assinar: assinatura pendente + primeira cobrança. Não concede direito.
// ---------------------------------------------------------------------------

export interface CreateIntentInput {
  scope: AuthorizedOrganizationScope;
  holderUserId: string;
  /** Corpo já validado por `subscribeInputSchema` (sem valor, moeda ou desconto). */
  request: SubscribeInput;
  /** Chave que o cliente repete no duplo clique; vira a chave de idempotência. */
  requestKey: string;
  /**
   * Hash da cotação que o titular viu e aceitou (já conferido pelo chamador
   * contra o preço do servidor). Ausente: o hash é calculado aqui.
   */
  consentQuoteHash?: string;
  /** Cupom digitado pelo cliente (Feature-038.3); o servidor valida e aplica. */
  couponCode?: string | null;
  /** Dados curtos do aceite (versão dos termos, emissão) para a trilha. */
  consentMeta?: Record<string, string>;
  now: Date;
  policy?: BillingPolicy;
}

export async function createSubscriptionIntent(
  tx: Tx,
  input: CreateIntentInput,
) {
  const policy = input.policy ?? DEFAULT_BILLING_POLICY;
  const organizationId = input.scope.organizationId;
  const productKey: SaasProductKey = input.request.productKey;
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`saas-sub-intent:${organizationId}:${productKey}`}))`;

  const binding = await tx.saasOrganizationProduct.findFirst({
    where: { organizationId, product: { key: productKey } },
    include: { product: true, offerVersion: true },
  });
  if (!binding) {
    throw new SaasBillingError("NOT_BOUND", "organização sem este produto");
  }
  const version = binding.offerVersion;
  if (!version.limitsApproved || !version.publishedAt) {
    throw new SaasBillingError(
      "VERSION_NOT_PUBLISHED",
      "a versão da oferta não está publicada",
    );
  }

  const idempotencyKey = sha256(
    `saas-subscribe:${organizationId}:${binding.productId}:${input.requestKey}`,
  );
  const existing = await tx.saasSubscription.findUnique({
    where: { idempotencyKey },
    include: { charges: { orderBy: { periodStart: "asc" }, take: 1 } },
  });
  if (existing) {
    if (
      existing.packageCode !== input.request.packageCode ||
      existing.billingCycle !== input.request.billingCycle ||
      (input.consentQuoteHash !== undefined &&
        existing.consentQuoteHash !== input.consentQuoteHash)
    ) {
      throw new SaasBillingError(
        "IDEMPOTENCY_CONFLICT",
        "a mesma chave foi usada com outro pacote ou ciclo",
      );
    }
    return {
      created: false as const,
      subscription: existing,
      charge: existing.charges[0] ?? null,
    };
  }

  const live = await tx.saasSubscription.findFirst({
    where: {
      organizationId,
      productId: binding.productId,
      status: { in: [...LIVE_STATUSES] },
    },
    select: { id: true },
  });
  if (live) {
    throw new SaasBillingError(
      "ALREADY_SUBSCRIBED",
      "já existe assinatura em andamento para este produto",
    );
  }
  // Bug-044: sob o mesmo lock da intenção, para não competir com a concessão.
  await assertNotExempt(tx, {
    organizationId,
    product: { id: binding.productId },
    now: input.now,
  });

  // Preço só do snapshot congelado da versão, no servidor.
  const priced = priceCharge(
    parseOfferSnapshot(version.snapshot),
    input.request.packageCode,
    input.request.billingCycle,
  );
  assertChargeConsistent(priced);
  const period = firstPeriod(input.now, input.request.billingCycle);
  const dueAt = new Date(
    input.now.getTime() + policy.firstChargeDueDays * 24 * 60 * 60 * 1000,
  );
  const quoteHash = sha256(
    JSON.stringify({
      organizationId,
      productId: binding.productId,
      offerVersionId: version.id,
      packageCode: input.request.packageCode,
      billingCycle: input.request.billingCycle,
      amountCents: priced.amountCents,
      currency: priced.currency,
    }),
  );

  const subscription = await tx.saasSubscription.create({
    data: {
      organizationId,
      productId: binding.productId,
      offerVersionId: version.id,
      holderUserId: input.holderUserId,
      packageCode: input.request.packageCode,
      billingCycle: input.request.billingCycle,
      consentQuoteHash: input.consentQuoteHash ?? quoteHash,
      consentAt: input.now,
      idempotencyKey,
    },
  });
  // Feature-038.3: cupom e crédito entram como linhas negativas, só no servidor.
  const chargeId = newChargeId();
  const adjusted = await applyChargeAdjustments(tx, {
    subscriptionId: subscription.id,
    organizationId,
    productKey,
    packageCode: input.request.packageCode,
    billingCycle: input.request.billingCycle,
    priced,
    chargeId,
    couponCode: input.couponCode,
    now: input.now,
  });
  assertChargeConsistent(adjusted.priced);
  const charge = await tx.saasCharge.create({
    data: {
      id: chargeId,
      subscriptionId: subscription.id,
      offerVersionId: version.id,
      organizationId,
      packageCode: input.request.packageCode,
      billingCycle: input.request.billingCycle,
      periodStart: period.start,
      periodEnd: period.end,
      dueAt,
      amountCents: adjusted.priced.amountCents,
      currency: adjusted.priced.currency,
      lines: adjusted.priced.lines.map((line) => ({ ...line })),
    },
  });
  await tx.saasBillingEvent.create({
    data: {
      subscriptionId: subscription.id,
      chargeId: charge.id,
      source: "customer",
      dedupKey: `customer:subscribe:${idempotencyKey}`,
      type: "subscription_requested",
      toStatus: "pending_payment",
      actorUserId: input.holderUserId,
      safeFields: {
        packageCode: input.request.packageCode,
        billingCycle: input.request.billingCycle,
        amountCents: priced.amountCents,
        currency: priced.currency,
        ...(input.consentMeta ?? {}),
      },
    },
  });
  return { created: true as const, subscription, charge };
}

// ---------------------------------------------------------------------------
// Aplicar um evento: trava, relê, transição pura, grava tudo junto.
// ---------------------------------------------------------------------------

export type EventRequest =
  | {
      type: "PAYMENT_CONFIRMED";
      chargeId: string;
      /** Valor que o provedor confirmou; precisa ser igual ao da cobrança. */
      confirmedAmountCents: number;
      confirmedCurrency: string;
    }
  | { type: "REFUND_CONFIRMED"; chargeId?: string }
  | { type: "CHARGEBACK"; chargeId?: string }
  | Exclude<
      SubscriptionEvent,
      | { type: "PAYMENT_CONFIRMED" }
      | { type: "REFUND_CONFIRMED" }
      | { type: "CHARGEBACK" }
    >;

export interface ApplyEventInput {
  subscriptionId: string;
  event: EventRequest;
  now: Date;
  source: EventSource;
  /** Chave única do evento (`provider:eventId`, `job:...`, `cust:...`). */
  dedupKey: string;
  actorUserId?: string | null;
  /** Motivo escrito da decisão humana (obrigatório em `ADMIN_REINSTATE`). */
  reason?: string;
  policy?: BillingPolicy;
}

export type ApplyRejectReason =
  | RejectReason
  | "charge_not_open"
  | "amount_mismatch"
  | "payment_not_evidenced"
  | "charge_not_current"
  | "version_unexplained";

type ReconciliationKind =
  | "payment_after_terminal"
  | "payment_while_cancelling"
  | "payment_blocked_review"
  | "payment_on_closed_charge"
  | "payment_after_period"
  | "payment_not_applied"
  | "amount_mismatch"
  | "unknown_attempt"
  | "unknown_status"
  | "chargeback_review"
  | "partial_refund_review"
  | "non_current_reversal_review"
  | "webhook_processing_failed"
  | "renewal_charge_failed"
  | "addon_not_covered";

const PAYMENT_REJECTION_KIND: Partial<
  Record<ApplyRejectReason, ReconciliationKind>
> = {
  cancellation_pending: "payment_while_cancelling",
  suspension_requires_review: "payment_blocked_review",
  charge_not_open: "payment_on_closed_charge",
  period_already_elapsed: "payment_after_period",
  amount_mismatch: "amount_mismatch",
};

/**
 * Abre uma pendência de conciliação, uma vez por `dedupKey`. Só guarda
 * identificadores e motivo (nunca payload do provedor).
 */
export async function openReconciliationItem(
  tx: Tx,
  item: {
    kind: ReconciliationKind;
    dedupKey: string;
    subscriptionId?: string | null;
    chargeId?: string | null;
    attemptId?: string | null;
    webhookEventId?: string | null;
    detail?: Prisma.InputJsonObject;
  },
): Promise<void> {
  await tx.saasReconciliationItem.createMany({
    data: [
      {
        kind: item.kind,
        dedupKey: item.dedupKey,
        subscriptionId: item.subscriptionId ?? null,
        chargeId: item.chargeId ?? null,
        attemptId: item.attemptId ?? null,
        webhookEventId: item.webhookEventId ?? null,
        detail: item.detail ?? {},
      },
    ],
    skipDuplicates: true,
  });
}

export type ApplyResult =
  | { outcome: "applied"; status: SubscriptionState["status"]; eventId: string }
  | { outcome: "duplicate"; eventId: string }
  | { outcome: "rejected"; reason: ApplyRejectReason; eventId: string };

const EFFECT_KIND: Record<TransitionEffect, string> = {
  package_activated: "subscription_package_activated",
  package_renewed: "subscription_package_renewed",
  package_changed: "subscription_package_changed",
  package_ended: "subscription_package_ended",
  promotion_forfeited: "promotion_forfeited",
};

export async function applySubscriptionEvent(
  tx: Tx,
  input: ApplyEventInput,
): Promise<ApplyResult> {
  const policy = input.policy ?? DEFAULT_BILLING_POLICY;
  await lockSubscription(tx, input.subscriptionId);

  const duplicate = await tx.saasBillingEvent.findUnique({
    where: { dedupKey: input.dedupKey },
    select: { id: true },
  });
  if (duplicate) return { outcome: "duplicate", eventId: duplicate.id };

  const sub = await tx.saasSubscription.findUnique({
    where: { id: input.subscriptionId },
  });
  if (!sub) {
    throw new SaasBillingError(
      "SUBSCRIPTION_NOT_FOUND",
      "assinatura inexistente",
    );
  }
  const state = toState(sub);
  const request = input.event;

  const reject = async (
    reason: ApplyRejectReason,
    chargeId: string | null,
  ): Promise<ApplyResult> => {
    const row = await tx.saasBillingEvent.create({
      data: {
        subscriptionId: sub.id,
        chargeId,
        source: input.source,
        dedupKey: input.dedupKey,
        type: `rejected:${reason}`,
        fromStatus: sub.status,
        toStatus: sub.status,
        actorUserId: input.actorUserId ?? null,
        safeFields: { requested: request.type },
      },
      select: { id: true },
    });
    // Dinheiro que chegou e não foi aplicado nunca some em silêncio: vira
    // pendência de conciliação para um humano decidir. Nada é reativado.
    if (request.type === "PAYMENT_CONFIRMED") {
      await openReconciliationItem(tx, {
        kind: isTerminal(sub.status)
          ? "payment_after_terminal"
          : (PAYMENT_REJECTION_KIND[reason] ?? "payment_not_applied"),
        dedupKey: `recon:${input.dedupKey}`,
        subscriptionId: sub.id,
        chargeId,
        detail: { reason, subscriptionStatus: sub.status },
      });
    }
    // Estorno ou chargeback que não pôde ser aplicado à assinatura (cobrança de
    // período antigo, ou assinatura já terminal): fica o histórico na cobrança
    // e a pendência para um humano. A assinatura atual não é tocada.
    if (
      (request.type === "REFUND_CONFIRMED" || request.type === "CHARGEBACK") &&
      (reason === "charge_not_current" || reason === "terminal")
    ) {
      if (chargeId) {
        await tx.saasCharge.updateMany({
          where: { id: chargeId, status: "paid" },
          data: {
            status:
              request.type === "REFUND_CONFIRMED" ? "refunded" : "charged_back",
          },
        });
        // Feature-038.1: a indicação ligada a esta cobrança não vale mais.
        await onChargeReversed(tx, {
          organizationId: sub.organizationId,
          chargeId,
          now: input.now,
        });
      }
      await openReconciliationItem(tx, {
        kind: "non_current_reversal_review",
        dedupKey: `recon:${input.dedupKey}`,
        subscriptionId: sub.id,
        chargeId,
        detail: {
          reason,
          reversal: request.type,
          subscriptionStatus: sub.status,
        },
      });
      await expireLostTransitions(tx, {
        subscriptionId: sub.id,
        now: input.now,
      });
    }
    return { outcome: "rejected", reason, eventId: row.id };
  };

  // Eventos que citam uma cobrança: ela precisa ser desta assinatura.
  const chargeId =
    "chargeId" in request && request.chargeId ? request.chargeId : null;
  const charge = chargeId
    ? await tx.saasCharge.findFirst({
        where: { id: chargeId, subscriptionId: sub.id },
      })
    : null;
  if (chargeId && !charge) {
    throw new SaasBillingError("CHARGE_NOT_FOUND", "cobrança inexistente");
  }

  let event: SubscriptionEvent;
  if (request.type === "PAYMENT_CONFIRMED") {
    if (!charge) {
      throw new SaasBillingError("CHARGE_NOT_FOUND", "cobrança inexistente");
    }
    if (charge.status !== "open") return reject("charge_not_open", charge.id);
    if (
      request.confirmedAmountCents !== charge.amountCents ||
      request.confirmedCurrency !== charge.currency
    ) {
      return reject("amount_mismatch", charge.id);
    }
    // Sem tentativa aprovada do mesmo valor não há evidência de pagamento: o
    // banco também recusa marcar a cobrança como paga.
    const evidence = await tx.saasPaymentAttempt.count({
      where: {
        chargeId: charge.id,
        status: {
          in: ["approved", "refunded", "partially_refunded", "charged_back"],
        },
        externalId: { not: null },
        amountCents: charge.amountCents,
        currency: charge.currency,
      },
    });
    if (evidence === 0) return reject("payment_not_evidenced", charge.id);
    // Cobrança em outra versão só existe por uma transição agendada que a
    // explique; sem ela o dinheiro não ativa nada (vira pendência).
    if (charge.offerVersionId !== sub.offerVersionId) {
      const explained = await tx.saasVersionTransition.findFirst({
        where: {
          subscriptionId: sub.id,
          chargeId: charge.id,
          status: "scheduled",
          fromVersionId: sub.offerVersionId,
          toVersionId: charge.offerVersionId,
        },
        select: { id: true },
      });
      if (!explained) return reject("version_unexplained", charge.id);
    }
    event = {
      type: "PAYMENT_CONFIRMED",
      charge: {
        packageCode: charge.packageCode,
        periodStart: charge.periodStart,
        periodEnd: charge.periodEnd,
      },
    };
  } else if (
    request.type === "REFUND_CONFIRMED" ||
    request.type === "CHARGEBACK"
  ) {
    // A identidade da cobrança é preservada: só a cobrança do período vigente
    // mexe na assinatura. Qualquer outra vira histórico e conciliação.
    if (charge) {
      const isCurrent =
        sub.currentPeriodStart !== null &&
        sub.currentPeriodEnd !== null &&
        charge.periodStart.getTime() === sub.currentPeriodStart.getTime() &&
        charge.periodEnd.getTime() === sub.currentPeriodEnd.getTime();
      if (!isCurrent) return reject("charge_not_current", charge.id);
    }
    event = { type: request.type };
  } else {
    event = request;
  }

  const result = transition(state, event, input.now, policy);
  if (result.outcome === "rejected") {
    return reject(result.reason, charge?.id ?? null);
  }

  const next = result.next;
  // Cancelamento em atraso (048.4): suspensa e, na mesma transação, encerrada.
  // Isenção de quem paga (048.7): o mesmo encadeamento, até encerrar.
  const lateToSuspended =
    next.status === "suspended" &&
    (state.status === "past_due" || state.status === "read_only");
  const cancelWhileLate =
    (request.type === "CANCEL_REQUESTED" && lateToSuspended) ||
    (request.type === "ADMIN_END" &&
      (lateToSuspended || next.status === "cancel_at_period_end"));
  const finalStatus = cancelWhileLate ? ("ended" as const) : next.status;
  const effects: typeof result.effects = cancelWhileLate
    ? [...result.effects, "package_ended"]
    : result.effects;
  // Reintegração é decisão humana comprovável: autor e motivo gravados antes,
  // e o banco consome a autorização ao reativar (uso único).
  if (event.type === "ADMIN_REINSTATE") {
    const reason = input.reason?.trim() ?? "";
    if (!input.actorUserId || reason.length < 10) {
      throw new SaasBillingError(
        "ADMIN_AUTHORIZATION_REQUIRED",
        "reintegração exige autor e motivo escrito",
      );
    }
    await tx.saasAdminAction.create({
      data: {
        subscriptionId: sub.id,
        action: "reinstate",
        actorUserId: input.actorUserId,
        reason,
      },
    });
  }
  // Complemento ativo que esta cobrança não traz perde o direito, com trilha
  // (o banco também recusa pagar a cobrança com complemento descoberto).
  let uncoveredAddons: string[] = [];
  if (event.type === "PAYMENT_CONFIRMED" && charge) {
    uncoveredAddons = await endUncoveredAddons(tx, {
      subscriptionId: sub.id,
      charge: { periodStart: charge.periodStart, lines: charge.lines },
    });
  }
  // A cobrança paga vem antes: o banco só aceita período novo na assinatura
  // quando a cobrança que o cobre já está paga.
  if (event.type === "PAYMENT_CONFIRMED" && charge) {
    await tx.saasCharge.update({
      where: { id: charge.id },
      data: { status: "paid", paidAt: input.now },
    });
  }
  await tx.saasSubscription.update({
    where: { id: sub.id },
    data: {
      status: next.status,
      suspensionReason: next.suspensionReason,
      packageCode: next.packageCode,
      pendingPackageCode: next.pendingPackageCode,
      currentPeriodStart: next.currentPeriodStart,
      currentPeriodEnd: next.currentPeriodEnd,
    },
  });
  if (cancelWhileLate) {
    await tx.saasSubscription.update({
      where: { id: sub.id },
      data: {
        status: "ended",
        suspensionReason: null,
        pendingPackageCode: null,
      },
    });
  }

  if (charge?.status === "paid") {
    if (event.type === "REFUND_CONFIRMED") {
      await tx.saasCharge.update({
        where: { id: charge.id },
        data: { status: "refunded" },
      });
    } else if (event.type === "CHARGEBACK") {
      await tx.saasCharge.update({
        where: { id: charge.id },
        data: { status: "charged_back" },
      });
    }
    if (event.type === "REFUND_CONFIRMED" || event.type === "CHARGEBACK") {
      // Feature-038.1: cancela a indicação ainda não aprovada (nunca lança).
      await onChargeReversed(tx, {
        organizationId: sub.organizationId,
        chargeId: charge.id,
        now: input.now,
      });
    }
  }
  // O pacote agendado foi zerado sem passar pelo pedido de mudança (ex.:
  // cancelamento da assinatura): o registro do agendamento é fechado.
  if (
    state.pendingPackageCode !== null &&
    next.pendingPackageCode === null &&
    event.type !== "PAYMENT_CONFIRMED" &&
    event.type !== "PLAN_CHANGE_CLEARED"
  ) {
    await cancelScheduledPlanChange(tx, {
      subscriptionId: sub.id,
      now: input.now,
    });
  }
  // Cancelamento pelo titular (048.4): a renovação já aberta não pode mais ser
  // paga (o período seguinte não será cobrado). O crédito e o ciclo de cupom
  // usados nela voltam, uma vez.
  if (
    request.type === "CANCEL_REQUESTED" &&
    next.status === "cancel_at_period_end"
  ) {
    const closing = await tx.saasCharge.findMany({
      where: { subscriptionId: sub.id, status: "open" },
      select: { id: true },
    });
    if (closing.length > 0) {
      await tx.saasCharge.updateMany({
        where: { subscriptionId: sub.id, status: "open" },
        data: { status: "void" },
      });
      await restoreChargeAdjustments(
        tx,
        closing.map((row) => row.id),
      );
    }
  }
  // Fim da assinatura: o que ainda estava aberto não pode ser pago depois,
  // e nada fica agendado nem ativo (o histórico permanece).
  if (isTerminal(finalStatus)) {
    // Feature-038.3: o que estava aberto não foi pago; o crédito e o ciclo de
    // cupom usados nessas cobranças voltam (uma vez: só quem saiu de `open`).
    const closing = await tx.saasCharge.findMany({
      where: { subscriptionId: sub.id, status: "open" },
      select: { id: true },
    });
    await tx.saasCharge.updateMany({
      where: { subscriptionId: sub.id, status: "open" },
      data: { status: event.type === "CHARGE_EXPIRED" ? "expired" : "void" },
    });
    await restoreChargeAdjustments(
      tx,
      closing.map((row) => row.id),
    );
    await closeChangesOnTerminal(tx, {
      subscriptionId: sub.id,
      now: input.now,
    });
  }
  // Cobrança do período paga: o plano e os complementos agendados passam a valer.
  if (event.type === "PAYMENT_CONFIRMED" && charge) {
    await settleChangesOnPayment(tx, {
      subscriptionId: sub.id,
      charge: {
        id: charge.id,
        periodStart: charge.periodStart,
        lines: charge.lines,
      },
      packageChanged: result.effects.includes("package_changed"),
      now: input.now,
    });
    // Feature-038.1: a indicação da organização vira elegível (replay seguro).
    await onChargePaid(tx, {
      organizationId: sub.organizationId,
      chargeId: charge.id,
      now: input.now,
    });
    // Feature-056.1: os marcos de fidelidade que esta cobrança fechou ficam
    // elegíveis (a aprovação e o crédito vêm depois da carência, em outro job).
    await onLoyaltyChargePaid(tx, {
      organizationId: sub.organizationId,
      chargeId: charge.id,
      now: input.now,
    });
    // D32: pagamento antecipado só rola o período financeiro. A versão troca
    // quando o `periodStart` chega: aqui, se o pagamento é tardio; senão, na
    // primeira passagem sob o lock depois da vigência.
    await applyTransitionIfDue(tx, {
      subscriptionId: sub.id,
      now: input.now,
      source: input.source,
    });
  }
  // Cobrança de destino perdida ou assinatura terminal: encerra a transição
  // que ainda não foi aplicada (a aplicada nunca se desfaz).
  await expireLostTransitions(tx, {
    subscriptionId: sub.id,
    now: input.now,
  });

  const row = await tx.saasBillingEvent.create({
    data: {
      subscriptionId: sub.id,
      chargeId: charge?.id ?? null,
      source: input.source,
      dedupKey: input.dedupKey,
      type: event.type.toLowerCase(),
      fromStatus: sub.status,
      toStatus: finalStatus,
      actorUserId: input.actorUserId ?? null,
      safeFields: {
        effects,
        packageCode: next.packageCode,
        pendingPackageCode: next.pendingPackageCode,
        periodEnd: next.currentPeriodEnd?.toISOString() ?? null,
      },
    },
    select: { id: true },
  });
  for (const addonKey of uncoveredAddons) {
    await tx.saasBillingEvent.create({
      data: {
        subscriptionId: sub.id,
        chargeId: charge?.id ?? null,
        source: input.source,
        dedupKey: `${input.dedupKey}:addon-uncovered:${addonKey}`,
        type: "addon_ended_uncovered",
        safeFields: { addonKey },
      },
    });
    await openReconciliationItem(tx, {
      kind: "addon_not_covered",
      dedupKey: `recon:addon_not_covered:${charge?.id}:${addonKey}`,
      subscriptionId: sub.id,
      chargeId: charge?.id ?? null,
      detail: { addonKey, reason: "line_missing_in_paid_charge" },
    });
  }
  for (const effect of effects) {
    await tx.saasGrantEvent.create({
      data: {
        organizationId: sub.organizationId,
        productId: sub.productId,
        kind: EFFECT_KIND[effect],
        payload: {
          subscriptionId: sub.id,
          packageCode: next.packageCode,
          billingEventId: row.id,
        },
      },
    });
  }
  return { outcome: "applied", status: finalStatus, eventId: row.id };
}

// ---------------------------------------------------------------------------
// Rotina periódica (job `saas-assinaturas`): só com SAAS_BILLING_MODE=simulated.
// ---------------------------------------------------------------------------

async function createRenewalCharge(
  tx: Tx,
  subscriptionId: string,
  now: Date,
): Promise<"created" | "exists"> {
  const sub = await tx.saasSubscription.findUniqueOrThrow({
    where: { id: subscriptionId },
    include: { offerVersion: true, product: { select: { key: true } } },
  });
  if (!sub.currentPeriodStart) return "exists";
  const first = await tx.saasCharge.findFirst({
    where: { subscriptionId },
    orderBy: { periodStart: "asc" },
    select: { periodStart: true },
  });
  if (!first) return "exists";
  const period = nextPeriod(
    anchorFromFirstStart(first.periodStart),
    sub.billingCycle as SaasBillingCycle,
    sub.currentPeriodStart,
  );
  const already = await tx.saasCharge.findFirst({
    where: { subscriptionId, periodStart: period.start },
    select: { id: true },
  });
  if (already) return "exists";

  const packageCode = sub.pendingPackageCode ?? sub.packageCode;
  // Pacote do próximo período (pode ser o agendado) e os complementos que
  // seguem ou começam nele, todos pelo preço congelado da versão (D21, D26).
  const addonKeys = await addonKeysForRenewal(
    tx,
    subscriptionId,
    period.start,
    now,
  );

  // Transição de versão agendada para este período (Feature-015.6.3): a
  // renovação sai na versão de destino só se o plano refeito agora ainda vale.
  // O que acontecer, a renovação sai: ou no destino, ou na versão anterior.
  const decision = await evaluateTransitionForRenewal(tx, {
    sub,
    packageCode,
    addonKeys,
    periodStart: period.start,
    now,
  });
  if (decision.kind === "valid") {
    await tx.$executeRaw`SAVEPOINT saas_renewal_destination`;
    try {
      assertChargeConsistent(decision.priced);
      // Bug-048: cupom e crédito valem também quando a renovação sai na versão
      // de destino. Dentro do ponto de salvamento: se a emissão falhar, o
      // ciclo do cupom e o crédito usados aqui voltam com ela.
      const destinationId = newChargeId();
      const destinationAdjusted = await applyChargeAdjustments(tx, {
        subscriptionId,
        organizationId: sub.organizationId,
        productKey: sub.product.key,
        packageCode,
        billingCycle: sub.billingCycle,
        priced: decision.priced,
        chargeId: destinationId,
        now,
      });
      assertChargeConsistent(destinationAdjusted.priced);
      const destination = await tx.saasCharge.create({
        data: {
          id: destinationId,
          subscriptionId,
          offerVersionId: decision.toVersionId,
          organizationId: sub.organizationId,
          packageCode,
          billingCycle: sub.billingCycle,
          periodStart: period.start,
          periodEnd: period.end,
          dueAt: period.start,
          amountCents: destinationAdjusted.priced.amountCents,
          currency: destinationAdjusted.priced.currency,
          lines: destinationAdjusted.priced.lines.map((line) => ({ ...line })),
        },
      });
      await linkTransitionCharge(tx, {
        transitionId: decision.transitionId,
        chargeId: destination.id,
        now,
      });
      // As restrições deferidas também precisam passar AQUI, dentro do ponto
      // de salvamento: uma violação que só apareceria no COMMIT derrubaria a
      // renovação inteira. Depois volta ao modo normal.
      await tx.$executeRaw`SET CONSTRAINTS ALL IMMEDIATE`;
      await tx.$executeRaw`SET CONSTRAINTS ALL DEFERRED`;
      await tx.saasBillingEvent.create({
        data: {
          subscriptionId,
          chargeId: destination.id,
          source: "job",
          dedupKey: `job:renewal-charge:${subscriptionId}:${period.start.toISOString()}`,
          type: "renewal_charge_created",
          safeFields: {
            packageCode,
            amountCents: destinationAdjusted.priced.amountCents,
            periodStart: period.start.toISOString(),
            offerVersionId: decision.toVersionId,
            transitionId: decision.transitionId,
          },
        },
      });
      await tx.$executeRaw`RELEASE SAVEPOINT saas_renewal_destination`;
      return "created";
    } catch (error) {
      // Nada da tentativa fica: volta ao ponto, encerra a transição com motivo
      // e causa SEGURA (código e regra, nunca mensagem, SQL ou pilha) e segue
      // para a renovação na versão anterior.
      await tx.$executeRaw`ROLLBACK TO SAVEPOINT saas_renewal_destination`;
      await tx.$executeRaw`RELEASE SAVEPOINT saas_renewal_destination`;
      await expireTransition(tx, {
        transitionId: decision.transitionId,
        subscriptionId,
        reason: "issue_failed",
        now,
        cause: safeCause(error),
      });
    }
  } else if (decision.kind === "invalid") {
    await expireTransition(tx, {
      transitionId: decision.transitionId,
      subscriptionId,
      reason: decision.reason,
      now,
    });
  }

  const priced = priceChargeWithAddons(
    parseOfferSnapshot(sub.offerVersion.snapshot),
    packageCode,
    sub.billingCycle,
    addonKeys,
  );
  assertChargeConsistent(priced);
  // Feature-038.3: o cupom em andamento e o crédito disponível abatem a renovação.
  const renewalChargeId = newChargeId();
  const adjusted = await applyChargeAdjustments(tx, {
    subscriptionId,
    organizationId: sub.organizationId,
    productKey: sub.product.key,
    packageCode,
    billingCycle: sub.billingCycle,
    priced,
    chargeId: renewalChargeId,
    now,
  });
  assertChargeConsistent(adjusted.priced);
  const charge = await tx.saasCharge.create({
    data: {
      id: renewalChargeId,
      subscriptionId,
      offerVersionId: sub.offerVersionId,
      organizationId: sub.organizationId,
      packageCode,
      billingCycle: sub.billingCycle,
      periodStart: period.start,
      periodEnd: period.end,
      dueAt: period.start,
      amountCents: adjusted.priced.amountCents,
      currency: adjusted.priced.currency,
      lines: adjusted.priced.lines.map((line) => ({ ...line })),
    },
  });
  await tx.saasBillingEvent.create({
    data: {
      subscriptionId,
      chargeId: charge.id,
      source: "job",
      dedupKey: `job:renewal-charge:${subscriptionId}:${period.start.toISOString()}`,
      type: "renewal_charge_created",
      safeFields: {
        packageCode,
        amountCents: adjusted.priced.amountCents,
        periodStart: period.start.toISOString(),
      },
    },
  });
  return "created";
}

export interface CycleStepSummary {
  events: number;
  renewalCharges: number;
}

/** Uma assinatura, uma transação. Reexecutar não duplica evento nem cobrança. */
export async function processSubscriptionCycle(
  tx: Tx,
  subscriptionId: string,
  now: Date,
  policy: BillingPolicy = DEFAULT_BILLING_POLICY,
): Promise<CycleStepSummary> {
  await lockSubscription(tx, subscriptionId);
  const summary: CycleStepSummary = { events: 0, renewalCharges: 0 };

  const initial = await tx.saasSubscription.findUnique({
    where: { id: subscriptionId },
  });
  if (!initial || isTerminal(initial.status)) return summary;

  // Primeira cobrança vencida sem pagamento: a assinatura é abandonada.
  if (initial.status === "pending_payment") {
    const open = await tx.saasCharge.findFirst({
      where: { subscriptionId, status: "open", dueAt: { lte: now } },
      select: { id: true },
    });
    if (open) {
      const result = await applySubscriptionEvent(tx, {
        subscriptionId,
        event: { type: "CHARGE_EXPIRED" },
        now,
        source: "job",
        dedupKey: `job:charge-expired:${open.id}`,
        policy,
      });
      if (result.outcome === "applied") summary.events += 1;
    }
    return summary;
  }

  for (let step = 0; step < 8; step += 1) {
    const row = await tx.saasSubscription.findUniqueOrThrow({
      where: { id: subscriptionId },
    });
    const due = nextDueEvent(toState(row), now, policy);
    if (!due || !row.currentPeriodEnd) break;
    const result = await applySubscriptionEvent(tx, {
      subscriptionId,
      event: due as EventRequest,
      now,
      source: "job",
      dedupKey: `job:${due.type.toLowerCase()}:${subscriptionId}:${row.currentPeriodEnd.toISOString()}`,
      policy,
    });
    if (result.outcome !== "applied") break;
    summary.events += 1;
  }

  // Vigência: a troca de versão não espera cron exato; qualquer passagem sob o
  // lock aplica o que já venceu e está pago, ANTES de precificar a renovação.
  await applyTransitionIfDue(tx, { subscriptionId, now, source: "job" });
  await expireLostTransitions(tx, { subscriptionId, now });

  const current = await tx.saasSubscription.findUniqueOrThrow({
    where: { id: subscriptionId },
  });
  const hasOpen =
    (await tx.saasCharge.count({
      where: { subscriptionId, status: "open" },
    })) > 0;
  if (renewalChargeDue(toState(current), now, hasOpen, policy)) {
    try {
      if ((await createRenewalCharge(tx, subscriptionId, now)) === "created") {
        summary.renewalCharges += 1;
      }
    } catch (error) {
      // Renovação que não pôde ser cobrada não é erro mudo: vira pendência
      // (uma por período). Só erros de regra, que acontecem antes de escrever.
      if (!(error instanceof SaasBillingError)) throw error;
      await openReconciliationItem(tx, {
        kind: "renewal_charge_failed",
        dedupKey: `recon:renewal_charge_failed:${subscriptionId}:${current.currentPeriodEnd?.toISOString() ?? "none"}`,
        subscriptionId,
        detail: { code: error.code, reason: error.message.slice(0, 200) },
      });
    }
  }
  return summary;
}

export interface SubscriptionJobResult {
  mode: SaasBillingMode;
  ran: boolean;
  processed: number;
  events: number;
  renewalCharges: number;
  failures: string[];
}

/**
 * Job `saas-assinaturas`. Com `SAAS_BILLING_MODE` ausente ou diferente de
 * `simulated` não abre transação, não lê e não grava nada. Ainda não está no
 * agendador (`agendador/jobs.ts`) nem tem rota de cron: ligar o relógio é um
 * passo deliberado, depois da 015.3.
 */
export async function runSubscriptionJob(
  db: PrismaClient,
  options: {
    now?: Date;
    mode?: SaasBillingMode;
    policy?: BillingPolicy;
    limit?: number;
    /** Reprocessa só estas assinaturas (operação manual e testes). */
    onlySubscriptionIds?: readonly string[];
  } = {},
): Promise<SubscriptionJobResult> {
  const mode = effectiveSaasBillingMode(options.mode);
  const result: SubscriptionJobResult = {
    mode,
    ran: false,
    processed: 0,
    events: 0,
    renewalCharges: 0,
    failures: [],
  };
  if (mode === "off") return result;

  const now = options.now ?? new Date();
  const candidates = await db.saasSubscription.findMany({
    where: {
      status: { in: [...LIVE_STATUSES] },
      ...(options.onlySubscriptionIds
        ? { id: { in: [...options.onlySubscriptionIds] } }
        : {}),
    },
    select: { id: true },
    orderBy: { updatedAt: "asc" },
    take: options.limit ?? 200,
  });
  result.ran = true;
  for (const { id } of candidates) {
    try {
      const step = await saasTransaction(
        db,
        (tx) => processSubscriptionCycle(tx, id, now, options.policy),
        { timeout: 20_000 },
      );
      result.processed += 1;
      result.events += step.events;
      result.renewalCharges += step.renewalCharges;
    } catch (error) {
      // Uma assinatura com problema não para as outras nem derruba o job.
      result.failures.push(
        `${id}: ${error instanceof Error ? error.name : "erro"}`,
      );
    }
  }
  return result;
}
