/**
 * GET /api/painel/arquivos — lista os relatórios arquivados do espaço ativo
 * (histórico de arquivamentos por retenção). Apenas autenticado.
 */

import { NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth-guard";
import { handleApiError } from "@/lib/api";
import { listArchivedReports } from "@/lib/retencao/repository";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  try {
    await requireAuth();
    const reports = await listArchivedReports();
    return NextResponse.json({ reports });
  } catch (error) {
    return handleApiError(error);
  }
}
