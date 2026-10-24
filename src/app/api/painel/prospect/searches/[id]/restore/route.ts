/**
 * POST /api/painel/prospect/searches/:id/restore — desarquiva uma pesquisa
 * (limpa `deletedAt`). Nada mais muda: contagens, empresas e jobs continuam
 * os mesmos de antes do arquivamento.
 */
import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@backend/lib/auth-guard";
import { handleApiError } from "@backend/lib/api";
import { restoreProspectSearch } from "@backend/lib/prospect/scrape/repository";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    await requireAuth();
    const { id } = await params;
    const search = await restoreProspectSearch(id);
    return NextResponse.json({ search });
  } catch (error) {
    return handleApiError(error);
  }
}
