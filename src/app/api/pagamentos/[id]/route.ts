/**
 * GET /api/pagamentos/[id] — consulta o status de um pagamento (id interno).
 * Usado pelo checkout pra mostrar o resultado / fazer polling do Pix.
 * Público (o checkout é público); só expõe campos não-sensíveis.
 */

import { NextRequest, NextResponse } from "next/server";
import { handleApiError } from "@/lib/api";
import { getPaymentById } from "@/lib/pagamentos";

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
    return NextResponse.json({ payment });
  } catch (error) {
    return handleApiError(error);
  }
}
