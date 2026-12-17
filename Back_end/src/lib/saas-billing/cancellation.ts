/**
 * Cancelamento da assinatura pelo próprio titular (Feature-048.4).
 *
 * O período pago é o período de uso: cancelar não devolve valor proporcional
 * (só o reembolso integral dos 7 primeiros dias, que é outro fluxo). Efeito:
 * - ativa: `cancel_at_period_end` (usa até o fim; a renovação aberta é anulada;
 *   nada é cobrado de novo);
 * - em atraso (atraso, só leitura, suspensa por inadimplência): encerra na hora;
 * - ainda sem pagamento: a assinatura é abandonada.
 *
 * A organização vem da sessão, nunca do corpo. A recorrência no provedor é
 * cancelada DEPOIS da transação: se o provedor falhar, o pedido do cliente
 * continua valendo e a falha vira item de conciliação para o Master. Repetir
 * o pedido (mesma chave ou não) devolve o mesmo resultado e tenta de novo a
 * parada da recorrência. O e-mail de confirmação NÃO sai daqui: depende de
 * autorização do dono para mensagens ao cliente.
 */

import { sendCancellationEmail } from "./cancellation-mail";
import { z } from "zod";
import { prisma } from "@backend/lib/prisma";
import { resolveHolder } from "./holder";
import { notifyLegisproAfterSettlement } from "../saas-legispro-bridge/after-settlement";
import { getSaasBillingProvider } from "./provider/registry";
import { applySubscriptionEvent } from "./repository";
import { assertEnabled, limit, type BillingContext } from "./self-service";
import { isTerminal, type SubscriptionStatus } from "./state-machine";
import { saasTransaction } from "./transaction";
import { SaasBillingError } from "./types";

export const cancelBodySchema = z
  .object({
    productKey: z.enum(["leadforge_flow", "erp_juridico"]),
    idempotencyKey: z.string().trim().min(8).max(80),
  })
  .strict();

export type CancellationOutcome =
  | "cancelled"
  | "already_cancelled"
  | "already_ended"
  | "revoked"
  | "already_active";

export interface CancellationResult {
  outcome: CancellationOutcome;
  status: SubscriptionStatus;
  /** Até quando o uso continua (fim do período pago), quando houver. */
  accessUntil: string | null;
  /**
   * Recorrência no provedor: `stopped` (cancelada), `pending` (falhou e virou
   * conciliação), `none` (não havia recorrência).
   */
  recurrence: "stopped" | "pending" | "none";
  /** Depois de desistir: a renovação do cartão passa a ser paga por link. */
  manualRenewal: boolean;
}

async function load(userId: string, productKey: string) {
  const holder = await resolveHolder(userId, { requireTwoFactor: true });
  const sub = await prisma.saasSubscription.findFirst({
    where: {
      organizationId: holder.organizationId,
      product: { key: productKey },
    },
    orderBy: { createdAt: "desc" },
  });
  if (!sub) {
    throw new SaasBillingError(
      "SUBSCRIPTION_NOT_FOUND",
      "assinatura inexistente",
    );
  }
  return sub;
}

/** Para a recorrência no provedor; falha vira conciliação. Também usado pela Feature-075. */
export async function stopRecurrence(
  sub: {
    id: string;
    externalProvider: string | null;
    externalSubscriptionId: string | null;
  },
  context: BillingContext,
): Promise<CancellationResult["recurrence"]> {
  const provider = getSaasBillingProvider(context.mode);
  if (
    !sub.externalSubscriptionId ||
    !provider?.cancelSubscription ||
    sub.externalProvider !== provider.key
  ) {
    return "none";
  }
  try {
    await provider.cancelSubscription(sub.externalSubscriptionId);
    return "stopped";
  } catch {
    // Não desfaz o pedido do cliente: vira pendência para o Master.
    await prisma.saasReconciliationItem.createMany({
      data: [
        {
          kind: "payment_not_applied",
          dedupKey: `recon:cancel_subscription:${sub.id}`,
          subscriptionId: sub.id,
          detail: {
            reason: "subscription_not_cancelled_after_customer_cancel",
          },
        },
      ],
      skipDuplicates: true,
    });
    return "pending";
  }
}

async function view(
  subscriptionId: string,
  outcome: CancellationOutcome,
  recurrence: CancellationResult["recurrence"],
): Promise<CancellationResult> {
  const fresh = await prisma.saasSubscription.findUniqueOrThrow({
    where: { id: subscriptionId },
  });
  return {
    outcome,
    status: fresh.status as SubscriptionStatus,
    accessUntil:
      !isTerminal(fresh.status as SubscriptionStatus) && fresh.currentPeriodEnd
        ? fresh.currentPeriodEnd.toISOString()
        : null,
    recurrence,
    manualRenewal:
      outcome === "revoked" &&
      fresh.paymentMethod === "credit_card" &&
      Boolean(fresh.externalSubscriptionId),
  };
}

export async function cancelSubscriptionAsHolder(
  userId: string,
  rawBody: unknown,
  context: BillingContext,
): Promise<CancellationResult> {
  assertEnabled(context.mode);
  const body = cancelBodySchema.parse(rawBody);
  await limit(`saas-cancel:${userId}`, 5);
  const sub = await load(userId, body.productKey);

  let outcome: CancellationOutcome;
  if (isTerminal(sub.status as SubscriptionStatus)) {
    outcome = "already_ended";
  } else if (sub.status === "cancel_at_period_end") {
    outcome = "already_cancelled";
  } else {
    const result = await saasTransaction(prisma, (tx) =>
      applySubscriptionEvent(tx, {
        subscriptionId: sub.id,
        event: { type: "CANCEL_REQUESTED" },
        now: context.now,
        source: "customer",
        dedupKey: `cust:cancel:${sub.id}:${body.idempotencyKey}`,
        actorUserId: userId,
      }),
    );
    if (result.outcome === "rejected") {
      throw new SaasBillingError(
        "CHANGE_NOT_ALLOWED",
        "Não é possível cancelar agora. Fale com o suporte.",
      );
    }
    outcome = "cancelled";
  }
  // Feature-048.5: encerrar na hora (atraso) muda o acesso no LegisPro.
  if (outcome === "cancelled") notifyLegisproAfterSettlement(sub.id);
  // Feature-058.3: confirmação por e-mail ao titular (nunca lança nem desfaz).
  if (outcome === "cancelled") {
    await sendCancellationEmail(prisma, {
      subscriptionId: sub.id,
      kind: "cancelled",
      requestKey: body.idempotencyKey,
    });
  }
  const recurrence =
    outcome === "already_ended" && !sub.externalSubscriptionId
      ? "none"
      : await stopRecurrence(sub, context);
  return view(sub.id, outcome, recurrence);
}

export async function revokeCancellationAsHolder(
  userId: string,
  rawBody: unknown,
  context: BillingContext,
): Promise<CancellationResult> {
  assertEnabled(context.mode);
  const body = cancelBodySchema.parse(rawBody);
  await limit(`saas-cancel:${userId}`, 5);
  const sub = await load(userId, body.productKey);

  if (sub.status === "active") {
    return view(sub.id, "already_active", "none");
  }
  if (sub.status !== "cancel_at_period_end") {
    throw new SaasBillingError(
      "CHANGE_NOT_ALLOWED",
      "Não há cancelamento a desfazer nesta assinatura.",
    );
  }
  const result = await saasTransaction(prisma, (tx) =>
    applySubscriptionEvent(tx, {
      subscriptionId: sub.id,
      event: { type: "CANCEL_REVOKED" },
      now: context.now,
      source: "customer",
      dedupKey: `cust:revoke:${sub.id}:${body.idempotencyKey}`,
      actorUserId: userId,
    }),
  );
  if (result.outcome === "rejected") {
    throw new SaasBillingError(
      "CHANGE_NOT_ALLOWED",
      "O período já terminou: contrate de novo para continuar.",
    );
  }
  await sendCancellationEmail(prisma, {
    subscriptionId: sub.id,
    kind: "revoked",
    requestKey: body.idempotencyKey,
  });
  return view(sub.id, "revoked", "none");
}
