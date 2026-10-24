/**
 * GET /api/painel/prospect/searches — histórico de pesquisas de prospecção
 * (Google Maps) do espaço ativo. `?includeArchived=1` também traz as
 * arquivadas (aba "Arquivadas" da UI); por padrão só as ativas. Paginada:
 * `?page=N` → `{ searches, total, page, pageSize }`.
 */
import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@backend/lib/auth-guard";
import { handleApiError } from "@backend/lib/api";
import { listProspectSearches } from "@backend/lib/prospect/scrape/repository";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    await requireAuth();
    const { searchParams } = new URL(req.url);
    const includeArchived = searchParams.get("includeArchived") === "1";
    const page = Math.max(1, Number(searchParams.get("page")) || 1);
    return NextResponse.json(
      await listProspectSearches({ includeArchived, page }),
    );
  } catch (error) {
    return handleApiError(error);
  }
}
