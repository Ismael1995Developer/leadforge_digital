/**
 * Gestão SaaS › cobrança por cliente (Feature-033.A7/A9). Só o Master da
 * plataforma (tenant `leadforge`) chega aqui; o guard fica na borda.
 *
 * - `listOrganizationBilling`: assinaturas da organização, cobranças (status,
 *   valor, vencimento, forma de pagamento) e os últimos eventos de cada uma.
 *   Sem e-mail, sem payload de provedor, sem chave de idempotência.
 * - `refundChargeAsMaster`: o botão "Estornar". Encadeia os três passos que já
 *   existem (pedir → aprovar → executar), todos idempotentes, e deixa a trilha
 *   no pedido de estorno e no `SaasBillingEvent` da cobrança. O motivo é
 *   obrigatório. Funciona também quando o Mercado Pago estornou por fora: o
 *   webhook `refunded` atualiza cobrança e direito (applyProviderState).
 */

import type { PrismaClient } from "@prisma/client";
import { SaasBillingError } from "./types";
import type { SaasBillingProvider } from "./provider/types";
import { decideRefund, executeRefund, requestRefund } from "./refunds";
import type { SaasPaymentMethodCode } from "./payment-method";

const EVENT_LABEL: Record<string, string> = {
  email_sent: "E-mail de cobrança enviado",
  payment_method_changed: "Forma de pagamento trocada",
};

export interface BillingChargeRow {
  id: string;
  status: string;
  amountCents: number;
  currency: string;
  periodStart: string;
  periodEnd: string;
  dueAt: string;
  paidAt: string | null;
  /** Forma da última tentativa (ou a da assinatura, se ainda não houve). */
  paymentMethod: SaasPaymentMethodCode;
  attemptStatus: string | null;
  /** Pedido de estorno mais recente, se houver. */
  refundStatus: string | null;
}

export interface BillingEventRow {
  id: string;
  at: string;
  type: string;
  label: string;
}

export interface OrganizationBillingRow {
  id: string;
  productKey: string;
  packageCode: string;
  billingCycle: string;
  status: string;
  paymentMethod: SaasPaymentMethodCode;
  currentPeriodStart: string | null;
  currentPeriodEnd: string | null;
  charges: BillingChargeRow[];
  events: BillingEventRow[];
}

export async function listOrganizationBilling(
  db: PrismaClient,
  organizationId: string,
): Promise<{ subscriptions: OrganizationBillingRow[] }> {
  const org = await db.saasOrganization.findUnique({
    where: { id: organizationId },
    select: { id: true },
  });
  if (!org)
    throw new SaasBillingError(
      "SUBSCRIPTION_NOT_FOUND",
      "organização inexistente",
    );

  const subs = await db.saasSubscription.findMany({
    where: { organizationId },
    orderBy: { createdAt: "desc" },
    take: 20,
    include: {
      product: { select: { key: true } },
      charges: {
        orderBy: { periodStart: "desc" },
        take: 24,
        include: {
          attempts: { orderBy: { createdAt: "desc" }, take: 1 },
          refundRequests: { orderBy: { createdAt: "desc" }, take: 1 },
        },
      },
      events: { orderBy: { createdAt: "desc" }, take: 30 },
    },
  });

  return {
    subscriptions: subs.map((sub) => ({
      id: sub.id,
      productKey: sub.product.key,
      packageCode: sub.packageCode,
      billingCycle: sub.billingCycle,
      status: sub.status,
      paymentMethod: sub.paymentMethod,
      currentPeriodStart: sub.currentPeriodStart?.toISOString() ?? null,
      currentPeriodEnd: sub.currentPeriodEnd?.toISOString() ?? null,
      charges: sub.charges.map((charge) => {
        const attempt = charge.attempts[0];
        return {
          id: charge.id,
          status: charge.status,
          amountCents: charge.amountCents,
          currency: charge.currency,
          periodStart: charge.periodStart.toISOString(),
          periodEnd: charge.periodEnd.toISOString(),
          dueAt: charge.dueAt.toISOString(),
          paidAt: charge.paidAt?.toISOString() ?? null,
          paymentMethod: attempt?.paymentMethod ?? sub.paymentMethod,
          attemptStatus: attempt?.status ?? null,
          refundStatus: charge.refundRequests[0]?.status ?? null,
        };
      }),
      events: sub.events.map((event) => ({
        id: event.id,
        at: event.createdAt.toISOString(),
        type: event.type,
        label: EVENT_LABEL[event.type] ?? event.type,
      })),
    })),
  };
}

// ---------------------------------------------------------------------------
// Estornar
// ---------------------------------------------------------------------------

export type MasterRefundOutcome =
  | { outcome: "confirmed"; requestId: string }
  | { outcome: "pending_provider"; requestId: string }
  | { outcome: "failed"; requestId: string };

/**
 * O Master estorna uma cobrança PAGA da organização, com motivo. Cada passo é
 * idempotente: repetir com a mesma chave não estorna duas vezes. Se o provedor
 * falhar, o pedido fica `failed` e a repetição conclui.
 */
export async function refundChargeAsMaster(
  db: PrismaClient,
  input: {
    organizationId: string;
    chargeId: string;
    reason: string;
    idempotencyKey: string;
    masterUserId: string;
    provider: SaasBillingProvider;
    now: Date;
  },
): Promise<MasterRefundOutcome> {
  // A cobrança precisa ser da organização informada: outra some como inexistente.
  const charge = await db.saasCharge.findFirst({
    where: { id: input.chargeId, organizationId: input.organizationId },
    select: { id: true, subscriptionId: true },
  });
  if (!charge) {
    throw new SaasBillingError("CHARGE_NOT_FOUND", "cobrança inexistente");
  }
  const created = await requestRefund(db, {
    actor: { kind: "master", userId: input.masterUserId },
    chargeId: input.chargeId,
    reason: input.reason,
    idempotencyKey: input.idempotencyKey,
    now: input.now,
  });
  await decideRefund(db, {
    requestId: created.id,
    masterUserId: input.masterUserId,
    decision: "approve",
    note: input.reason,
    now: input.now,
  }).catch((error) => {
    // Repetir depois de aprovado não é erro.
    if (error instanceof SaasBillingError && error.code === "REFUND_INVALID") {
      return null;
    }
    throw error;
  });
  const executed = await executeRefund(db, {
    requestId: created.id,
    masterUserId: input.masterUserId,
    provider: input.provider,
    now: input.now,
  });
  await db.saasBillingEvent.createMany({
    data: [
      {
        subscriptionId: charge.subscriptionId,
        chargeId: charge.id,
        source: "admin",
        dedupKey: `master_refund_requested:${created.id}`,
        type: "master_refund_requested",
        safeFields: { requestId: created.id },
        actorUserId: input.masterUserId,
      },
    ],
    skipDuplicates: true,
  });
  return {
    outcome:
      executed.outcome === "confirmed"
        ? "confirmed"
        : executed.outcome === "failed"
          ? "failed"
          : "pending_provider",
    requestId: created.id,
  };
}
