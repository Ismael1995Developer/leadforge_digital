/**
 * GET /api/painel/propostas/versoes — histórico global de versões de propostas
 * (para Configurações → Histórico de versões, §24, tela 15). Admin-only.
 */

import { NextResponse } from "next/server";
import { requireAdmin } from "@backend/lib/auth-guard";
import { handleApiError } from "@backend/lib/api";
import { listAllProposalVersions } from "@backend/lib/propostas/repository";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  try {
    await requireAdmin();
    const versions = await listAllProposalVersions();
    return NextResponse.json({ versions });
  } catch (error) {
    return handleApiError(error);
  }
}
