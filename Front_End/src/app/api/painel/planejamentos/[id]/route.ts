/**
 * GET /api/painel/planejamentos/:id — detalhe do projeto: etapas, tarefas
 * planejadas, chamados relacionados, reserva do Beta, garantia e reuniões.
 * Projeto de outro tenant/espaço responde 404, igual a inexistente.
 *
 * DELETE — exclui um projeto CANCELADO (exclusão lógica). Admin; projeto não
 * cancelado responde 409.
 */

import { NextRequest, NextResponse } from "next/server";
import { requireAdmin, requireAuth } from "@backend/lib/auth-guard";
import { handleApiError, NotFoundError } from "@backend/lib/api";
import { deleteCancelledProjectPlan } from "@backend/lib/planejamentos/repository";
import {
  getProjectWorkspaceDetail,
  requireProjectWorkspaceSpace,
} from "@backend/lib/planejamentos/workspace-repository";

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

export async function DELETE(_req: NextRequest, { params }: Params) {
  try {
    const me = await requireAdmin();
    await requireProjectWorkspaceSpace();
    const { id } = await params;
    await deleteCancelledProjectPlan(id, me.id);
    return NextResponse.json({ ok: true });
  } catch (error) {
    return handleApiError(error);
  }
}
