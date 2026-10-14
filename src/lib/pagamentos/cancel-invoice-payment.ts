/**
 * Cancela no gateway o pagamento ainda PENDENTE de uma fatura — extraído de
 * `contratos/repository.ts` (PR 4C.2) para ser reaproveitado pelo ciclo de
 * vida sem duplicar a regra.
 *
 * Só serve para pagamento ainda NÃO capturado (Pix/boleto aguardando).
 * Pagamento aprovado é reembolso, operação diferente, que nunca é feita
 * automaticamente: o Mercado Pago recusa cancelar uma order já processada e
 * essa recusa vira falha registrada, nunca mudança de status local.
 *
 * Contrato:
 * - NUNCA lança e NUNCA mexe na fatura: o cancelamento da fatura já foi
 *   decidido por quem chama; aqui só se tenta parar a cobrança no provedor;
 * - sucesso → atualiza o `Payment` local com o resultado do provedor (assim o
 *   reparo posterior não tenta cancelar de novo);
 * - falha → `billing.cancel_failed` na trilha comercial + CRITICAL técnico
 *   (sem token nem payload cru) e o pagamento continua `pending`, o que
 *   permite uma nova tentativa depois (idempotente).
 */

import { prisma } from "@/lib/prisma";
import { logCommercialEvent } from "@/lib/comercial/eventos";
import { logCritical } from "@/lib/observability/logger";
import { gateway } from "./index";
import { updatePaymentByExternalId } from "./repository";
import type { SpaceId } from "@/lib/spaces/config";

export type GatewayCancelOutcome = "none" | "cancelled" | "failed";

export async function cancelPendingGatewayPaymentForInvoice(input: {
  invoiceId: string;
  space: SpaceId;
  /** Quando conhecido, escopa a busca do pagamento ao tenant. */
  tenantId?: string;
  contractId?: string | null;
  userId?: string | null;
}): Promise<GatewayCancelOutcome> {
  const { invoiceId, space } = input;
  const payment = await prisma.payment.findFirst({
    where: {
      reference: `invoice:${invoiceId}`,
      status: "pending",
      ...(input.tenantId ? { tenantId: input.tenantId } : {}),
    },
    select: { id: true, externalId: true },
    orderBy: { createdAt: "desc" },
  });
  if (!payment?.externalId) return "none";

  try {
    const result = await gateway.cancelPayment(payment.externalId);
    try {
      // Reflete o cancelamento no Payment local; se isto falhar o provedor já
      // cancelou — o webhook de cancelamento do próprio MP corrige depois.
      await updatePaymentByExternalId(payment.externalId, result);
    } catch {
      // nunca desfaz um cancelamento que o provedor já aceitou
    }
    await logCommercialEvent({
      tenantId: input.tenantId,
      space,
      type: "billing.cancelled",
      message: `Pagamento pendente ${payment.externalId} cancelado no gateway.`,
      contractId: input.contractId ?? undefined,
      invoiceId,
      userId: input.userId ?? undefined,
    });
    return "cancelled";
  } catch (err) {
    const reason = String((err as Error)?.message ?? "erro")
      .replace(/\s+/g, " ")
      .slice(0, 200);
    await logCommercialEvent({
      tenantId: input.tenantId,
      space,
      type: "billing.cancel_failed",
      message: `Fatura cancelada no sistema, mas o pagamento ${payment.externalId} não pôde ser cancelado no gateway: ${reason} Verifique no painel do provedor.`,
      contractId: input.contractId ?? undefined,
      invoiceId,
      userId: input.userId ?? undefined,
    });
    // CRITICAL: a Invoice já está CANCELLED internamente, mas a cobrança pode
    // continuar ATIVA no gateway — complementa o billing.cancel_failed acima
    // (fato comercial) com o contexto técnico, nunca o substitui.
    try {
      await logCritical({
        scope: "pagamentos",
        action: "gateway-payment",
        error: err,
        message: `Fatura ${invoiceId} cancelada localmente, mas o pagamento ${payment.externalId} não pôde ser cancelado no gateway.`,
        space,
        metadata: {
          invoiceId,
          contractId: input.contractId ?? undefined,
          externalPaymentId: payment.externalId,
        },
      });
    } catch {
      // logCritical não deveria lançar — se lançar, não pode propagar (esta
      // função nunca lança, mesma regra do catch acima).
    }
    return "failed";
  }
}
