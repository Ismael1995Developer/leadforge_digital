/**
 * GET /api/painel/clientes/[id]/publicacoes — histórico de publicação orgânica
 * do cliente: posts prontos para publicar (APROVADO) e já publicados
 * (PUBLICADO). Ver lib/calendario-editorial/repository.
 */

import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@backend/lib/auth-guard";
import { handleApiError } from "@backend/lib/api";
import { listPublicacoes } from "@backend/lib/calendario-editorial/repository";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export async function GET(_req: NextRequest, { params }: Params) {
  try {
    await requireAuth();
    const { id } = await params;
    const publicacoes = await listPublicacoes(id);
    return NextResponse.json(publicacoes);
  } catch (error) {
    return handleApiError(error);
  }
}
