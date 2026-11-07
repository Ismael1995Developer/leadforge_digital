/**
 * Tentativas de pagamento e conciliação (Feature-015.3), só com provedor
 * simulado.
 *
 * - A tentativa é gravada ANTES da chamada externa e leva uma chave de
 *   idempotência: repetir depois de uma falha do provedor é seguro.
 * - A chamada ao provedor nunca acontece dentro de transação de banco.
 * - O estado vem sempre de `getCharge` (releitura), nunca do corpo de um
 *   evento. Um evento fora de ordem ou repetido não regride nada.
 * - Dinheiro que o sistema não pôde aplicar vira pendência de conciliação.
 *   Assinatura terminal nunca é reativada aqui.
 */

import { createHash } from "node:crypto";
import type { Prisma, PrismaClient } from "@prisma/client";
import { effectiveSaasBillingMode, type SaasBillingMode } from "./mode";
import {
  applySubscriptionEvent,
  lockSubscription,
  openReconciliationItem,
} from "./repository";
import type {
  ProviderCharge,
  ProviderPaymentStatus,
  SaasBillingProvider,
} from "./provider/types";
import { isTerminal } from "./state-machine";
import { SaasBillingError } from "./types";
import { saasTransaction } from "./transaction";

type Tx = Prisma.TransactionClient;
type Source = "provider_webhook" | "job";

export type AttemptStatus =
  | "initiated"
  | "pending"
  | "approved"
  | "rejected"
  | "cancelled"
  | "expired"
  | "refunded"
  | "partially_refunded"
  | "charged_back";

/** Espelho das transições que o banco aceita para a tentativa. */
export const ATTEMPT_MOVES: Record<AttemptStatus, readonly AttemptStatus[]> = {
  initiated: ["pending", "approved", "rejected", "cancelled", "expired"],
  pending: ["approved", "rejected", "cancelled", "expired"],
  approved: ["refunded", "partially_refunded", "charged_back"],
  partially_refunded: ["refunded", "charged_back"],
  rejected: [],
  cancelled: [],
  expired: [],
  refunded: [],
  charged_back: [],
};

const sha256 = (text: string) =>
  createHash("sha256").update(text).digest("hex");

function assertSimulated(requested: SaasBillingMode | undefined): void {
  if (effectiveSaasBillingMode(requested) !== "simulated") {
    throw new SaasBillingError(
      "BILLING_DISABLED",
      "cobrança SaaS desligada neste ambiente",
    );
  }
}

// ---------------------------------------------------------------------------
// Iniciar o pagamento de uma cobrança
// ---------------------------------------------------------------------------

export interface StartPaymentInput {
  subscriptionId: string;
  chargeId: string;
  provider: SaasBillingProvider;
  now: Date;
  mode?: SaasBillingMode;
}

export type StartPaymentResult =
  | { outcome: "started"; attemptId: string; status: AttemptStatus }
  | { outcome: "provider_error"; attemptId: string };

export async function startPayment(
  db: PrismaClient,
  input: StartPaymentInput,
): Promise<StartPaymentResult> {
  assertSimulated(input.mode);
  const { provider } = input;

  // 1) grava a tentativa (ou retoma a que está em andamento), sem rede
  const prepared = await saasTransaction(db, async (tx) => {
    await lockSubscription(tx, input.subscriptionId);
    const charge = await tx.saasCharge.findFirst({
      where: { id: input.chargeId, subscriptionId: input.subscriptionId },
      include: { subscription: { select: { status: true } } },
    });
    if (!charge) {
      throw new SaasBillingError("CHARGE_NOT_FOUND", "cobrança inexistente");
    }
    if (charge.status !== "open" || isTerminal(charge.subscription.status)) {
      throw new SaasBillingError("CHARGE_NOT_OPEN", "cobrança não está aberta");
    }
    const inFlight = await tx.saasPaymentAttempt.findFirst({
      where: {
        chargeId: charge.id,
        status: { in: ["initiated", "pending"] },
      },
    });
    if (inFlight) return { attempt: inFlight, charge };
    const sequence = await tx.saasPaymentAttempt.count({
      where: { chargeId: charge.id },
    });
    const attempt = await tx.saasPaymentAttempt.create({
      data: {
        chargeId: charge.id,
        subscriptionId: charge.subscriptionId,
        organizationId: charge.organizationId,
        provider: provider.key,
        idempotencyKey: sha256(`saas-attempt:${charge.id}:${sequence + 1}`),
        amountCents: charge.amountCents,
        currency: charge.currency,
      },
    });
    return { attempt, charge };
  });

  const { attempt, charge } = prepared;
  if (attempt.status === "pending") {
    return { outcome: "started", attemptId: attempt.id, status: "pending" };
  }

  // 2) chamada externa, fora de transação. O valor é o da cobrança congelada.
  let created: ProviderCharge;
  try {
    created = await provider.createCharge({
      chargeId: charge.id,
      amountCents: charge.amountCents,
      currency: "BRL",
      description: `Assinatura SaaS ${charge.id}`,
      idempotencyKey: attempt.idempotencyKey,
      expiresAt: charge.dueAt,
    });
  } catch {
    // Indisponibilidade do provedor: a tentativa fica `initiated` e a
    // repetição reaproveita a mesma chave. Nada do cliente é perdido.
    await db.saasPaymentAttempt.update({
      where: { id: attempt.id },
      data: { failureCode: "provider_unavailable", lastCheckedAt: input.now },
    });
    return { outcome: "provider_error", attemptId: attempt.id };
  }

  // 3) grava o resultado
  const status = await saasTransaction(db, (tx) =>
    applyProviderState(tx, {
      attemptId: attempt.id,
      providerCharge: created,
      now: input.now,
      source: "job",
    }),
  );
  return {
    outcome: "started",
    attemptId: attempt.id,
    status: status.attemptStatus,
  };
}

// ---------------------------------------------------------------------------
// Aplicar o estado que o provedor informou (webhook e conciliação convergem aqui)
// ---------------------------------------------------------------------------

export interface ApplyProviderStateInput {
  attemptId: string;
  providerCharge: ProviderCharge;
  now: Date;
  source: Source;
  webhookEventId?: string | null;
}

export interface ApplyProviderStateResult {
  attemptStatus: AttemptStatus;
  /** Divergência ou situação que exigiu pendência de conciliação. */
  reconciliation: string[];
}

function moveTo(from: AttemptStatus, to: AttemptStatus): AttemptStatus | null {
  return ATTEMPT_MOVES[from].includes(to) ? to : null;
}

export async function applyProviderState(
  tx: Tx,
  input: ApplyProviderStateInput,
): Promise<ApplyProviderStateResult> {
  const first = await tx.saasPaymentAttempt.findUnique({
    where: { id: input.attemptId },
    select: { subscriptionId: true },
  });
  if (!first) {
    throw new SaasBillingError("CHARGE_NOT_FOUND", "tentativa inexistente");
  }
  await lockSubscription(tx, first.subscriptionId);
  const attempt = await tx.saasPaymentAttempt.findUniqueOrThrow({
    where: { id: input.attemptId },
  });
  const provided = input.providerCharge;
  const notes: string[] = [];
  const ref = {
    subscriptionId: attempt.subscriptionId,
    chargeId: attempt.chargeId,
    attemptId: attempt.id,
    webhookEventId: input.webhookEventId ?? null,
  };
  const open = async (
    kind: Parameters<typeof openReconciliationItem>[1]["kind"],
    key: string,
    detail: Prisma.InputJsonObject = {},
  ) => {
    await openReconciliationItem(tx, {
      kind,
      dedupKey: `recon:${kind}:${attempt.id}:${key}`,
      ...ref,
      detail,
    });
    notes.push(kind);
  };

  // O identificador externo é gravado uma vez; outro depois disso é suspeito.
  if (attempt.externalId && attempt.externalId !== provided.externalId) {
    await open("unknown_attempt", provided.externalId, {
      reason: "external_id_changed",
    });
    return { attemptStatus: attempt.status, reconciliation: notes };
  }

  // Divergência entre cobrança e tentativa: nada é aplicado.
  if (
    provided.amountCents !== attempt.amountCents ||
    provided.currency !== attempt.currency
  ) {
    await open(
      "amount_mismatch",
      `${provided.amountCents}:${provided.currency}`,
      {
        expectedCents: attempt.amountCents,
        reportedCents: provided.amountCents,
      },
    );
    await tx.saasPaymentAttempt.update({
      where: { id: attempt.id },
      data: { lastCheckedAt: input.now },
    });
    return { attemptStatus: attempt.status, reconciliation: notes };
  }

  let status: AttemptStatus = attempt.status;
  const set = async (to: AttemptStatus, failureCode?: string) => {
    const next = moveTo(status, to);
    if (!next) return false;
    await tx.saasPaymentAttempt.update({
      where: { id: attempt.id },
      data: {
        status: next,
        externalId: attempt.externalId ?? provided.externalId,
        ...(failureCode ? { failureCode } : {}),
        lastCheckedAt: input.now,
      },
    });
    status = next;
    return true;
  };
  // Primeira resposta do provedor: grava o identificador externo.
  if (!attempt.externalId && status !== "initiated") {
    throw new SaasBillingError("PROVIDER_ERROR", "tentativa sem identificador");
  }

  const reported: ProviderPaymentStatus = provided.status;
  const paymentKey = `provider:${attempt.provider}:payment:${provided.externalId}`;

  switch (reported) {
    case "pending":
      await set("pending");
      break;

    case "approved": {
      if (attempt.status === "initiated" || attempt.status === "pending") {
        await set("approved");
      }
      if (status === "approved") {
        // Mesma chave do webhook e da conciliação: aplicar duas vezes é inócuo.
        await applySubscriptionEvent(tx, {
          subscriptionId: attempt.subscriptionId,
          event: {
            type: "PAYMENT_CONFIRMED",
            chargeId: attempt.chargeId,
            confirmedAmountCents: provided.amountCents,
            confirmedCurrency: provided.currency,
          },
          now: input.now,
          source: input.source === "job" ? "job" : "provider_webhook",
          dedupKey: paymentKey,
        });
      }
      break;
    }

    case "rejected":
      await set("rejected", "provider_rejected");
      break;
    case "cancelled":
      await set("cancelled");
      break;
    case "expired":
      await set("expired");
      break;

    case "refunded":
    case "partially_refunded":
    case "charged_back": {
      // Só faz sentido para um pagamento que o sistema chegou a aplicar.
      if (attempt.status === "initiated" || attempt.status === "pending") {
        await open("payment_not_applied", reported, {
          reason: "reversal_before_approval",
        });
        break;
      }
      if (reported === "partially_refunded") {
        await set("partially_refunded");
        await open("partial_refund_review", String(provided.refundedCents), {
          refundedCents: provided.refundedCents,
        });
        break;
      }
      if (reported === "refunded") {
        await set("refunded");
        await applySubscriptionEvent(tx, {
          subscriptionId: attempt.subscriptionId,
          event: { type: "REFUND_CONFIRMED", chargeId: attempt.chargeId },
          now: input.now,
          source: input.source === "job" ? "job" : "provider_webhook",
          dedupKey: `provider:${attempt.provider}:refund:${provided.externalId}`,
        });
        break;
      }
      await set("charged_back");
      await applySubscriptionEvent(tx, {
        subscriptionId: attempt.subscriptionId,
        event: { type: "CHARGEBACK", chargeId: attempt.chargeId },
        now: input.now,
        source: input.source === "job" ? "job" : "provider_webhook",
        dedupKey: `provider:${attempt.provider}:chargeback:${provided.externalId}`,
      });
      // Decisão sobre o chargeback é humana.
      await open("chargeback_review", provided.externalId);
      break;
    }

    default:
      await open("unknown_status", String(reported));
  }

  if (status === attempt.status) {
    await tx.saasPaymentAttempt.update({
      where: { id: attempt.id },
      data: {
        lastCheckedAt: input.now,
        externalId: attempt.externalId ?? provided.externalId,
      },
    });
  }
  return { attemptStatus: status, reconciliation: notes };
}

// ---------------------------------------------------------------------------
// Conciliação: relê o provedor para as tentativas que ainda podem mudar
// ---------------------------------------------------------------------------

export interface ReconcileSummary {
  checked: number;
  changed: number;
  failures: string[];
}

export async function reconcileAttempts(
  db: PrismaClient,
  options: {
    provider: SaasBillingProvider;
    now: Date;
    mode?: SaasBillingMode;
    limit?: number;
    onlyAttemptIds?: readonly string[];
  },
): Promise<ReconcileSummary> {
  assertSimulated(options.mode);
  const attempts = await db.saasPaymentAttempt.findMany({
    where: {
      provider: options.provider.key,
      status: {
        in: ["initiated", "pending", "approved", "partially_refunded"],
      },
      ...(options.onlyAttemptIds
        ? { id: { in: [...options.onlyAttemptIds] } }
        : {}),
    },
    include: { charge: true },
    orderBy: { lastCheckedAt: { sort: "asc", nulls: "first" } },
    take: options.limit ?? 100,
  });
  const summary: ReconcileSummary = { checked: 0, changed: 0, failures: [] };
  for (const attempt of attempts) {
    try {
      // Chamada externa fora de transação. Sem identificador, retoma a criação
      // com a mesma chave (o provedor devolve a mesma cobrança).
      const provided = attempt.externalId
        ? await options.provider.getCharge(attempt.externalId)
        : await options.provider.createCharge({
            chargeId: attempt.chargeId,
            amountCents: attempt.amountCents,
            currency: "BRL",
            description: `Assinatura SaaS ${attempt.chargeId}`,
            idempotencyKey: attempt.idempotencyKey,
            expiresAt: attempt.charge.dueAt,
          });
      const result = await saasTransaction(db, (tx) =>
        applyProviderState(tx, {
          attemptId: attempt.id,
          providerCharge: provided,
          now: options.now,
          source: "job",
        }),
      );
      summary.checked += 1;
      if (result.attemptStatus !== attempt.status) summary.changed += 1;
    } catch (error) {
      summary.failures.push(
        `${attempt.id}: ${error instanceof SaasBillingError ? error.code : "erro"}`,
      );
    }
  }
  return summary;
}
