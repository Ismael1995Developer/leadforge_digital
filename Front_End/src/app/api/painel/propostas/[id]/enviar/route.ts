/**
 * POST /api/painel/propostas/[id]/enviar — transiciona DRAFT → SENT
 * explicitamente (§13). Ação intencional do comercial, distinta dos efeitos
 * colaterais atuais (abrir o link público, copiar/compartilhar no painel).
 * Ver lib/propostas.sendProposal.
 */

import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@backend/lib/auth-guard";
import { handleApiError } from "@backend/lib/api";
import { sendProposal } from "@backend/lib/propostas/repository";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export async function POST(_req: NextRequest, { params }: Params) {
  try {
    const user = await requireAuth();
    const { id } = await params;
    const proposal = await sendProposal(id, undefined, user.id);
    return NextResponse.json({ proposal });
  } catch (error) {
    return handleApiError(error);
  }
}
