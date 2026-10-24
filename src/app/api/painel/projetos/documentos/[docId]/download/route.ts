import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@backend/lib/auth-guard";
import { handleApiError, NotFoundError } from "@backend/lib/api";
import { getProjectDocumentForDownload } from "@backend/lib/projetos/repository";
import { readUpload } from "@backend/lib/uploads/storage";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ docId: string }> };

/** GET /api/painel/projetos/documentos/[docId]/download — stream do arquivo (auth). */
export async function GET(_req: NextRequest, { params }: Params) {
  try {
    await requireAuth();
    const { docId } = await params;
    const found = await getProjectDocumentForDownload(docId);
    if (!found?.doc.filePath)
      throw new NotFoundError("Documento não encontrado");

    const buf = await readUpload(found.doc.filePath);
    const fileName = found.doc.fileName || "arquivo";
    return new NextResponse(new Uint8Array(buf), {
      status: 200,
      headers: {
        "Content-Type": found.doc.mimeType || "application/octet-stream",
        "Content-Disposition": `inline; filename="${encodeURIComponent(fileName)}"`,
        "Content-Length": String(buf.length),
      },
    });
  } catch (error) {
    return handleApiError(error);
  }
}
