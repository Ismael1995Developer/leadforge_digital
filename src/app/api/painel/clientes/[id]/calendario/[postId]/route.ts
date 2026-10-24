/**
 * PATCH/DELETE /api/painel/clientes/[id]/calendario/[postId] — edita/exclui
 * um item do Calendário Editorial. `id` (clientId) só está na rota por
 * simetria de URL; a busca/checagem real é por `postId`.
 */

import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@backend/lib/auth-guard";
import { handleApiError } from "@backend/lib/api";
import {
  updateContentPost,
  deleteContentPost,
} from "@backend/lib/calendario-editorial/repository";
import { contentPostUpdateSchema } from "@backend/lib/calendario-editorial/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string; postId: string }> };

export async function PATCH(req: NextRequest, { params }: Params) {
  try {
    await requireAuth();
    const { postId } = await params;
    const body = await req.json();

    const parsed = contentPostUpdateSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Dados inválidos.", issues: parsed.error.issues },
        { status: 400 },
      );
    }

    const post = await updateContentPost(postId, parsed.data);
    return NextResponse.json({ post });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function DELETE(_req: NextRequest, { params }: Params) {
  try {
    await requireAuth();
    const { postId } = await params;

    await deleteContentPost(postId);
    return NextResponse.json({ ok: true });
  } catch (error) {
    return handleApiError(error);
  }
}
