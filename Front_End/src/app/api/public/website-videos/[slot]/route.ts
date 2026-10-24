/**
 * GET /api/public/website-videos/[slot] — serve (sem autenticação) o vídeo
 * enviado pelo painel para um dos 3 slots configuráveis em Comercial >
 * Website (demo, funil, tarefas). Conteúdo de marketing público, escolhido
 * deliberadamente pela equipe — mesmo princípio de
 * /api/public/clientes/[id]/case-imagem.
 */

import { NextRequest, NextResponse } from "next/server";
import { handleApiError, NotFoundError } from "@backend/lib/api";
import { getVideoUploadPath } from "@backend/lib/provaSocial/repository";
import {
  VIDEO_UPLOAD_SLOTS,
  type VideoUploadSlot,
} from "@backend/lib/provaSocial/types";
import { readUpload } from "@backend/lib/uploads/storage";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MIME_BY_EXT: Record<string, string> = {
  ".mp4": "video/mp4",
  ".webm": "video/webm",
  ".mov": "video/quicktime",
};

type Params = { params: Promise<{ slot: string }> };

export async function GET(_req: NextRequest, { params }: Params) {
  try {
    const { slot } = await params;
    if (!VIDEO_UPLOAD_SLOTS.includes(slot as VideoUploadSlot)) {
      throw new NotFoundError("Vídeo não encontrado");
    }
    const filePath = await getVideoUploadPath(slot as VideoUploadSlot);
    if (!filePath) throw new NotFoundError("Vídeo não encontrado");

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
