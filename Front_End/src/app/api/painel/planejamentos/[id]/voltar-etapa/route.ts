/**
 * POST /api/painel/planejamentos/:id/voltar-etapa — reabre a etapa anterior.
 *
 * Rota fina sobre `revertProjectPlanStage`: só UMA etapa para trás, a partir
 * da etapa que o usuário viu como atual, com justificativa obrigatória (aqui
 * e no service). O retorno fica na trilha de transições. Admin.
 */

import { NextRequest, NextResponse } from "next/server";
import { requireAdmin } from "@backend/lib/auth-guard";
import { handleApiError } from "@backend/lib/api";
import { revertProjectPlanStage } from "@backend/lib/planejamentos/repository";
import { revertStageSchema } from "@backend/lib/planejamentos/validation";
import { requireProjectWorkspaceSpace } from "@backend/lib/planejamentos/workspace-repository";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export async function POST(req: NextRequest, { params }: Params) {
  try {
    const me = await requireAdmin();
    await requireProjectWorkspaceSpace();
    const { id } = await params;
    const body = await req.json().catch(() => ({}));
    const parsed = revertStageSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        {
          error:
            parsed.error.issues[0]?.message ?? "Dados inválidos para voltar.",
          issues: parsed.error.issues,
        },
        { status: 400 },
      );
    }
    const result = await revertProjectPlanStage(
      id,
      parsed.data.stageCode,
      parsed.data.reason,
      me.id,
    );
    return NextResponse.json(result);
  } catch (error) {
    return handleApiError(error);
  }
}
