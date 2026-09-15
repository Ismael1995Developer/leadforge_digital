/**
 * GET /api/painel/planejamentos/:id — detalhe do projeto: etapas, tarefas
 * planejadas, chamados relacionados, reserva do Beta, garantia e reuniões.
 * Projeto de outro tenant/espaço responde 404, igual a inexistente.
 */

import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth-guard";
import { handleApiError, NotFoundError } from "@/lib/api";
import { getProjectWorkspaceDetail } from "@/lib/planejamentos/workspace-repository";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export async function GET(_req: NextRequest, { params }: Params) {
  try {
    await requireAuth();
    const { id } = await params;
    const detail = await getProjectWorkspaceDetail(id);
    if (!detail) throw new NotFoundError("Projeto não encontrado");
    return NextResponse.json({ detail });
  } catch (error) {
    return handleApiError(error);
  }
}
