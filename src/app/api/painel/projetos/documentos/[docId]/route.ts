import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@backend/lib/auth-guard";
import { handleApiError } from "@backend/lib/api";
import { deleteProjectDocument } from "@backend/lib/projetos/repository";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ docId: string }> };

/** DELETE /api/painel/projetos/documentos/[docId] — remove anexo (arquivo + registro). */
export async function DELETE(_req: NextRequest, { params }: Params) {
  try {
    await requireAuth();
    const { docId } = await params;
    await deleteProjectDocument(docId);
    return NextResponse.json({ ok: true });
  } catch (error) {
    return handleApiError(error);
  }
}
