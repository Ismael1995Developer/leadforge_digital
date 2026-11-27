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
import { notifyLegisproAfterSettlement } from "../saas-legispro-bridge/after-settlement";
import { notifyBillingAfterChange } from "./mail";
import { notifySubscribeAfterSettlement } from "../tracking/saas-subscribe";
import type { Prisma, PrismaClient } from "@prisma/client";
import { effectiveSaasBillingMode, type SaasBillingMode } from "./mode";
import {
  applySubscriptionEvent,
  lockSubscription,
  openReconciliationItem,
} from "./repository";
import type {
  CreateProviderChargeInput,
  ProviderCharge,
  ProviderPaymentStatus,
  SaasBillingProvider,
} from "./provider/types";
import { assertNotExempt } from "./exemption-guard";
import { isTerminal } from "./state-machine";
import {
  attemptReferenceFor,
  isOneOffMethod,
  type SaasPaymentMethodCode,
} from "./payment-method";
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
  if (effectiveSaasBillingMode(requested) === "off") {
    throw new SaasBillingError(
      "BILLING_DISABLED",
      "cobrança SaaS desligada neste ambiente",
    );
  }
}

/** Para onde o titular volta depois de autorizar a cobrança no provedor. */
export function defaultCheckoutBackUrl(
  env: Readonly<Record<string, string | undefined>> = process.env,
  productKey: string = "leadforge_flow",
): string {
  const base = (env.SAAS_CHECKOUT_BACK_URL || env.NEXT_PUBLIC_BASE_URL || "")
    .trim()
    .replace(/\/+$/, "");
  if (env.SAAS_CHECKOUT_BACK_URL) return base;
  if (!base) return "";
  // Feature-029.5: o titular do Legispro volta para a área do titular dele,
  // não para o Flow.
  return productKey === "erp_juridico"
    ? `${base}/conta/plano?produto=erp_juridico&retorno=mercadopago`
    : `${base}/flow/plano?retorno=mercadopago`;
}

/**
 * Entrada da criação da cobrança no provedor. Para provedor recorrente (Mercado
 * Pago) inclui o que ele precisa: ordem do período, ciclo, e-mail do titular
 * (só vai ao provedor), referência da assinatura SaaS e a assinatura já criada
 * lá, quando há. O valor é sempre o da cobrança congelada.
 */
export async function buildProviderChargeInput(
  db: PrismaClient,
  provider: SaasBillingProvider,
  charge: {
    id: string;
    subscriptionId: string;
    amountCents: number;
    dueAt: Date;
    periodStart: Date;
  },
  idempotencyKey: string,
  backUrl: string,
  method: SaasPaymentMethodCode = "credit_card",
  now?: Date,
): Promise<CreateProviderChargeInput> {
  const base: CreateProviderChargeInput = {
    chargeId: charge.id,
    amountCents: charge.amountCents,
    currency: "BRL",
    description: `Assinatura SaaS ${charge.id}`,
    idempotencyKey,
    expiresAt: charge.dueAt,
    method,
    ...(now ? { now } : {}),
  };
  if (!provider.recurring) return base;
  const subscription = await db.saasSubscription.findUniqueOrThrow({
    where: { id: charge.subscriptionId },
    select: {
      id: true,
      billingCycle: true,
      holderUserId: true,
      externalProvider: true,
      externalSubscriptionId: true,
    },
  });
  const holder = await db.user.findUnique({
    where: { id: subscription.holderUserId },
    select: { email: true },
  });
  if (!holder?.email || !backUrl) {
    throw new SaasBillingError(
      "PROVIDER_ERROR",
      "faltam dados do titular para a cobrança recorrente",
    );
  }
  if (isOneOffMethod(method)) {
    // Pix e débito: cobrança avulsa, sem assinatura no provedor.
    if (!holder?.email || !backUrl) {
      throw new SaasBillingError(
        "PROVIDER_ERROR",
        "faltam dados do titular para a cobrança",
      );
    }
    return {
      ...base,
      oneOff: {
        reference: attemptReferenceFor(idempotencyKey, method),
        payerEmail: holder.email,
        backUrl,
      },
    };
  }
  const subscriptionRef =
    subscription.externalProvider === provider.key
      ? subscription.externalSubscriptionId
      : null;
  const periodOrdinal = await periodOrdinalFor(
    db,
    charge.subscriptionId,
    charge.id,
    subscriptionRef,
  );
  return {
    ...base,
    recurring: {
      subscriptionRef,
      periodOrdinal,
      cycle: subscription.billingCycle === "yearly" ? "yearly" : "monthly",
      payerEmail: holder.email,
      externalReference: subscription.id,
      backUrl,
    },
  };
}

/**
 * Ordem do período DENTRO da assinatura do provedor (o N-ésimo débito dela).
 * Assinatura nova (inclusive depois de trocar de forma de pagamento e voltar
 * ao cartão) começa em 1; as seguintes contam as cobranças que já têm tentativa
 * nessa mesma assinatura.
 */
async function periodOrdinalFor(
  db: PrismaClient,
  subscriptionId: string,
  chargeId: string,
  subscriptionRef: string | null,
): Promise<number> {
  if (!subscriptionRef) return 1;
  const prefix = `pa:${subscriptionRef}:`;
  const attempts = await db.saasPaymentAttempt.findMany({
    where: { subscriptionId, externalId: { startsWith: prefix } },
    select: { chargeId: true, externalId: true },
  });
  const mine = attempts.find((a) => a.chargeId === chargeId);
  if (mine?.externalId) {
    const ordinal = Number(mine.externalId.slice(prefix.length));
    if (Number.isInteger(ordinal) && ordinal >= 1) return ordinal;
  }
  return new Set(attempts.map((a) => a.chargeId)).size + 1;
}

/** Grava, uma vez, o vínculo com a assinatura criada no provedor. */
async function rememberProviderSubscription(
  db: PrismaClient,
  subscriptionId: string,
  provider: SaasBillingProvider,
  created: ProviderCharge,
): Promise<void> {
  if (!created.subscriptionRef) return;
  await db.saasSubscription.updateMany({
    where: { id: subscriptionId, externalSubscriptionId: null },
    data: {
      externalProvider: provider.key,
      externalSubscriptionId: created.subscriptionRef,
    },
  });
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
  /** Retorno do titular ao `/flow` (provedor recorrente). */
  backUrl?: string;
  /** Forma de pagamento. Ausente = a da assinatura (padrão: cartão recorrente). */
  method?: SaasPaymentMethodCode;
}

export type StartPaymentResult =
  | {
      outcome: "started";
      attemptId: string;
      status: AttemptStatus;
      /** Link para autorizar a cobrança no provedor (só na criação). */
      checkoutUrl?: string;
      method?: SaasPaymentMethodCode;
    }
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
      include: {
        subscription: {
          select: { status: true, paymentMethod: true, productId: true },
        },
      },
    });
    if (!charge) {
      throw new SaasBillingError("CHARGE_NOT_FOUND", "cobrança inexistente");
    }
    if (charge.status !== "open" || isTerminal(charge.subscription.status)) {
      throw new SaasBillingError("CHARGE_NOT_OPEN", "cobrança não está aberta");
    }
    // Bug-044: cobrança aberta antes da isenção não vira tentativa de pagamento.
    await assertNotExempt(tx, {
      organizationId: charge.organizationId,
      product: { id: charge.subscription.productId },
      now: input.now,
    });
    const method: SaasPaymentMethodCode =
      input.method ?? charge.subscription.paymentMethod;
    const inFlight = await tx.saasPaymentAttempt.findFirst({
      where: {
        chargeId: charge.id,
        status: { in: ["initiated", "pending"] },
      },
    });
    const stillValid =
      inFlight != null &&
      inFlight.paymentMethod === method &&
      !(
        inFlight.expiresAt &&
        inFlight.expiresAt.getTime() <= input.now.getTime()
      );
    if (inFlight && stillValid) {
      return { attempt: inFlight, charge, method, superseded: null };
    }
    // Outra forma de pagamento com tentativa em andamento: a antiga é
    // cancelada aqui e no provedor (depois do commit); nasce a nova.
    let superseded: {
      externalId: string | null;
      idempotencyKey: string;
      amountCents: number;
    } | null = null;
    if (inFlight) {
      await tx.saasPaymentAttempt.update({
        where: { id: inFlight.id },
        data: {
          status: "cancelled",
          failureCode:
            inFlight.paymentMethod === method
              ? "link_expired"
              : "method_changed",
        },
      });
      superseded = {
        externalId: inFlight.externalId,
        idempotencyKey: inFlight.idempotencyKey,
        amountCents: inFlight.amountCents,
      };
    }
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
        paymentMethod: method,
      },
    });
    return { attempt, charge, method, superseded };
  });

  const { attempt, charge, method, superseded } = prepared;
  if (superseded?.externalId && provider.cancelCharge) {
    // Melhor esforço: se falhar, um pagamento tardio da tentativa antiga vira
    // pendência de conciliação (nunca é ignorado em silêncio).
    await provider
      .cancelCharge(superseded.externalId, superseded.idempotencyKey, {
        amountCents: superseded.amountCents,
      })
      .catch(() => undefined);
  }
  if (attempt.status === "pending") {
    return {
      outcome: "started",
      attemptId: attempt.id,
      status: "pending",
      method,
    };
  }

  // 2) chamada externa, fora de transação. O valor é o da cobrança congelada.
  let created: ProviderCharge;
  try {
    created = await provider.createCharge(
      await buildProviderChargeInput(
        db,
        provider,
        charge,
        attempt.idempotencyKey,
        input.backUrl ?? defaultCheckoutBackUrl(),
        method,
        input.now,
      ),
    );
    await rememberProviderSubscription(
      db,
      charge.subscriptionId,
      provider,
      created,
    );
    // O que o titular precisa para pagar fica guardado (retomar a tela, Pix).
    if (created.checkoutUrl || created.pix) {
      await db.saasPaymentAttempt.update({
        where: { id: attempt.id },
        data: {
          checkoutUrl: created.checkoutUrl ?? null,
          pixQrCode: created.pix?.qrCode ?? null,
          pixQrCodeBase64: created.pix?.qrCodeBase64 ?? null,
          expiresAt: created.expiresAt ?? null,
        },
      });
    }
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
    method,
    ...(created.checkoutUrl ? { checkoutUrl: created.checkoutUrl } : {}),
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
      if (
        attempt.status === "cancelled" ||
        attempt.status === "expired" ||
        attempt.status === "rejected"
      ) {
        // Dinheiro entrou numa tentativa que o sistema já havia encerrado
        // (ex.: Pix pago depois de trocar de forma de pagamento): nunca em
        // silêncio. Decisão humana (aplicar ou estornar).
        await open("payment_not_applied", `approved_on_${attempt.status}`, {
          reason: "approved_on_closed_attempt",
        });
        break;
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
        ? await options.provider.getCharge(attempt.externalId, {
            amountCents: attempt.amountCents,
          })
        : await options.provider.createCharge(
            await buildProviderChargeInput(
              db,
              options.provider,
              attempt.charge,
              attempt.idempotencyKey,
              defaultCheckoutBackUrl(),
              attempt.paymentMethod,
              options.now,
            ),
          );
      if (!attempt.externalId) {
        await rememberProviderSubscription(
          db,
          attempt.subscriptionId,
          options.provider,
          provided,
        );
      }
      const result = await saasTransaction(db, (tx) =>
        applyProviderState(tx, {
          attemptId: attempt.id,
          providerCharge: provided,
          now: options.now,
          source: "job",
        }),
      );
      summary.checked += 1;
      if (result.attemptStatus !== attempt.status) {
        summary.changed += 1;
        // Pós-commit, sem esperar: libera os módulos no Legispro na hora.
        notifyLegisproAfterSettlement(attempt.subscriptionId);
        notifyBillingAfterChange(db, attempt.subscriptionId);
        notifySubscribeAfterSettlement(db, attempt.subscriptionId);
      }
    } catch (error) {
      summary.failures.push(
        `${attempt.id}: ${error instanceof SaasBillingError ? error.code : "erro"}`,
      );
    }
  }
  return summary;
}
