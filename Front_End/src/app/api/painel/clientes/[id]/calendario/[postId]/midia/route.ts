/**
 * POST /api/painel/clientes/[id]/calendario/[postId]/midia — envia uma
 * mídia (imagem/vídeo) pro item do calendário. `id` (clientId) só está na
 * rota por simetria de URL; a checagem real é por `postId`.
 */

import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@backend/lib/auth-guard";
import { BadRequestError, handleApiError } from "@backend/lib/api";
import { addPostMedia } from "@backend/lib/calendario-editorial/media-repository";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ postId: string }> };

export async function POST(req: NextRequest, { params }: Params) {
  try {
    await requireAuth();
    const { postId } = await params;
    const form = await req.formData();
    const file = form.get("file");
    if (!(file instanceof File)) {
      throw new BadRequestError("Envie um arquivo.");
    }
    const media = await addPostMedia(postId, file);
    return NextResponse.json({ media }, { status: 201 });
  } catch (error) {
    return handleApiError(error);
  }
}
