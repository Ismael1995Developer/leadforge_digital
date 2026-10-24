/**
 * GET /api/painel/propostas/[id]/versoes — histórico de versões de uma
 * proposta (§24). Ver lib/propostas.listProposalVersions.
 */

import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@backend/lib/auth-guard";
import { handleApiError } from "@backend/lib/api";
import { listProposalVersions } from "@backend/lib/propostas/repository";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export async function GET(_req: NextRequest, { params }: Params) {
  try {
    await requireAuth();
    const { id } = await params;
    const versions = await listProposalVersions(id);
    return NextResponse.json({ versions });
  } catch (error) {
    return handleApiError(error);
  }
}
