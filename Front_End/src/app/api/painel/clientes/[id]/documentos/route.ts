/**
 * GET /api/painel/clientes/[id]/documentos — lista os arquivos do cliente
 * (área "Arquivos"), mais recente primeiro. Genérico — não exclusivo do
 * Planejamento Editorial (ver ClientDocument no schema).
 */

import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@backend/lib/auth-guard";
import { handleApiError } from "@backend/lib/api";
import { listClientDocuments } from "@backend/lib/planejamento-editorial/repository";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export async function GET(_req: NextRequest, { params }: Params) {
  try {
    await requireAuth();
    const { id } = await params;
    const documents = await listClientDocuments(id);
    return NextResponse.json({ documents });
  } catch (error) {
    return handleApiError(error);
  }
}
