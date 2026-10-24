import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@backend/lib/auth-guard";
import { handleApiError } from "@backend/lib/api";
import { moveTask } from "@backend/lib/tarefas/repository";
import { moveTaskSchema } from "@backend/lib/tarefas/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

/** PATCH /api/painel/tarefas/[id]/mover — drag-and-drop: troca status + posição. */
export async function PATCH(req: NextRequest, { params }: Params) {
  try {
    await requireAuth();
    const { id } = await params;
    const body = await req.json();

    const parsed = moveTaskSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Dados inválidos.", issues: parsed.error.issues },
        { status: 400 },
      );
    }

    await moveTask(id, parsed.data.status, parsed.data.position);
    return NextResponse.json({ ok: true });
  } catch (error) {
    return handleApiError(error);
  }
}
