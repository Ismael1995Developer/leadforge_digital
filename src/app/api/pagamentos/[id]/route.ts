/**
 * GET /api/pagamentos/[id] — consulta o status de um pagamento (id interno).
 * Usado pelo checkout pra mostrar o resultado / fazer polling do Pix e do
 * desafio 3DS. Enquanto o status local estiver "pending", re-busca ao vivo no
 * Mercado Pago (em vez de confiar só no webhook) — em dev/teste não há URL
 * pública recebendo webhook, e o desafio 3DS só é confirmado depois que o
 * banco emissor libera. Público (o checkout é público); só expõe campos
 * não-sensíveis.
 */

import { NextRequest, NextResponse } from "next/server";
import { handleApiError } from "@backend/lib/api";
import {
  getPaymentById,
  gateway,
  updatePaymentByExternalId,
} from "@backend/lib/pagamentos";
import { settleInvoiceFromApprovedPayment } from "@backend/lib/cobranca";
import { settleSitePackagePurchaseFromApprovedPayment } from "@backend/lib/sitePackages/checkout";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export async function GET(_req: NextRequest, { params }: Params) {
  try {
    const { id } = await params;
    const payment = await getPaymentById(id);
    if (!payment) {
      return NextResponse.json(
        { error: "Pagamento não encontrado." },
        { status: 404 },
      );
    }
    const paymentView = {
      id: payment.id,
      externalId: payment.externalId,
      status: payment.status,
      statusDetail: payment.statusDetail,
      amount: payment.amount,
      method: payment.method,
      description: payment.description,
      createdAt: payment.createdAt,
    };

    const settlementMayNeedRetry =
      payment.status === "approved" &&
      (payment.reference?.startsWith("invoice:") ||
        payment.reference?.startsWith("sitepkgcheckout:"));
    if (
      (payment.status === "pending" || settlementMayNeedRetry) &&
      payment.externalId
    ) {
      try {
        const fresh = await gateway.getPayment(payment.externalId);
        const updated = await updatePaymentByExternalId(
          payment.externalId,
          fresh,
        );
        if (updated && fresh.status === "approved") {
          await settleInvoiceFromApprovedPayment(updated, fresh);
          await settleSitePackagePurchaseFromApprovedPayment(
            updated.reference,
            updated.id,
          );
        }
        return NextResponse.json({
          payment: {
            ...paymentView,
            status: fresh.status,
            statusDetail: fresh.statusDetail,
            method: fresh.method ?? payment.method,
          },
          pix: fresh.pix ?? null,
          boleto: fresh.boleto ?? null,
          threeDs: fresh.threeDs ?? null,
        });
      } catch {
        // Falha ao re-consultar o MP não pode quebrar o polling — devolve o
        // que já tínhamos localmente.
        console.error("[pagamentos/[id]] falha ao re-consultar MP", {
          paymentId: payment.id,
        });
      }
    }

    return NextResponse.json({ payment: paymentView });
  } catch (error) {
    return handleApiError(error);
  }
}
