/**
 * POST /api/painel/contratos/[id]/enviar — envia (ou reenvia, com
 * `?resend=1`) o contrato por e-mail com o link de assinatura, e transiciona
 * DRAFT → SENT (= aguardando assinatura). Ver lib/contratos.sendContract.
 *
 * Falha de e-mail responde 200 com `sent: false` e o motivo: o contrato já
 * existe e continua disponível para copiar o link ou tentar de novo — tratar
 * isso como erro faria a interface sugerir que o documento se perdeu.
 */

import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@backend/lib/auth-guard";
import { handleApiError } from "@backend/lib/api";
import { sendContract } from "@backend/lib/contratos/repository";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export async function POST(req: NextRequest, { params }: Params) {
  try {
    const user = await requireAuth();
    const { id } = await params;
    const resend = req.nextUrl.searchParams.get("resend") === "1";
    const result = await sendContract(id, { resend, userId: user.id });
    return NextResponse.json({
      contract: result.contract,
      sent: result.sent,
      sentTo: result.sentTo,
      error: result.error,
    });
  } catch (error) {
    return handleApiError(error);
  }
}
