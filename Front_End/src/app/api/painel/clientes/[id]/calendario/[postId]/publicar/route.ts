/**
 * POST /api/painel/clientes/[id]/calendario/[postId]/publicar — dispara a
 * publicação orgânica do post pelo motor N8N (categoria de automação
 * `post-publish`). Retorna `triggered` (nº de automações acionadas): 0 quer
 * dizer que nenhuma automação de publicação está configurada no N8N ainda.
 */

import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@backend/lib/auth-guard";
import { handleApiError } from "@backend/lib/api";
import { requestPublish } from "@backend/lib/calendario-editorial/repository";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string; postId: string }> };

export async function POST(_req: NextRequest, { params }: Params) {
  try {
    await requireAuth();
    const { id, postId } = await params;
    const result = await requestPublish(id, postId);
    return NextResponse.json(result);
  } catch (error) {
    return handleApiError(error);
  }
}
