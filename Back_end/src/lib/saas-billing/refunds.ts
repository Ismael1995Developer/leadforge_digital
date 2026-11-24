/**
 * Estorno de cobrança SaaS — Feature-022.7 (D4).
 *
 * Fluxo: o pedido nasce do titular ou do Master (`requestRefund`); só o Master
 * humano com 2FA decide (`decideRefund`) e executa (`executeRefund`). A
 * execução chama o provedor e CONFIRMA por releitura: quem manda no dinheiro é
 * o estado que o provedor informa, que entra no livro pelo mesmo caminho do
 * webhook (`applyProviderState`). Nada aqui lê ou escreve `Invoice`/`Payment`.
 *
 * Política (P-1, confirmada pelo proprietário; texto final com advogado):
 * - dentro de 7 dias do PRIMEIRO pagamento o estorno é integral e o Master só
 *   executa: o pedido não pode ser negado;
 * - fora da janela é exceção manual, com decisão e motivo gravados;
 * - uma solicitação viva por cobrança (índice no banco); repetir é seguro;
 * - falha do provedor deixa o pedido em `failed` e a execução pode ser
 *   repetida com a MESMA chave: o provedor não estorna duas vezes.
 */

import { createHash } from "node:crypto";
import type { Prisma, PrismaClient } from "@prisma/client";
import { assertAuthorizedActor } from "../saas-catalog/release";
import { notifyLegisproAfterSettlement } from "../saas-legispro-bridge/after-settlement";
import { applyProviderState } from "./payments";
import type { SaasBillingProvider } from "./provider/types";
import { lockSubscription } from "./repository";
import { SaasBillingError } from "./types";
import { saasTransaction } from "./transaction";

import { WITHDRAWAL_WINDOW_DAYS } from "./policy";

// Reexporta: a constante mora em `policy.ts` (folha) para o quadro de renovação
// usá-la sem importar o módulo de reembolso inteiro.
export { WITHDRAWAL_WINDOW_DAYS };
const DAY_MS = 24 * 60 * 60 * 1000;
const MIN_TEXT = 10;

const sha256 = (text: string) =>
  createHash("sha256").update(text).digest("hex");

export type RefundStatus =
  | "requested"
  | "approved"
  | "executing"
  | "confirmed"
  | "failed"
  | "denied";

export type RefundActor =
  | { kind: "holder"; userId: string; organizationId: string }
  | { kind: "master"; userId: string };

function text(value: string, field: string): string {
  const trimmed = value.trim();
  if (trimmed.length < MIN_TEXT) {
    throw new SaasBillingError("REFUND_INVALID", `${field} é obrigatório`);
  }
  return trimmed.slice(0, 500);
}

// ---------------------------------------------------------------------------
// Pedir
// ---------------------------------------------------------------------------

export async function requestRefund(
  db: PrismaClient,
  input: {
    actor: RefundActor;
    chargeId: string;
    reason: string;
    /** Padrão: o saldo inteiro da cobrança. */
    amountCents?: number;
    idempotencyKey: string;
    now: Date;
  },
): Promise<{ id: string; created: boolean; withinWithdrawal: boolean }> {
  const reason = text(input.reason, "motivo");
  const key = sha256(`saas-refund:${input.chargeId}:${input.idempotencyKey}`);

  const first = await db.saasCharge.findUnique({
    where: { id: input.chargeId },
    select: { subscriptionId: true, organizationId: true },
  });
  // Titular só enxerga cobrança da própria organização; outra some.
  if (
    !first ||
    (input.actor.kind === "holder" &&
      first.organizationId !== input.actor.organizationId)
  ) {
    throw new SaasBillingError("CHARGE_NOT_FOUND", "cobrança inexistente");
  }

  return saasTransaction(db, async (tx) => {
    await lockSubscription(tx, first.subscriptionId);

    const replay = await tx.saasRefundRequest.findUnique({
      where: { idempotencyKey: key },
    });
    if (replay) {
      return {
        id: replay.id,
        created: false,
        withinWithdrawal: replay.withinWithdrawal,
      };
    }

    const charge = await tx.saasCharge.findUniqueOrThrow({
      where: { id: input.chargeId },
    });
    if (charge.status !== "paid" || !charge.paidAt) {
      throw new SaasBillingError(
        "CHARGE_NOT_OPEN",
        "só cobrança paga pode ser estornada",
      );
    }
    const attempt = await tx.saasPaymentAttempt.findFirst({
      where: {
        chargeId: charge.id,
        status: { in: ["approved", "partially_refunded"] },
      },
      orderBy: { createdAt: "desc" },
    });
    if (!attempt) {
      throw new SaasBillingError(
        "CHARGE_NOT_FOUND",
        "não há pagamento aprovado para estornar",
      );
    }
    const done = await tx.saasRefundRequest.aggregate({
      where: { chargeId: charge.id, status: "confirmed" },
      _sum: { confirmedCents: true },
    });
    const remaining = charge.amountCents - (done._sum.confirmedCents ?? 0);
    const amount = input.amountCents ?? remaining;
    if (!Number.isInteger(amount) || amount <= 0 || amount > remaining) {
      throw new SaasBillingError("REFUND_INVALID", "valor de estorno inválido");
    }

    // Janela do direito de arrependimento: primeira cobrança paga da
    // assinatura, até 7 dias depois do pagamento, estorno integral.
    const earlier = await tx.saasCharge.count({
      where: {
        subscriptionId: charge.subscriptionId,
        status: { in: ["paid", "refunded"] },
        periodStart: { lt: charge.periodStart },
      },
    });
    const withinWithdrawal =
      earlier === 0 &&
      input.now.getTime() - charge.paidAt.getTime() <=
        WITHDRAWAL_WINDOW_DAYS * DAY_MS &&
      amount === charge.amountCents;

    try {
      const row = await tx.saasRefundRequest.create({
        data: {
          chargeId: charge.id,
          subscriptionId: charge.subscriptionId,
          organizationId: charge.organizationId,
          attemptId: attempt.id,
          amountCents: amount,
          reason,
          withinWithdrawal,
          requestedByUserId: input.actor.userId,
          requestedByKind: input.actor.kind,
          idempotencyKey: key,
        },
        select: { id: true },
      });
      return { id: row.id, created: true, withinWithdrawal };
    } catch (error) {
      if (
        typeof error === "object" &&
        error !== null &&
        (error as { code?: string }).code === "P2002"
      ) {
        throw new SaasBillingError(
          "IDEMPOTENCY_CONFLICT",
          "já existe um pedido de estorno em andamento para esta cobrança",
        );
      }
      throw error;
    }
  });
}

// ---------------------------------------------------------------------------
// Decidir
// ---------------------------------------------------------------------------

export async function decideRefund(
  db: PrismaClient,
  input: {
    requestId: string;
    masterUserId: string;
    decision: "approve" | "deny";
    note: string;
    now: Date;
  },
): Promise<{ status: RefundStatus }> {
  const note = text(input.note, "justificativa");
  return saasTransaction(db, async (tx) => {
    await assertAuthorizedActor(tx, input.masterUserId);
    const row = await tx.saasRefundRequest.findUnique({
      where: { id: input.requestId },
    });
    if (!row) {
      throw new SaasBillingError("CHARGE_NOT_FOUND", "pedido inexistente");
    }
    await lockSubscription(tx, row.subscriptionId);
    const fresh = await tx.saasRefundRequest.findUniqueOrThrow({
      where: { id: input.requestId },
    });
    if (fresh.status !== "requested") {
      // Repetir a mesma decisão não muda nada.
      const same =
        (input.decision === "approve" &&
          ["approved", "executing", "confirmed"].includes(fresh.status)) ||
        (input.decision === "deny" && fresh.status === "denied");
      if (same) return { status: fresh.status as RefundStatus };
      throw new SaasBillingError(
        "CHARGE_NOT_OPEN",
        "o pedido já foi decidido de outra forma",
      );
    }
    if (input.decision === "deny" && fresh.withinWithdrawal) {
      throw new SaasBillingError(
        "CHARGE_NOT_OPEN",
        "dentro de 7 dias do primeiro pagamento o estorno não pode ser negado",
      );
    }
    const status = input.decision === "approve" ? "approved" : "denied";
    await tx.saasRefundRequest.update({
      where: { id: fresh.id },
      data: {
        status,
        decidedByUserId: input.masterUserId,
        decidedAt: input.now,
        decisionNote: note,
      },
    });
    return { status };
  });
}

// ---------------------------------------------------------------------------
// Executar
// ---------------------------------------------------------------------------

export type ExecuteRefundResult =
  | { outcome: "confirmed"; confirmedCents: number }
  | { outcome: "failed"; failureCode: string }
  | { outcome: "not_confirmed" };

export async function executeRefund(
  db: PrismaClient,
  input: {
    requestId: string;
    masterUserId: string;
    provider: SaasBillingProvider;
    now: Date;
  },
): Promise<ExecuteRefundResult> {
  const { provider } = input;
  if (!provider.refund) {
    throw new SaasBillingError(
      "PROVIDER_ERROR",
      "o provedor não executa estorno",
    );
  }

  // 1) marca como em execução, sob trava, sem rede
  const prepared = await saasTransaction(db, async (tx) => {
    await assertAuthorizedActor(tx, input.masterUserId);
    const row = await tx.saasRefundRequest.findUnique({
      where: { id: input.requestId },
    });
    if (!row) {
      throw new SaasBillingError("CHARGE_NOT_FOUND", "pedido inexistente");
    }
    await lockSubscription(tx, row.subscriptionId);
    const fresh = await tx.saasRefundRequest.findUniqueOrThrow({
      where: { id: input.requestId },
    });
    if (fresh.status === "confirmed") return { fresh, already: true as const };
    if (fresh.status !== "approved" && fresh.status !== "failed") {
      throw new SaasBillingError(
        "CHARGE_NOT_OPEN",
        "só pedido aprovado pode ser executado",
      );
    }
    const attempt = await tx.saasPaymentAttempt.findUniqueOrThrow({
      where: { id: fresh.attemptId },
      select: { externalId: true, provider: true },
    });
    if (!attempt.externalId || attempt.provider !== provider.key) {
      throw new SaasBillingError(
        "PROVIDER_ERROR",
        "pagamento de outro provedor ou sem identificador",
      );
    }
    await tx.saasRefundRequest.update({
      where: { id: fresh.id },
      data: { status: "executing", executedAt: input.now, failureCode: null },
    });
    return {
      fresh,
      already: false as const,
      externalId: attempt.externalId,
    };
  });
  if (prepared.already) {
    return {
      outcome: "confirmed",
      confirmedCents:
        prepared.fresh.confirmedCents ?? prepared.fresh.amountCents,
    };
  }
  const { fresh, externalId } = prepared;

  // 2) chamada ao provedor, fora de transação, com chave estável
  let provided;
  try {
    provided = await provider.refund({
      externalId,
      amountCents: fresh.amountCents,
      idempotencyKey: sha256(`saas-refund-exec:${fresh.id}`),
    });
  } catch (error) {
    const failureCode =
      error instanceof SaasBillingError ? error.code : "provider_error";
    await db.saasRefundRequest.update({
      where: { id: fresh.id },
      data: { status: "failed", failureCode },
    });
    return { outcome: "failed", failureCode };
  }

  // 3) o estado relido entra no livro pelo mesmo caminho do webhook
  const confirmed =
    provided.status === "refunded" ||
    (provided.status === "partially_refunded" &&
      provided.refundedCents >= fresh.amountCents);
  await saasTransaction(db, async (tx) => {
    await applyProviderState(tx, {
      attemptId: fresh.attemptId,
      providerCharge: provided,
      now: input.now,
      source: "job",
    });
    await tx.saasRefundRequest.update({
      where: { id: fresh.id },
      data: confirmed
        ? { status: "confirmed", confirmedCents: fresh.amountCents }
        : { status: "failed", failureCode: "not_confirmed" },
    });
  });
  if (!confirmed) return { outcome: "not_confirmed" };

  // 4) estorno integral: a assinatura recorrente não pode continuar debitando
  if (provided.status === "refunded" && provider.cancelSubscription) {
    const sub = await db.saasSubscription.findUnique({
      where: { id: fresh.subscriptionId },
      select: { externalProvider: true, externalSubscriptionId: true },
    });
    if (sub?.externalSubscriptionId && sub.externalProvider === provider.key) {
      try {
        await provider.cancelSubscription(sub.externalSubscriptionId);
      } catch {
        // Não desfaz o estorno: vira pendência para o Master (conciliação).
        await db.saasReconciliationItem
          .create({
            data: {
              kind: "payment_not_applied",
              dedupKey: `recon:refund_cancel_subscription:${fresh.id}`,
              subscriptionId: fresh.subscriptionId,
              chargeId: fresh.chargeId,
              detail: {
                reason: "subscription_not_cancelled_after_refund",
              } as Prisma.InputJsonObject,
            },
          })
          .catch(() => undefined);
      }
    }
  }
  // Feature-048.5: reembolso suspende o produto; o LegisPro fica sabendo já,
  // sem esperar o job (fire-and-forget; nunca lança).
  notifyLegisproAfterSettlement(fresh.subscriptionId);
  return { outcome: "confirmed", confirmedCents: fresh.amountCents };
}

// ---------------------------------------------------------------------------
// Ler (Master)
// ---------------------------------------------------------------------------

export interface RefundRow {
  id: string;
  chargeId: string;
  organizationId: string;
  organizationName: string;
  amountCents: number;
  status: RefundStatus;
  withinWithdrawal: boolean;
  requestedByKind: "holder" | "master";
  reason: string;
  decisionNote: string | null;
  failureCode: string | null;
  createdAt: string;
  decidedAt: string | null;
}

export async function listRefunds(
  db: PrismaClient,
  options: { status?: RefundStatus; limit?: number } = {},
): Promise<RefundRow[]> {
  const rows = await db.saasRefundRequest.findMany({
    where: options.status ? { status: options.status } : {},
    orderBy: { createdAt: "desc" },
    take: Math.min(options.limit ?? 50, 200),
  });
  const orgs = await db.saasOrganization.findMany({
    where: { id: { in: [...new Set(rows.map((r) => r.organizationId))] } },
    select: { id: true, name: true },
  });
  const names = new Map(orgs.map((o) => [o.id, o.name]));
  return rows.map((r) => ({
    id: r.id,
    chargeId: r.chargeId,
    organizationId: r.organizationId,
    organizationName: names.get(r.organizationId) ?? "—",
    amountCents: r.amountCents,
    status: r.status as RefundStatus,
    withinWithdrawal: r.withinWithdrawal,
    requestedByKind: r.requestedByKind === "master" ? "master" : "holder",
    reason: r.reason,
    decisionNote: r.decisionNote,
    failureCode: r.failureCode,
    createdAt: r.createdAt.toISOString(),
    decidedAt: r.decidedAt?.toISOString() ?? null,
  }));
}
