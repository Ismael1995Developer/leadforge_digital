/**
 * POST /api/painel/prospect/searches/excluir-falhas — "Excluir as com
 * falha": exclui definitivamente as pesquisas informadas cuja execução mais
 * recente terminou em FALHA. Só admin. O critério é reconferido no servidor
 * para cada id; o que não se qualifica volta em `skipped`, com o motivo.
 */
import { NextRequest, NextResponse } from "next/server";
import { requireAdmin } from "@backend/lib/auth-guard";
import { handleApiError } from "@backend/lib/api";
import { deleteFailedProspectSearches } from "@backend/lib/prospect/scrape/repository";
import { deleteFailedSearchesSchema } from "@backend/lib/prospect/scrape/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  try {
    const user = await requireAdmin();
    const { ids } = deleteFailedSearchesSchema.parse(await req.json());
    const result = await deleteFailedProspectSearches(ids, user.id);
    return NextResponse.json(result);
  } catch (error) {
    return handleApiError(error);
  }
}
