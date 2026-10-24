/**
 * GET /api/public/logos-clientes/[id]/imagem — serve o logo de cliente (sem
 * autenticação). Usado na faixa de credibilidade de <ProvaSocial /> — logo
 * escolhido deliberadamente pela equipe pra divulgação pública, mesmo padrão
 * de /api/public/clientes/[id]/case-imagem.
 */

import { NextRequest, NextResponse } from "next/server";
import { handleApiError, NotFoundError } from "@backend/lib/api";
import { getClientLogoPath } from "@backend/lib/clientLogos/repository";
import { readUpload } from "@backend/lib/uploads/storage";
import { logoServingHeaders } from "@backend/lib/uploads/logo-image";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MIME_BY_EXT: Record<string, string> = {
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".webp": "image/webp",
  ".svg": "image/svg+xml",
};

type Params = { params: Promise<{ id: string }> };

export async function GET(_req: NextRequest, { params }: Params) {
  try {
    const { id } = await params;
    const filePath = await getClientLogoPath(id);
    if (!filePath) throw new NotFoundError("Logo não encontrado");

    const ext = filePath.slice(filePath.lastIndexOf(".")).toLowerCase();
    const buf = await readUpload(filePath);
    return new NextResponse(new Uint8Array(buf), {
      status: 200,
      headers: {
        ...logoServingHeaders(MIME_BY_EXT[ext] || "application/octet-stream"),
        "Content-Length": String(buf.length),
        "Cache-Control": "public, max-age=3600",
      },
    });
  } catch (error) {
    return handleApiError(error);
  }
}
