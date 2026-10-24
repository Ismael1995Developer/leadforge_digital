/**
 * POST /api/painel/propostas/[id]/definir-atual — "Definir como atual"
 * (PR 6, decisão 9). Marca esta Proposal como a comercial atual/canônica
 * do seu Deal, desmarcando as demais. Só faz sentido quando a UI já
 * detectou ambiguidade (`deriveCanonicalProposal` sem vencedora) — a
 * função do repositório também rejeita propostas sem `dealId` ou já
 * recusadas/expiradas/canceladas. Ver lib/propostas.setProposalAsCurrent.
 */

import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@backend/lib/auth-guard";
import { handleApiError } from "@backend/lib/api";
import { setProposalAsCurrent } from "@backend/lib/propostas/repository";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export async function POST(_req: NextRequest, { params }: Params) {
  try {
    await requireAuth();
    const { id } = await params;
    const proposal = await setProposalAsCurrent(id);
    return NextResponse.json({ proposal });
  } catch (error) {
    return handleApiError(error);
  }
}
