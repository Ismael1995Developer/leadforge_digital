/**
 * POST /api/pagamentos/[id]/cancelar — cancela um pagamento Pix/boleto ainda
 * pendente (id interno). Público (o checkout é público, sem sessão de admin)
 * — só cancela o pagamento que o cliente acabou de criar, nada sensível é
 * exposto. Não serve pra estornar um pagamento já aprovado (isso é reembolso,
 * operação diferente, fora de escopo aqui).
 */

import { NextRequest, NextResponse } from "next/server";
import {
  BadRequestError,
  NotFoundError,
  handleApiError,
} from "@backend/lib/api";
import {
  gateway,
  getPaymentById,
  updatePaymentByExternalId,
} from "@backend/lib/pagamentos";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export async function POST(_req: NextRequest, { params }: Params) {
  try {
    const { id } = await params;
    const payment = await getPaymentById(id);
    if (!payment) throw new NotFoundError("Pagamento não encontrado.");
    if (payment.status !== "pending") {
      throw new BadRequestError(
        "Só é possível cancelar um pagamento pendente.",
      );
    }
    if (!payment.externalId) {
      throw new BadRequestError("Pagamento sem referência no provedor.");
    }

    const result = await gateway.cancelPayment(payment.externalId);
    await updatePaymentByExternalId(payment.externalId, result);

    return NextResponse.json({
      payment: {
        ...payment,
        status: result.status,
        statusDetail: result.statusDetail,
      },
    });
  } catch (error) {
    return handleApiError(error);
  }
}
