/**
 * GET /api/painel/prospect/searches — histórico de pesquisas de prospecção
 * (Google Maps) do espaço ativo. `?includeArchived=1` também traz as
 * arquivadas (aba "Arquivadas" da UI); por padrão só as ativas.
 */
import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth-guard";
import { handleApiError } from "@/lib/api";
import { listProspectSearches } from "@/lib/prospect/scrape/repository";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    await requireAuth();
    const { searchParams } = new URL(req.url);
    const includeArchived = searchParams.get("includeArchived") === "1";
    const searches = await listProspectSearches({ includeArchived });
    return NextResponse.json({ searches });
  } catch (error) {
    return handleApiError(error);
  }
}
