/**
 * POST /api/painel/propostas/[id]/aprovar — libera uma proposta cuja margem
 * ficou abaixo da mínima (§2.2). Admin-only. Ver lib/propostas.approveProposal.
 */

import { NextRequest, NextResponse } from "next/server";
import { requireAdmin } from "@backend/lib/auth-guard";
import { handleApiError } from "@backend/lib/api";
import { approveProposal } from "@backend/lib/propostas/repository";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export async function POST(_req: NextRequest, { params }: Params) {
  try {
    const user = await requireAdmin();
    const { id } = await params;
    const proposal = await approveProposal(id, user.id);
    return NextResponse.json({ proposal });
  } catch (error) {
    return handleApiError(error);
  }
}
