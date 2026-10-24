/**
 * POST /api/painel/propostas/[id]/renegociar — PR 8 (item 2): ação dedicada
 * "Renegociar" numa Proposal REJECTED. Move o Deal vinculado pra
 * "renegociacao" e cria o follow-up de recuperação, sem armar o contador
 * automático de 7 dias (decisão humana, não expiração). Ver
 * lib/propostas.renegotiateRejectedProposal.
 */

import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@backend/lib/auth-guard";
import { handleApiError } from "@backend/lib/api";
import { renegotiateRejectedProposal } from "@backend/lib/propostas/repository";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export async function POST(_req: NextRequest, { params }: Params) {
  try {
    const user = await requireAuth();
    const { id } = await params;
    const result = await renegotiateRejectedProposal(id, user.id);
    return NextResponse.json(result);
  } catch (error) {
    return handleApiError(error);
  }
}
