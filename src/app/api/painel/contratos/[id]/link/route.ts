/**
 * GET /api/painel/contratos/[id]/link — link público de assinatura do
 * contrato (gera o token na primeira chamada). Serve o botão "Copiar link" da
 * aba de Contratos, para mandar por WhatsApp quando o e-mail não é o melhor
 * caminho — ou quando o envio falhou.
 */

import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@backend/lib/auth-guard";
import { handleApiError } from "@backend/lib/api";
import { getOrCreateContractLink } from "@backend/lib/contratos/repository";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export async function GET(_req: NextRequest, { params }: Params) {
  try {
    await requireAuth();
    const { id } = await params;
    const link = await getOrCreateContractLink(id);
    return NextResponse.json({ link });
  } catch (error) {
    return handleApiError(error);
  }
}
