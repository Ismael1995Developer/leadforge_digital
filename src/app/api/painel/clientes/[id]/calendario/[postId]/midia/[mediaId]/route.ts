/**
 * GET/DELETE /api/painel/clientes/[id]/calendario/[postId]/midia/[mediaId]
 * — stream (autenticado) ou remove uma mídia do item do calendário.
 */

import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@backend/lib/auth-guard";
import { handleApiError, NotFoundError } from "@backend/lib/api";
import {
  getPostMediaForDownload,
  removePostMedia,
} from "@backend/lib/calendario-editorial/media-repository";
import { readUpload } from "@backend/lib/uploads/storage";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ postId: string; mediaId: string }> };

export async function GET(_req: NextRequest, { params }: Params) {
  try {
    await requireAuth();
    const { mediaId } = await params;
    const media = await getPostMediaForDownload(mediaId);
    if (!media) throw new NotFoundError("Mídia não encontrada");

    const buf = await readUpload(media.filePath);
    return new NextResponse(new Uint8Array(buf), {
      status: 200,
      headers: {
        "Content-Type": media.mimeType,
        "Content-Length": String(buf.length),
        "Cache-Control": "private, max-age=3600",
      },
    });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function DELETE(_req: NextRequest, { params }: Params) {
  try {
    await requireAuth();
    const { postId, mediaId } = await params;
    await removePostMedia(postId, mediaId);
    return NextResponse.json({ ok: true });
  } catch (error) {
    return handleApiError(error);
  }
}
