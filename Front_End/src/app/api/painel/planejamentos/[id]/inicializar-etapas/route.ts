/**
 * POST /api/painel/planejamentos/:id/inicializar-etapas — cria as 7 etapas
 * padrão num projeto LEGADO (anterior às etapas). Todas pendentes, como num
 * projeto novo; recusa (409) projeto que já tem etapa. Admin.
 */

import { NextRequest, NextResponse } from "next/server";
import { requireAdmin } from "@backend/lib/auth-guard";
import { handleApiError } from "@backend/lib/api";
import { initializeProjectPlanStages } from "@backend/lib/planejamentos/repository";
import { requireProjectWorkspaceSpace } from "@backend/lib/planejamentos/workspace-repository";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export async function POST(_req: NextRequest, { params }: Params) {
  try {
    const me = await requireAdmin();
    await requireProjectWorkspaceSpace();
    const { id } = await params;
    const result = await initializeProjectPlanStages(id, me.id);
    return NextResponse.json(result);
  } catch (error) {
    return handleApiError(error);
  }
}
