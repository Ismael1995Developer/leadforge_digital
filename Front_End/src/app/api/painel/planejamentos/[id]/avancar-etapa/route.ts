/**
 * POST /api/painel/planejamentos/:id/avancar-etapa — conclui a etapa atual e
 * inicia a próxima.
 *
 * Rota fina sobre `completeProjectPlanStage`, o ponto ÚNICO de avanço: ordem,
 * estado, lock e o congelamento da garantia ao concluir o Beta ficam lá. O
 * corpo diz qual etapa o usuário viu como atual; se já não for, o service
 * recusa com 409 em vez de avançar outra.
 *
 * Admin: concluir o Beta inicia a janela de garantia (correções gratuitas).
 *
 * Gate (C2.2): com tarefa obrigatória aberta na etapa, responde 409 com
 * `code: "REQUIRED_TASKS_PENDING"` e `remainingRequiredTasks { count, titles }`.
 * O Kanban usa esta MESMA rota ao arrastar o card para a próxima etapa.
 */

import { NextRequest, NextResponse } from "next/server";
import { requireAdmin } from "@backend/lib/auth-guard";
import { handleApiError } from "@backend/lib/api";
import { completeProjectPlanStage } from "@backend/lib/planejamentos/repository";
import { StageGateBlockedError } from "@backend/lib/planejamentos/stage-flow";
import { advanceStageSchema } from "@backend/lib/planejamentos/validation";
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
    const parsed = advanceStageSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Dados inválidos.", issues: parsed.error.issues },
        { status: 400 },
      );
    }
    const result = await completeProjectPlanStage(
      id,
      parsed.data.stageCode,
      me.id,
    );
    return NextResponse.json({
      plan: result.plan,
      completedCode: result.completedCode,
      startedCode: result.startedCode,
      warrantyStartedAt: result.warrantyStartedAt
        ? result.warrantyStartedAt.toISOString()
        : null,
    });
  } catch (error) {
    // Gate (C2.2): 409 com o que falta, para a tela listar as tarefas.
    if (error instanceof StageGateBlockedError) {
      return NextResponse.json(
        {
          error: error.message,
          code: error.code,
          remainingRequiredTasks: error.remainingRequiredTasks,
        },
        { status: 409 },
      );
    }
    return handleApiError(error);
  }
}
