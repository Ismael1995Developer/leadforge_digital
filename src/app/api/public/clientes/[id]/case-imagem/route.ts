/**
 * GET /api/public/clientes/[id]/case-imagem — serve a foto de case (sem
 * autenticação). Usada nas propostas comerciais públicas para exibir os
 * clientes estratégicos. Não é sensível: é uma foto/print que a equipe
 * escolheu deliberadamente para divulgação (ver ClienteDetail.tsx).
 */

import { NextRequest, NextResponse } from "next/server";
import { handleApiError, NotFoundError } from "@backend/lib/api";
import { getClientCaseImagePath } from "@backend/lib/clientes/repository";
import { readUpload } from "@backend/lib/uploads/storage";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MIME_BY_EXT: Record<string, string> = {
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".webp": "image/webp",
};

type Params = { params: Promise<{ id: string }> };

export async function GET(_req: NextRequest, { params }: Params) {
  try {
    const { id } = await params;
    const filePath = await getClientCaseImagePath(id);
    if (!filePath) throw new NotFoundError("Imagem não encontrada");

    const ext = filePath.slice(filePath.lastIndexOf(".")).toLowerCase();
    const buf = await readUpload(filePath);
    return new NextResponse(new Uint8Array(buf), {
      status: 200,
      headers: {
        "Content-Type": MIME_BY_EXT[ext] || "application/octet-stream",
        "Content-Length": String(buf.length),
        "Cache-Control": "public, max-age=3600",
      },
    });
  } catch (error) {
    return handleApiError(error);
  }
}
