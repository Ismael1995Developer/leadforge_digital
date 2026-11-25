import { NextRequest, NextResponse } from "next/server";
import { requireSessionAuth } from "@backend/lib/auth-guard";
import { getReceiptPdfForHolder } from "@backend/lib/saas-billing/receipt-access";
import { documentDownloadHeaders } from "@backend/lib/tickets/attachment-serving";
import { billingResponse } from "../../../assinaturas/respond";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const CHARGE_ID = /^[a-zA-Z0-9_-]{8,40}$/;

/**
 * Baixa o recibo em PDF de um pagamento da PRÓPRIA organização (Feature-060).
 * Cobrança de outra organização responde 404, igual a uma que não existe.
 */
export async function GET(
  _req: NextRequest,
  context: { params: Promise<{ chargeId: string }> },
) {
  try {
    const me = await requireSessionAuth();
    const { chargeId } = await context.params;
    if (!CHARGE_ID.test(chargeId)) {
      return NextResponse.json(
        { error: "Recibo não encontrado.", code: "NOT_FOUND" },
        { status: 404, headers: { "Cache-Control": "no-store" } },
      );
    }
    const file = await getReceiptPdfForHolder(me.id, chargeId);
    return new NextResponse(Buffer.from(file.bytes), {
      status: 200,
      headers: {
        ...documentDownloadHeaders(file.fileName, file.bytes),
        "Cache-Control": "private, no-store",
      },
    });
  } catch (error) {
    return billingResponse(error);
  }
}
