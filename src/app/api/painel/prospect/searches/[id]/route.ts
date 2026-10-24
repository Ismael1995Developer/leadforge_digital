/**
 * DELETE /api/painel/prospect/searches/:id — exclui DEFINITIVAMENTE uma
 * pesquisa de prospecção e tudo o que ela gerou (empresas coletadas,
 * execuções, trilha e logs do worker). Só admin: é irreversível. Clientes e
 * negócios já importados pro CRM continuam intocados. Recusa (409) com
 * busca em andamento. Arquivar (reversível) continua em `.../archive`.
 */
import { NextRequest, NextResponse } from "next/server";
import { requireAdmin } from "@backend/lib/auth-guard";
import { handleApiError } from "@backend/lib/api";
import { deleteProspectSearch } from "@backend/lib/prospect/scrape/repository";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function DELETE(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const user = await requireAdmin();
    const { id } = await params;
    const result = await deleteProspectSearch(id, user.id);
    return NextResponse.json(result);
  } catch (error) {
    return handleApiError(error);
  }
}
