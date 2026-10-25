/**
 * Conciliação de pagamentos de fatura com o Mercado Pago.
 *
 * O webhook é a via normal; esta rotina cobre o que ele deixa para trás
 * (webhook perdido ou atrasado, pagamento que ficou `in_process`): reconsulta
 * o gateway pelo `externalId` e aplica o resultado com as MESMAS funções do
 * webhook — `updatePaymentByExternalId` e `settleInvoiceFromApprovedPayment`
 * (reconsulta autenticada, claim condicional PENDING → PAID). Nenhuma regra
 * de baixa nova: repetir é idempotente e um webhook duplicado não grava dois
 * pagamentos (`Payment.externalId` único).
 *
 * Nunca desfaz uma baixa: pagamento estornado/chargeback de fatura já paga
 * vira alerta CRÍTICO e entra na lista "a conciliar" — decidir é humano.
 *
 * Desligada por padrão (`PAYMENT_RECONCILIATION_ENABLED`): precisa de
 * autorização explícita de produção.
 */

import { prisma } from "@/lib/prisma";
import { logCritical, logWarn } from "@/lib/observability/logger";
import { settleInvoiceFromApprovedPayment } from "@/lib/cobranca";
import { updatePaymentByExternalId } from "@/lib/pagamentos/repository";
import {
  IN_FLIGHT_PAYMENT_STATUSES,
  type PaymentResult,
  type PaymentStatus,
} from "./types";

const ENV_KEY = "PAYMENT_RECONCILIATION_ENABLED";

/** Parser estrito: só "true" (sem caixa, com trim) liga. */
export function paymentReconciliationEnabled(
  env: Record<string, string | undefined> = process.env,
): boolean {
  return (
    String(env[ENV_KEY] ?? "")
      .trim()
      .toLowerCase() === "true"
  );
}

export type GatewayStatusClass =
  | "IN_FLIGHT"
  | "APPROVED"
  | "REVERSED"
  | "FAILED";

/** Classificação ÚNICA do status do gateway (não espalhar listas de string). */
export function classifyGatewayStatus(status: string): GatewayStatusClass {
  if (status === "approved") return "APPROVED";
  if (status === "refunded" || status === "charged_back") return "REVERSED";
  if ((IN_FLIGHT_PAYMENT_STATUSES as readonly string[]).includes(status)) {
    return "IN_FLIGHT";
  }
  return "FAILED"; // rejected, cancelled e qualquer desconhecido
}

export interface ReconcileDeps {
  getPayment: (externalId: string) => Promise<PaymentResult>;
}

export interface ReconcileOutcome {
  checked: number;
  settled: number;
  stillInFlight: number;
  reversedAfterPaid: number;
  failedToCheck: number;
}

/**
 * Reconsulta pagamentos de fatura sem desfecho há mais de `olderThanMinutes`.
 * `tenantId` limita o escopo (cron roda por tenant).
 */
export async function reconcileStaleInvoicePayments(
  deps: ReconcileDeps,
  input: {
    tenantId: string;
    now?: Date;
    olderThanMinutes?: number;
    limit?: number;
  },
): Promise<ReconcileOutcome> {
  const now = input.now ?? new Date();
  const cutoff = new Date(
    now.getTime() - (input.olderThanMinutes ?? 30) * 60_000,
  );
  const outcome: ReconcileOutcome = {
    checked: 0,
    settled: 0,
    stillInFlight: 0,
    reversedAfterPaid: 0,
    failedToCheck: 0,
  };

  const candidates = await prisma.payment.findMany({
    where: {
      tenantId: input.tenantId,
      provider: "mercadopago",
      externalId: { not: null },
      reference: { startsWith: "invoice:" },
      status: { in: [...IN_FLIGHT_PAYMENT_STATUSES] },
      createdAt: { lt: cutoff },
    },
    orderBy: { createdAt: "asc" },
    take: input.limit ?? 50,
    select: { id: true, externalId: true },
  });

  for (const candidate of candidates) {
    outcome.checked += 1;
    try {
      const result = await deps.getPayment(candidate.externalId as string);
      if (!result.externalId) {
        outcome.failedToCheck += 1;
        continue;
      }
      const payment = await updatePaymentByExternalId(
        result.externalId,
        result,
      );
      const kind = classifyGatewayStatus(result.status as PaymentStatus);
      if (kind === "APPROVED" && payment) {
        if (await settleInvoiceFromApprovedPayment(payment, result)) {
          outcome.settled += 1;
        }
      } else if (kind === "IN_FLIGHT") {
        outcome.stillInFlight += 1;
      } else if (kind === "REVERSED") {
        outcome.reversedAfterPaid += 1;
        await logCritical({
          scope: "pagamentos",
          action: "reconcile-reversed",
          message:
            "Pagamento de fatura estornado ou contestado no gateway — conferir a fatura em Conciliação.",
          metadata: { paymentId: candidate.id, status: result.status },
        });
      }
    } catch (error) {
      outcome.failedToCheck += 1;
      await logWarn({
        scope: "pagamentos",
        action: "reconcile-check-failed",
        message: "Falha ao reconsultar um pagamento; os demais seguiram.",
        metadata: { paymentId: candidate.id },
        error,
      });
    }
  }
  return outcome;
}

export type ReconcileItemKind =
  | "IN_FLIGHT_STALE"
  | "APPROVED_NOT_APPLIED"
  | "REVERSED_AFTER_PAID";

export interface ReconcileItem {
  kind: ReconcileItemKind;
  paymentId: string;
  invoiceId: string;
  gatewayStatus: string;
  amountCents: number;
  invoiceStatus: string | null;
  createdAt: string;
}

/**
 * Lista INTERNA (somente leitura) do que exige olhar humano. Sem e-mail do
 * pagador, sem payload bruto: só identificadores, status e valores.
 */
export async function listPaymentsToReconcile(input: {
  tenantId: string;
  space?: string;
  now?: Date;
  staleMinutes?: number;
  limit?: number;
}): Promise<ReconcileItem[]> {
  const now = input.now ?? new Date();
  const cutoff = new Date(now.getTime() - (input.staleMinutes ?? 30) * 60_000);
  const payments = await prisma.payment.findMany({
    where: {
      tenantId: input.tenantId,
      ...(input.space ? { space: input.space } : {}),
      reference: { startsWith: "invoice:" },
      OR: [
        {
          status: { in: [...IN_FLIGHT_PAYMENT_STATUSES] },
          createdAt: { lt: cutoff },
        },
        { status: { in: ["approved", "refunded", "charged_back"] } },
      ],
    },
    orderBy: { createdAt: "desc" },
    take: input.limit ?? 200,
    select: {
      id: true,
      status: true,
      amount: true,
      reference: true,
      createdAt: true,
    },
  });
  const invoiceIds = payments.map((p) =>
    (p.reference as string).slice("invoice:".length),
  );
  const invoices = invoiceIds.length
    ? await prisma.invoice.findMany({
        where: { id: { in: invoiceIds }, tenantId: input.tenantId },
        select: { id: true, status: true, paymentId: true },
      })
    : [];
  const byId = new Map(invoices.map((i) => [i.id, i]));

  const items: ReconcileItem[] = [];
  for (const p of payments) {
    const invoiceId = (p.reference as string).slice("invoice:".length);
    const inv = byId.get(invoiceId) ?? null;
    const kind = classifyGatewayStatus(p.status);
    let itemKind: ReconcileItemKind | null = null;
    if (kind === "IN_FLIGHT") itemKind = "IN_FLIGHT_STALE";
    else if (kind === "APPROVED") {
      // Aprovado e a fatura não ficou paga POR ESTE pagamento: tardio,
      // divergente ou fatura cancelada/consolidada. Nunca descartado.
      if (!inv || inv.status !== "PAID" || inv.paymentId !== p.id) {
        itemKind = "APPROVED_NOT_APPLIED";
      }
    } else if (kind === "REVERSED") {
      if (inv && inv.status === "PAID" && inv.paymentId === p.id) {
        itemKind = "REVERSED_AFTER_PAID";
      }
    }
    if (!itemKind) continue;
    items.push({
      kind: itemKind,
      paymentId: p.id,
      invoiceId,
      gatewayStatus: p.status,
      amountCents: Math.round(Number(p.amount) * 100),
      invoiceStatus: inv?.status ?? null,
      createdAt: p.createdAt.toISOString(),
    });
  }
  return items;
}
