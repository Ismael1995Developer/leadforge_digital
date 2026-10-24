/**
 * GET /api/painel/clientes/[id]/documentos/[docId]/download — stream
 * autenticado do disco. Mesmo padrão de
 * /api/painel/projetos/documentos/[docId]/download.
 */

import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@backend/lib/auth-guard";
import { handleApiError } from "@backend/lib/api";
import { getClientDocumentOrThrow } from "@backend/lib/planejamento-editorial/repository";
import { readUpload } from "@backend/lib/uploads/storage";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string; docId: string }> };

export async function GET(_req: NextRequest, { params }: Params) {
  try {
    await requireAuth();
    const { id, docId } = await params;
    const doc = await getClientDocumentOrThrow(id, docId);
    const buf = await readUpload(doc.filePath);
    return new NextResponse(new Uint8Array(buf), {
      status: 200,
      headers: {
        "Content-Type": doc.mimeType || "application/octet-stream",
        "Content-Disposition": `attachment; filename="${encodeURIComponent(doc.fileName)}"`,
        "Content-Length": String(buf.length),
      },
    });
  } catch (error) {
    return handleApiError(error);
  }
}
