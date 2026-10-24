/**
 * POST /api/painel/prospect/searches/:id/archive — arquiva (soft delete) uma
 * pesquisa de prospecção. Recusa (409) se houver job AGENDADO/PROCESSANDO
 * vinculado — nunca arquiva uma busca que ainda está rodando. Nunca apaga
 * nada: empresas já coletadas e clientes/negócios já importados pro CRM
 * continuam intocados (ver o cabeçalho de `scrape/repository.ts`).
 */
import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@backend/lib/auth-guard";
import { handleApiError } from "@backend/lib/api";
import { archiveProspectSearch } from "@backend/lib/prospect/scrape/repository";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    await requireAuth();
    const { id } = await params;
    const search = await archiveProspectSearch(id);
    return NextResponse.json({ search });
  } catch (error) {
    return handleApiError(error);
  }
}
