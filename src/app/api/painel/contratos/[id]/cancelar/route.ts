/**
 * POST /api/painel/contratos/[id]/cancelar — cancelamento manual do contrato.
 * Interrompe a cobrança: as faturas pendentes são canceladas e, quando o
 * pagamento já existe no gateway e ainda não foi capturado, também é cancelado
 * lá. Cobrança já paga NUNCA é estornada automaticamente — volta na resposta
 * (`paidInvoices`) para tratamento administrativo.
 *
 * Ver lib/contratos.cancelContract.
 */

import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@backend/lib/auth-guard";
import { handleApiError } from "@backend/lib/api";
import { cancelContract } from "@backend/lib/contratos/repository";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export async function POST(_req: NextRequest, { params }: Params) {
  try {
    const user = await requireAuth();
    const { id } = await params;
    const result = await cancelContract(id, {
      reason: "manual",
      userId: user.id,
    });
    return NextResponse.json({
      contract: result.contract,
      cancelledInvoices: result.cancelledInvoices,
      paidInvoices: result.paidInvoices,
    });
  } catch (error) {
    return handleApiError(error);
  }
}
