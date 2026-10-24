/**
 * PATCH /api/painel/planejamentos/:id/tarefas/:taskId — classificação manual
 * de uma tarefa PLANEJADA do projeto: etapa (ou sem etapa) e obrigatoriedade
 * para concluir a etapa. Tarefa, etapa e projeto são revalidados no mesmo
 * tenant/espaço; tarefa de chamado é recusada. Admin.
 */

import { NextRequest, NextResponse } from "next/server";
import { requireAdmin } from "@backend/lib/auth-guard";
import { handleApiError } from "@backend/lib/api";
import { classifyProjectTask } from "@backend/lib/planejamentos/repository";
import { classifyProjectTaskSchema } from "@backend/lib/planejamentos/validation";
import { requireProjectWorkspaceSpace } from "@backend/lib/planejamentos/workspace-repository";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string; taskId: string }> };

export async function PATCH(req: NextRequest, { params }: Params) {
  try {
    const me = await requireAdmin();
    await requireProjectWorkspaceSpace();
    const { id, taskId } = await params;
    const body = await req.json().catch(() => ({}));
    const parsed = classifyProjectTaskSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Dados inválidos.", issues: parsed.error.issues },
        { status: 400 },
      );
    }
    const task = await classifyProjectTask(
      { projectPlanId: id, taskId, ...parsed.data },
      me.id,
    );
    return NextResponse.json({ task });
  } catch (error) {
    return handleApiError(error);
  }
}
