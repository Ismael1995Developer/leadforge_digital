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
import { handleApiError } from "@/lib/api";
import {
  getPaymentById,
  gateway,
  updatePaymentByExternalId,
} from "@/lib/pagamentos";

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

    if (payment.status === "pending" && payment.externalId) {
      try {
        const fresh = await gateway.getPayment(payment.externalId);
        await updatePaymentByExternalId(payment.externalId, fresh);
        return NextResponse.json({
          payment: {
            ...payment,
            status: fresh.status,
            statusDetail: fresh.statusDetail,
            method: fresh.method ?? payment.method,
          },
          pix: fresh.pix ?? null,
          boleto: fresh.boleto ?? null,
          threeDs: fresh.threeDs ?? null,
        });
      } catch (err) {
        // Falha ao re-consultar o MP não pode quebrar o polling — devolve o
        // que já tínhamos localmente.
        console.error("[pagamentos/[id]] falha ao re-consultar MP:", err);
      }
    }

    return NextResponse.json({ payment });
  } catch (error) {
    return handleApiError(error);
  }
}
