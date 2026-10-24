import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@backend/lib/auth-guard";
import { handleApiError, NotFoundError } from "@backend/lib/api";
import {
  getTask,
  updateTask,
  softDeleteTask,
} from "@backend/lib/tarefas/repository";
import { updateTaskSchema } from "@backend/lib/tarefas/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

/** GET /api/painel/tarefas/[id] — detalhe da tarefa. */
export async function GET(_req: NextRequest, { params }: Params) {
  try {
    await requireAuth();
    const { id } = await params;
    const task = await getTask(id);
    if (!task) throw new NotFoundError("Tarefa não encontrada");
    return NextResponse.json({ task });
  } catch (error) {
    return handleApiError(error);
  }
}

/** PATCH /api/painel/tarefas/[id] — atualiza a tarefa. */
export async function PATCH(req: NextRequest, { params }: Params) {
  try {
    await requireAuth();
    const { id } = await params;
    const body = await req.json();

    const parsed = updateTaskSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Dados inválidos.", issues: parsed.error.issues },
        { status: 400 },
      );
    }

    const task = await updateTask(id, parsed.data);
    return NextResponse.json({ task });
  } catch (error) {
    return handleApiError(error);
  }
}

/** DELETE /api/painel/tarefas/[id] — soft delete. */
export async function DELETE(_req: NextRequest, { params }: Params) {
  try {
    await requireAuth();
    const { id } = await params;
    await softDeleteTask(id);
    return NextResponse.json({ ok: true });
  } catch (error) {
    return handleApiError(error);
  }
}
