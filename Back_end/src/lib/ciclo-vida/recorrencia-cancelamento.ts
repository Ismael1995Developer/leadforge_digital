/**
 * Cancelamento da recorrência do cliente SaaS (PR 4C.2).
 *
 * Quando o estado derivado do cliente é CANCELLED, a série gerida pelo ciclo
 * de vida (`recurrenceManagedBy = CUSTOMER_LIFECYCLE`) é encerrada:
 *
 * - a geração para (marcador `lifecycle.recurrence_cancelled`, ver
 *   `isSeriesEnded`) — e só uma regra explícita de reativação a retoma;
 * - as faturas PENDING que ainda NÃO venceram são canceladas (status
 *   CANCELLED, `cancelledAt`, motivo auditável), nunca excluídas;
 * - fatura PAID nunca é tocada; fatura JÁ VENCIDA continua como dívida; fatura
 *   com pagamento parcial é preservada como está.
 *
 * Tudo dentro da transação do reconcile (lock do Deal), condicional por
 * fatura: duas execuções, ou um webhook que aprova o pagamento no meio, nunca
 * cancelam duas vezes nem sobrescrevem uma baixa. A chamada ao gateway
 * (Pix/boleto ainda aberto) acontece DEPOIS do commit, fora do lock, e nunca
 * desfaz o cancelamento local (`cancelOpenGatewayPaymentsForSeries`).
 */

import type { Prisma } from "@prisma/client";
import { prisma } from "@backend/lib/prisma";
import { recordCommercialEventTx } from "@backend/lib/comercial/eventos";
import { cancelPendingGatewayPaymentForInvoice } from "@backend/lib/pagamentos/cancel-invoice-payment";
import { isSpaceId } from "@backend/lib/spaces/config";
import { dueKey } from "./recorrencia";
import {
  findLifecycleFirstCharge,
  isSeriesEnded,
  SERIES_CANCELLED_EVENT,
  type LifecycleSeriesScope,
} from "./recorrencia-repository";

/** Motivo gravado em `Invoice.cancelReason` — identifica o cancelamento do ciclo. */
export const LIFECYCLE_CANCEL_REASON =
  "Cliente cancelado: recorrência encerrada pelo ciclo de vida.";

export interface SeriesCancellationOutcome {
  /** O cliente tem série gerida pelo ciclo de vida? */
  hasSeries: boolean;
  /** Esta chamada gravou o marcador de encerramento. */
  endedNow: boolean;
  cancelledInvoiceIds: string[];
  /** PENDING já vencidas: seguem como dívida. */
  keptOverdue: number;
  /** PENDING com pagamento parcial: preservadas como estão. */
  keptPartial: number;
}

const NONE: SeriesCancellationOutcome = {
  hasSeries: false,
  endedNow: false,
  cancelledInvoiceIds: [],
  keptOverdue: 0,
  keptPartial: 0,
};

/**
 * Encerra a série do cliente cancelado. Idempotente: a segunda execução não
 * encontra o que cancelar nem grava outro marcador.
 */
export async function cancelLifecycleSeriesForClient(
  tx: Prisma.TransactionClient,
  input: LifecycleSeriesScope & { now: Date; todayKey: string },
): Promise<SeriesCancellationOutcome> {
  const seed = await findLifecycleFirstCharge(tx, input);
  if (
    !seed?.recurringGroupId ||
    seed.recurrenceManagedBy !== "CUSTOMER_LIFECYCLE"
  ) {
    return NONE;
  }

  const rows = await tx.invoice.findMany({
    where: {
      tenantId: input.tenantId,
      space: input.space,
      recurringGroupId: seed.recurringGroupId,
      recurrenceManagedBy: "CUSTOMER_LIFECYCLE",
      deletedAt: null,
      status: "PENDING",
    },
    select: { id: true, dueDate: true, paidAmount: true, paymentId: true },
  });

  let keptOverdue = 0;
  let keptPartial = 0;
  const cancelledInvoiceIds: string[] = [];
  for (const row of rows) {
    if (dueKey(row.dueDate) < input.todayKey) {
      keptOverdue += 1;
      continue;
    }
    if (row.paymentId || (row.paidAmount && Number(row.paidAmount) > 0)) {
      keptPartial += 1;
      continue;
    }
    // Condicional: se o webhook baixou a fatura entre a leitura e aqui, ela
    // deixa de ser PENDING e nada é sobrescrito.
    const claim = await tx.invoice.updateMany({
      where: {
        id: row.id,
        tenantId: input.tenantId,
        space: input.space,
        status: "PENDING",
        deletedAt: null,
        paymentId: null,
      },
      data: {
        status: "CANCELLED",
        cancelledAt: input.now,
        cancelReason: LIFECYCLE_CANCEL_REASON,
      },
    });
    if (claim.count !== 1) continue;
    cancelledInvoiceIds.push(row.id);
    await recordCommercialEventTx(tx, {
      tenantId: input.tenantId,
      space: input.space,
      type: "lifecycle.recurrence_invoice_cancelled",
      message: `Cobrança futura da recorrência cancelada (vencia ${dueKey(row.dueDate)}): cliente cancelado.`,
      dealId: input.dealId,
      invoiceId: row.id,
      metadata: { dueDate: dueKey(row.dueDate) },
    });
  }

  let endedNow = false;
  if (!(await isSeriesEnded(tx, seed))) {
    await recordCommercialEventTx(tx, {
      tenantId: input.tenantId,
      space: input.space,
      type: SERIES_CANCELLED_EVENT,
      message:
        "Recorrência encerrada: o cliente foi cancelado. Nenhuma cobrança futura será gerada.",
      dealId: input.dealId,
      invoiceId: seed.id,
      metadata: {
        cancelledInvoices: cancelledInvoiceIds.length,
        keptOverdue,
        keptPartial,
      },
    });
    endedNow = true;
  }
  return {
    hasSeries: true,
    endedNow,
    cancelledInvoiceIds,
    keptOverdue,
    keptPartial,
  };
}

/**
 * Para o Pix/boleto ainda aberto das faturas que o ciclo de vida cancelou.
 * Roda FORA da transação e NUNCA lança; a falha de uma não impede as outras e
 * fica registrada (`billing.cancel_failed` + CRITICAL). Idempotente: o
 * pagamento já cancelado deixa de estar `pending` e a próxima passada o
 * ignora — é assim que uma falha é reconciliada depois (o ciclo horário
 * repete a chamada para clientes cancelados).
 */
export async function cancelOpenGatewayPaymentsForSeries(input: {
  tenantId: string;
  space: string;
  clientId: string;
  /** Limite defensivo por passada. */
  limit?: number;
}): Promise<{ attempted: number; cancelled: number; failed: number }> {
  const result = { attempted: 0, cancelled: 0, failed: 0 };
  if (!isSpaceId(input.space)) return result;
  try {
    const invoices = await prisma.invoice.findMany({
      where: {
        tenantId: input.tenantId,
        space: input.space,
        clientId: input.clientId,
        recurrenceManagedBy: "CUSTOMER_LIFECYCLE",
        status: "CANCELLED",
        cancelReason: LIFECYCLE_CANCEL_REASON,
      },
      select: { id: true },
      orderBy: { cancelledAt: "desc" },
      take: input.limit ?? 50,
    });
    if (invoices.length === 0) return result;
    const open = await prisma.payment.findMany({
      where: {
        tenantId: input.tenantId,
        status: "pending",
        reference: { in: invoices.map((inv) => `invoice:${inv.id}`) },
      },
      select: { reference: true },
    });
    for (const payment of open) {
      const invoiceId = payment.reference?.slice("invoice:".length);
      if (!invoiceId) continue;
      result.attempted += 1;
      const outcome = await cancelPendingGatewayPaymentForInvoice({
        invoiceId,
        space: input.space,
        tenantId: input.tenantId,
      });
      if (outcome === "cancelled") result.cancelled += 1;
      if (outcome === "failed") result.failed += 1;
    }
  } catch {
    // Reconciliação best-effort: a próxima rodada tenta de novo.
  }
  return result;
}
