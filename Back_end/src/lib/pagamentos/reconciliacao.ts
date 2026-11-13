/**
 * Reconsulta autenticada do Mercado Pago → status local → baixa (Bug-002, 3.5).
 *
 * `applyGatewayResult` é o caminho único do webhook, do `GET /api/pagamentos/:id`
 * e da rotina `pagamentos-reconciliacao`. Sem ela, um Pix ou boleto pago com o
 * webhook perdido (API fora do ar, tentativas do MP esgotadas) e a tela de
 * pendente fechada nunca dava baixa.
 *
 * Fora do `index.ts` de propósito: `lib/cobranca` importa o índice deste módulo,
 * e exportar daqui reabriria o ciclo cobranca → pagamentos → cobranca.
 *
 * Idempotente: a baixa da fatura é um `updateMany` condicional
 * (PENDING → PAID) e a do pacote é única por `paymentReference` (FIX.12).
 * Rodar junto com o webhook, ou duas vezes, não duplica nada.
 */

import type { Prisma } from "@prisma/client";
import { settleInvoiceFromApprovedPayment } from "@backend/lib/cobranca";
import { logCritical } from "@backend/lib/observability/logger";
import { prisma } from "@backend/lib/prisma";
import { settleSitePackagePurchaseFromApprovedPayment } from "@backend/lib/sitePackages/checkout";
import {
  SERVICE_REFERENCE_PREFIX,
  settleSaasServiceOrderFromApprovedPayment,
  unsettledServicePaymentIds,
} from "@backend/lib/saas-billing/service-orders";
import { gateway as defaultGateway } from "./index";
import { updatePaymentByExternalId } from "./repository";
import type { PaymentGateway, PaymentResult } from "./types";

const INVOICE_PREFIX = "invoice:";
const SITE_PACKAGE_PREFIX = "sitepkgcheckout:";

/** Estados em que o pagamento ainda pode virar aprovado no Mercado Pago. */
const OPEN_STATUSES = ["pending", "in_process", "authorized"];

/** Boleto vence em até 3 dias úteis; 10 dias cobre a compensação com folga. */
export const RECONCILIATION_WINDOW_DAYS = 10;
export const RECONCILIATION_DEFAULT_LIMIT = 50;

/**
 * Grava o resultado do gateway no Payment e, se aprovado, dá baixa na fatura
 * e no pacote do site. Devolve o Payment atualizado (ou null se não existir).
 */
export async function applyGatewayResult(
  externalId: string,
  result: PaymentResult,
) {
  const payment = await updatePaymentByExternalId(externalId, result);
  if (payment && result.status === "approved") {
    await settleInvoiceFromApprovedPayment(payment, result);
    await settleSitePackagePurchaseFromApprovedPayment(
      payment.reference,
      payment.id,
    );
    await settleSaasServiceOrderFromApprovedPayment(
      payment.reference,
      payment.id,
    );
  }
  return payment;
}

export interface PaymentReconciliationResult {
  scanned: number;
  /** Status diferente do que estava gravado. */
  changed: number;
  approved: number;
  failed: number;
}

interface Candidate {
  id: string;
  externalId: string;
  status: string;
  reference: string | null;
}

/**
 * Aprovados cuja baixa ainda não aconteceu: fatura ainda PENDING, ou pacote sem
 * o serviço contratado deste pagamento. Fatura já paga (por este pagamento ou à
 * mão) fica de fora — reprocessar só repetiria o log de conflito a cada rodada.
 */
async function approvedStillUnsettled(
  approved: Candidate[],
): Promise<Set<string>> {
  const invoiceIds = approved
    .filter((p) => p.reference?.startsWith(INVOICE_PREFIX))
    .map((p) => p.reference!.slice(INVOICE_PREFIX.length));
  const packagePaymentIds = approved
    .filter((p) => p.reference?.startsWith(SITE_PACKAGE_PREFIX))
    .map((p) => p.id);
  const unsettledServices = await unsettledServicePaymentIds(approved);

  const [pendingInvoices, settledPackages] = await Promise.all([
    invoiceIds.length
      ? prisma.invoice.findMany({
          where: { id: { in: invoiceIds }, status: "PENDING", deletedAt: null },
          select: { id: true },
        })
      : [],
    packagePaymentIds.length
      ? prisma.contractedService.findMany({
          where: {
            paymentReference: { in: packagePaymentIds },
            deletedAt: null,
          },
          select: { paymentReference: true },
        })
      : [],
  ]);
  const pendingInvoiceIds = new Set(pendingInvoices.map((i) => i.id));
  const settledPackageIds = new Set(
    settledPackages.map((s) => s.paymentReference),
  );

  const unsettled = new Set<string>();
  for (const p of approved) {
    if (p.reference?.startsWith(INVOICE_PREFIX)) {
      if (pendingInvoiceIds.has(p.reference.slice(INVOICE_PREFIX.length))) {
        unsettled.add(p.id);
      }
    } else if (p.reference?.startsWith(SERVICE_REFERENCE_PREFIX)) {
      if (unsettledServices.has(p.id)) unsettled.add(p.id);
    } else if (!settledPackageIds.has(p.id)) {
      unsettled.add(p.id);
    }
  }
  return unsettled;
}

/**
 * Reconsulta no Mercado Pago os pagamentos recentes ainda em aberto e os
 * aprovados com baixa pendente, os mais antigos primeiro. Sistema, sem sessão:
 * a baixa confere tenant e espaço da fatura contra os do próprio Payment.
 */
export async function reconcilePendingPayments(
  options: {
    now?: Date;
    limit?: number;
    gateway?: Pick<PaymentGateway, "getPayment">;
  } = {},
): Promise<PaymentReconciliationResult> {
  const now = options.now ?? new Date();
  const limit = options.limit ?? RECONCILIATION_DEFAULT_LIMIT;
  const gw = options.gateway ?? defaultGateway;
  const since = new Date(
    now.getTime() - RECONCILIATION_WINDOW_DAYS * 24 * 60 * 60 * 1000,
  );

  const where: Prisma.PaymentWhereInput = {
    provider: "mercadopago",
    externalId: { not: null },
    createdAt: { gte: since, lte: now },
    OR: [
      { status: { in: OPEN_STATUSES } },
      {
        status: "approved",
        OR: [
          { reference: { startsWith: INVOICE_PREFIX } },
          { reference: { startsWith: SITE_PACKAGE_PREFIX } },
          { reference: { startsWith: SERVICE_REFERENCE_PREFIX } },
        ],
      },
    ],
  };
  const rows = await prisma.payment.findMany({
    where,
    select: { id: true, externalId: true, status: true, reference: true },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
  });
  const candidates = rows as Candidate[];
  const unsettled = await approvedStillUnsettled(
    candidates.filter((p) => p.status === "approved"),
  );
  const batch = candidates
    .filter((p) => p.status !== "approved" || unsettled.has(p.id))
    .slice(0, limit);

  const result: PaymentReconciliationResult = {
    scanned: batch.length,
    changed: 0,
    approved: 0,
    failed: 0,
  };
  for (const payment of batch) {
    try {
      const fresh = await gw.getPayment(payment.externalId);
      await applyGatewayResult(payment.externalId, fresh);
      if (fresh.status !== payment.status) result.changed++;
      if (fresh.status === "approved") result.approved++;
    } catch (error) {
      result.failed++;
      try {
        await logCritical({
          scope: "pagamentos",
          action: "pagamentos-reconciliacao",
          error,
          message:
            "Falha ao reconciliar pagamento pendente com o Mercado Pago.",
          metadata: {
            paymentId: payment.id,
            paymentIdExterno: payment.externalId,
            statusAnterior: payment.status,
          },
        });
      } catch {
        // logCritical não deveria lançar; o lote segue.
      }
    }
  }
  return result;
}
